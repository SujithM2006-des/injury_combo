"""
Rehab care for the match side: exercise suggestions, staff alerts and the return-to-play view.

  suggestions(db, patient)          exercises that fit the injury that started this rehab
  rehab_alerts(db, account)         recent high pain / "stopped for pain" / "not well" sessions
  return_to_play(db, account, ...)  injury -> assessment -> rehab -> cleared, as one timeline
  notify_high_pain(session_id)      SMS or WhatsApp to the medical staff (Twilio, optional)

Staff message settings (environment variables, or secrets\\alerts.env - never committed):
    REHABREP_TWILIO_SID / REHABREP_TWILIO_TOKEN / REHABREP_TWILIO_FROM   the same Twilio account as alerts.py
    REHABREP_STAFF_ALERT_TO     who gets the message, e.g. +91 90000 00000 (SMS)
                                or whatsapp:+91 90000 00000 (WhatsApp)
    REHABREP_TWILIO_WHATSAPP_FROM   the Twilio WhatsApp sender, if different from REHABREP_TWILIO_FROM
If REHABREP_STAFF_ALERT_TO is not set nothing is sent: the alert still shows on the Alerts page.
"""

import os
import re
from datetime import datetime, timedelta, timezone

import httpx
from sqlalchemy.orm import Session as DbSession

import models as ag_models  # AthleteGuard tables
from crypto_store import load_json

from . import alerts
from .accounts import profile_for
from .clock import iso_local, iso_utc, local_now
from .crud import current_prescription, get_sessions, log_action
from .database import OUTPUT_DIR, SessionLocal
from .exercises import EXERCISES
from .models import Patient, Session
from .serializers import HIGH_PAIN, adherence_badge, exercise_info

InjuryEvent = ag_models.InjuryEvent
Player = ag_models.Player

ASSESSMENTS_FILE = os.path.join(OUTPUT_DIR, "assessments.json")
AI_TREATMENT_FILE = os.path.join(OUTPUT_DIR, "ai_treatment.json")
CLINICAL_ROLES = ("admin", "medical", "owner")
ALERT_DAYS = 14
FLAG_KINDS = {"PAIN_STOP": "PAIN_STOP", "NOT_WELL": "NOT_WELL"}
SUGGESTIONS_PER_JOINT = 4
TIMEOUT_S = 10


def _iso(dt):
    """Match-side timestamps: aware UTC, or naive UTC from older rows."""
    if not dt:
        return None
    if dt.tzinfo is None:
        return iso_utc(dt)
    return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def _record(path, event_id):
    return (load_json(path, {}) or {}).get(str(event_id)) or {}


# ---------------------------------------------------------------------------
# Exercise suggestions from the injury region
# ---------------------------------------------------------------------------
# words in the region / AI body part / assessment text -> rehab joints, most relevant first
JOINT_WORDS = [
    (("knee", "acl", "mcl", "menisc", "patell", "leg", "thigh", "hamstring", "quad", "ankle", "calf", "shin"), ["Knee", "Hip"]),
    (("hip", "pelvi", "groin", "adductor", "glute"), ["Hip", "Knee"]),
    (("shoulder", "rotator", "clavic", "collarbone", "scapul"), ["Shoulder", "Elbow"]),
    (("elbow", "wrist", "hand", "forearm", "arm"), ["Elbow", "Shoulder"]),
    (("torso", "back", "rib", "chest", "trunk"), ["Hip", "Shoulder"]),
]


def joints_for(*texts):
    """Rehab joints for the injury text, most relevant first. Head / neck injuries give []."""
    out = []
    for text in texts:
        low = str(text or "").lower()
        for words, joints in JOINT_WORDS:
            if any(w in low for w in words):
                out += [j for j in joints if j not in out]
        if out:  # the first, most precise text that matches decides
            break
    return out


def side_for(*texts):
    for text in texts:
        low = str(text or "").lower()
        if re.search(r"\bleft\b", low):
            return "LEFT"
        if re.search(r"\bright\b", low):
            return "RIGHT"
    return None


def suggestions(db: DbSession, patient: Patient) -> dict:
    """Built-in exercises that train the injured joint, for the prescription builder."""
    event = db.get(InjuryEvent, patient.injury_event_id) if patient.injury_event_id else None
    assessment = _record(ASSESSMENTS_FILE, event.id) if event else {}
    ai = _record(AI_TREATMENT_FILE, event.id) if event else {}
    ai_injuries = " ".join(i.get("injury") or "" for i in ai.get("injuries") or [])

    # most precise first: the clinician's impression, the AI's body part, then the detector's region
    texts = [assessment.get("impression"), ai.get("body_part"), ai_injuries,
             event.region if event else None, patient.surgery_type]
    joints = joints_for(*texts)
    side = side_for(ai.get("side"), event.region if event else None, assessment.get("impression"), patient.surgery_type)

    exercises = []
    for rank, joint in enumerate(joints):
        picked = [(k, ex) for k, ex in EXERCISES.items() if ex.get("joint") == joint][:SUGGESTIONS_PER_JOINT]
        for key, ex in picked:
            exercises.append({
                "key": key,
                "name": ex["name"],
                "joint": joint,
                "default_min": ex.get("default_min"),
                "default_max": ex.get("default_max"),
                "reason": "Trains the injured joint" if rank == 0 else f"Supports the {joints[0].lower()}",
            })
    return {
        "injury_event_id": event.id if event else None,
        "source": {
            "region": event.region if event else None,
            "body_part": ai.get("body_part"),
            "impression": assessment.get("impression"),
            "condition": patient.surgery_type,
        },
        "joints": joints,
        "side": side,
        "exercises": exercises,
        "note": None if joints else "No camera exercise matches this injury (e.g. head or neck). Choose exercises yourself.",
    }


# ---------------------------------------------------------------------------
# Staff alerts
# ---------------------------------------------------------------------------
def may_see(account, player) -> bool:
    """Same rule as bridge_routes: admin / medical everyone, coach / owner their team, player themselves."""
    from .accounts import player_id_of
    if account.role in ("admin", "medical"):
        return True
    if account.role in ("coach", "owner"):
        return account.team_id is not None and account.team_id == player.team_id
    if account.role == "player":
        return player_id_of(account) == player.id
    return False


def _alert_kind(s: Session):
    if s.pain_score is not None and s.pain_score >= HIGH_PAIN:
        return "HIGH_PAIN"
    return FLAG_KINDS.get(s.review_flag or "")


def rehab_alerts(db: DbSession, account) -> list:
    """High pain and review flags of the last ALERT_DAYS days for players this login may see (clinical roles only)."""
    if account.role not in CLINICAL_ROLES:
        return []
    me = profile_for(db, account, create=False)
    since = local_now() - timedelta(days=ALERT_DAYS)
    out = []
    for patient in db.query(Patient).filter(Patient.player_id.isnot(None)).all():
        player = db.get(Player, patient.player_id)
        if player is None or not may_see(account, player):
            continue
        for s in get_sessions(db, patient.id):
            if not s.ended_at or s.ended_at < since:
                continue
            kind = _alert_kind(s)
            if kind is None:
                continue
            out.append({
                "session_id": s.id,
                "kind": kind,
                "patient_id": patient.id,
                "player_id": player.id,
                "player_name": player.name,
                "team_id": player.team_id,
                "exercise_name": exercise_info(s.plan.exercise_type if s.plan else "")["exercise_name"],
                "pain_score": s.pain_score,
                "note": s.patient_note,
                "at": iso_local(s.ended_at),
                "therapist": patient.therapist.name if patient.therapist else None,
                "mine": me is not None and patient.therapist_id == me.id,
            })
    return sorted(out, key=lambda a: a["at"] or "", reverse=True)


def staff_settings():
    f = alerts._file_settings()
    get = lambda k: os.getenv(k) or f.get(k, "")
    base = alerts.settings()
    to = get("REHABREP_STAFF_ALERT_TO").strip()
    whatsapp = to.lower().startswith("whatsapp:")
    if whatsapp:
        sender = alerts.phone(get("REHABREP_TWILIO_WHATSAPP_FROM") or get("REHABREP_TWILIO_FROM"))
        return {**base, "to": "whatsapp:" + alerts.phone(to[9:]), "from": "whatsapp:" + sender if sender else ""}
    return {**base, "to": alerts.phone(to)}


def pain_text(player_or_patient, pain, exercise, therapist):
    when = local_now().strftime("%I:%M %p")
    return (f"AthleteGuard Rehab: {player_or_patient} reported pain {pain}/10 after {exercise} at {when}. "
            f"Therapist: {therapist or '-'}. Please check on them before the next session.")


def send_staff_message(text, client=None) -> dict:
    """SMS / WhatsApp through Twilio. {"configured": False} when REHABREP_STAFF_ALERT_TO (or Twilio) is not set."""
    s = staff_settings()
    if not all(s.get(k) for k in ("sid", "token", "from", "to")):
        return {"configured": False}
    http = client or httpx.Client(timeout=TIMEOUT_S, auth=(s["sid"], s["token"]))
    try:
        r = http.post(alerts.TWILIO_API.format(sid=s["sid"], what="Messages"),
                      data={"To": s["to"], "From": s["from"], "Body": text})
        body = r.json() if r.content else {}
        sent = body.get("status", "queued") if r.status_code < 300 else f"failed: {body.get('message', r.status_code)}"
    except httpx.HTTPError as exc:
        sent = f"failed: {exc.__class__.__name__}"
    finally:
        if client is None:
            http.close()
    return {"configured": True, "to": alerts.masked(s["to"]), "message": sent}


def notify_high_pain(session_id: int, client=None) -> dict:
    """Run after the patient saves a pain score of HIGH_PAIN or more (as a background task: own DB session)."""
    db = SessionLocal()
    try:
        s = db.get(Session, session_id)
        if s is None or s.pain_score is None or s.pain_score < HIGH_PAIN:
            return {"sent": False}
        patient = s.patient
        player = db.get(Player, patient.player_id) if patient.player_id else None
        name = player.name if player else patient.user.name
        exercise = exercise_info(s.plan.exercise_type if s.plan else "")["exercise_name"]
        result = send_staff_message(pain_text(name, s.pain_score, exercise, patient.therapist.name if patient.therapist else None), client)
        outcome = result.get("message") if result.get("configured") else "not configured"
        log_action(db, patient.user.id, "HIGH_PAIN_ALERT", "SESSION", s.id, f"pain {s.pain_score}/10 - staff message: {outcome}")
        return {"sent": result.get("configured", False), **result}
    finally:
        db.close()


# ---------------------------------------------------------------------------
# Return to play
# ---------------------------------------------------------------------------
STAGES = ("NO_INJURY", "INJURED", "ASSESSED", "IN_REHAB", "CLEARED")


def _latest_event(db: DbSession, player_id: int):
    rows = [e for e in db.query(InjuryEvent).filter(InjuryEvent.player_id.isnot(None)).all() if e.player_id == player_id]
    return max(rows, key=lambda e: _iso(e.timestamp) or "", default=None)


def return_to_play(db: DbSession, account, player) -> dict:
    """The player's way back: injury, medical assessment, rehab plan and sessions, clearance.
    Coaches see the steps and dates; clinical text (impression, expected rest, pain) is for clinical roles and the player."""
    clinical = account.role in CLINICAL_ROLES or account.role == "player"
    patient = db.query(Patient).filter(Patient.player_id == player.id).first()
    event = None
    if patient is not None and patient.injury_event_id:
        event = db.get(InjuryEvent, patient.injury_event_id)
    event = event or _latest_event(db, player.id)

    if event is None and patient is None:
        return {"player_id": player.id, "player_name": player.name, "stage": "NO_INJURY", "steps": []}

    assessment = _record(ASSESSMENTS_FILE, event.id) if event else {}
    ai = _record(AI_TREATMENT_FILE, event.id) if event else {}
    cleared = assessment.get("status") == "Cleared"
    pres = current_prescription(db, patient.id) if patient else None
    sessions = get_sessions(db, patient.id) if patient else []
    done = [s for s in sessions if s.status != "SKIPPED"]
    badge = adherence_badge(sessions)

    steps = [
        {
            "key": "injury", "label": "Injury", "done": event is not None,
            "at": _iso(event.timestamp) if event else None,
            "detail": (f"{(event.event_type or 'injury').replace('_', ' ').capitalize()}"
                       f"{' · ' + event.region.lower() if event.region else ''}"
                       f"{' · ' + event.risk.lower() + ' risk' if event.risk else ''}") if event else None,
        },
        {
            "key": "assessment", "label": "Medical assessment", "done": bool(assessment),
            "at": assessment.get("saved_at"),
            "detail": (assessment.get("status") + (f": {assessment.get('impression')}" if clinical and assessment.get("impression") else ""))
                      if assessment else None,
        },
        {
            "key": "rehab", "label": "Rehab started", "done": patient is not None,
            "at": iso_utc(patient.created_at) if patient else None,
            "detail": f"Therapist {patient.therapist.name}" if patient and patient.therapist else None,
        },
        {
            "key": "plan", "label": "Exercise plan", "done": pres is not None and pres.activated_at is not None,
            "at": iso_utc(pres.activated_at) if pres else None,
            "detail": f"Version {pres.version} · {pres.status.lower()}" if pres else None,
        },
        {
            "key": "sessions", "label": "Rehab sessions", "done": len(done) > 0,
            "at": iso_local(done[0].ended_at) if done else None,
            "detail": f"{len(done)} done · {badge['label'].lower()}" if done else None,
        },
        {
            "key": "cleared", "label": "Cleared to return", "done": cleared,
            "at": assessment.get("saved_at") if cleared else None,
            "detail": f"by {assessment.get('saved_by')}" if cleared and assessment.get("saved_by") else None,
        },
    ]
    stage = "CLEARED" if cleared else "IN_REHAB" if patient else "ASSESSED" if assessment else "INJURED"

    out = {
        "player_id": player.id,
        "player_name": player.name,
        "stage": stage,
        "injury_event_id": event.id if event else None,
        "days_since_injury": (datetime.now(timezone.utc) - (event.timestamp if event.timestamp.tzinfo else event.timestamp.replace(tzinfo=timezone.utc))).days
        if event and event.timestamp else None,
        "steps": steps,
    }
    if clinical:
        out["expected_return"] = ai.get("return_to_play") or None
        out["pain_alert"] = any(s.pain_score is not None and s.pain_score >= HIGH_PAIN for s in sessions[:5])
    return out
