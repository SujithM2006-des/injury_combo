"""
Bridge between the match side (injuries) and RehabRep (rehab).

  POST /injuries/{event_id}/start-rehab   medical staff: put the injured player into rehab with
                                          themselves as therapist; the injury is linked to the
                                          patient record. A player without a login gets one through
                                          an invitation link (email needed).
  GET  /injuries/{event_id}/rehab         rehab status of the player of this injury
  GET  /players/{player_id}/rehab         rehab status of one roster player
  GET  /team-rehab                        every player in rehab this login may see
  GET  /players/{player_id}/return-to-play   injury -> assessment -> rehab -> cleared timeline
  GET  /rehab-alerts                      recent high pain / review flags (admin, medical, owner)
  GET  /patients/{patient_id}/suggestions exercises that fit the linked injury (the patient's therapist)

Who sees what (same rule as the match side's assessments):
  admin, medical, owner   full status, incl. the condition and pain alerts
  coach                   their team's players: in rehab or not, plan state, adherence (no clinical detail)
  player                  only themselves
"""

import os
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session as DbSession

import models as ag_models  # AthleteGuard tables
from crypto_store import load_json

from .accounts import account_of, account_of_player, email_in_use, link_player, profile_for
from .care import may_see as _may_see
from .care import rehab_alerts, return_to_play, suggestions
from .crud import create_patient, log_action
from .database import OUTPUT_DIR, get_db
from .models import Patient
from .patient_routes import clean, send_invitation, therapist_patient
from .security import current_account, require_therapist
from .serializers import patient_summary

router = APIRouter(tags=["injury -> rehab"])

InjuryEvent = ag_models.InjuryEvent
Player = ag_models.Player
ASSESSMENTS_FILE = os.path.join(OUTPUT_DIR, "assessments.json")
CLINICAL_ROLES = ("admin", "medical", "owner")


class StartRehabIn(BaseModel):
    email: Optional[str] = Field(None, max_length=200)  # only for a player who has no login yet
    send_invite: bool = True
    notes: Optional[str] = None


def injury_label(event) -> str:
    """The medical impression from the assessment if there is one, else what the detector saw."""
    record = load_json(ASSESSMENTS_FILE, {}).get(str(event.id)) or {}
    impression = (record.get("impression") or "").strip()
    if impression:
        return impression[:200]
    kind = (event.event_type or "injury").replace("_", " ").capitalize()
    region = (event.region or "").strip().lower()
    return f"{kind} - {region}" if region else kind


def _event_player(db: DbSession, event_id: int):
    event = db.get(InjuryEvent, event_id)
    if event is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Injury not found")
    if event.player_id is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Identify the player of this injury first.")
    player = db.get(Player, event.player_id)
    if player is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Player not found")
    return event, player


@router.post("/injuries/{event_id}/start-rehab", status_code=201)
def start_rehab(event_id: int, body: StartRehabIn, therapist=Depends(require_therapist), db: DbSession = Depends(get_db)):
    event, player = _event_player(db, event_id)

    existing = db.query(Patient).filter(Patient.player_id == player.id).first()
    if existing is not None:
        if existing.therapist_id != therapist.id:
            raise HTTPException(status.HTTP_409_CONFLICT, f"{player.name} is already in rehab with {existing.therapist.name}.")
        existing.injury_event_id = event.id
        db.commit()
        return {"patient_id": existing.id, "created": False, "invitation": None}

    condition = injury_label(event)
    notes = clean(body.notes, 1000)
    account = account_of_player(db, player.id)
    invitation = None

    if account is not None:
        user = profile_for(db, account)  # the player's own login -> PATIENT profile
        if user is None or user.role != "PATIENT":
            raise HTTPException(status.HTTP_409_CONFLICT, f"{player.name}'s login cannot be used for rehab.")
        if user.patient_profile is not None:  # already a rehab patient (e.g. added by email before)
            patient = user.patient_profile
            if patient.therapist_id != therapist.id:
                raise HTTPException(status.HTTP_409_CONFLICT, f"{player.name} is already in rehab with {patient.therapist.name}.")
            patient.player_id, patient.injury_event_id = player.id, event.id
            db.commit()
        else:
            patient = create_patient(db, user.name, user.email, None, therapist.id, surgery_type=condition, notes=notes,
                                     player_id=player.id, injury_event_id=event.id, user=user)
    else:
        email = (body.email or "").strip().lower()
        if "@" not in email:
            raise HTTPException(status.HTTP_400_BAD_REQUEST,
                                f"{player.name} has no login yet. Enter their email to send an invitation.")
        if email_in_use(db, email):
            raise HTTPException(status.HTTP_409_CONFLICT, "Email already registered")
        patient = create_patient(db, player.name, email, None, therapist.id, surgery_type=condition, notes=notes,
                                 status="INVITED" if body.send_invite else "DRAFT",
                                 player_id=player.id, injury_event_id=event.id)
        login = account_of(db, patient.user)
        login.team_id = player.team_id
        db.commit()
        link_player(login.id, player.id)  # the new login is this roster player's player login
        if body.send_invite:
            invitation = send_invitation(db, therapist, patient)

    log_action(db, therapist.id, "REHAB_STARTED_FROM_INJURY", "PATIENT", patient.id, f"injury #{event.id}")
    return {"patient_id": patient.id, "created": True, "invitation": invitation}


# ---------------------------------------------------------------------------
# Rehab status for the match side
# ---------------------------------------------------------------------------
def _status(db: DbSession, account, player) -> dict:
    patient = db.query(Patient).filter(Patient.player_id == player.id).first()
    out = {"player_id": player.id, "player_name": player.name, "team_id": player.team_id, "in_rehab": patient is not None}
    if patient is None:
        return out
    summary = patient_summary(db, patient)
    out.update({
        "patient_id": patient.id,
        "injury_event_id": patient.injury_event_id,
        "therapist": patient.therapist.name if patient.therapist else None,
        "account_status": summary["account_status"],
        "plan_status": summary["plan_status"],
        "exercises": len(summary["active_plans"]),
        "sessions_count": summary["sessions_count"],
        "last_session_at": summary["last_session_at"],
        "adherence": summary["badge"],
        "rtp_stage": return_to_play(db, account, player)["stage"],
    })
    if account.role in CLINICAL_ROLES or account.role == "player":
        out.update({"condition": summary["surgery_type"], "pain_alert": summary["pain_alert"]})
    return out


@router.get("/players/{player_id}/rehab")
def player_rehab(player_id: int, account=Depends(current_account), db: DbSession = Depends(get_db)):
    player = db.get(Player, player_id)
    if player is None or not _may_see(account, player):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Player not found")
    return _status(db, account, player)


@router.get("/injuries/{event_id}/rehab")
def injury_rehab(event_id: int, account=Depends(current_account), db: DbSession = Depends(get_db)):
    event = db.get(InjuryEvent, event_id)
    if event is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Injury not found")
    player = db.get(Player, event.player_id) if event.player_id is not None else None
    if player is None:
        return {"in_rehab": False, "player_id": None}
    if not _may_see(account, player):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Injury not found")
    return {**_status(db, account, player), "has_login": account_of_player(db, player.id) is not None}


@router.get("/team-rehab")
def team_rehab(account=Depends(current_account), db: DbSession = Depends(get_db)):
    rows = []
    for patient in db.query(Patient).filter(Patient.player_id.isnot(None)).order_by(Patient.id).all():
        player = db.get(Player, patient.player_id)
        if player is not None and _may_see(account, player):
            rows.append(_status(db, account, player))
    return rows


@router.get("/players/{player_id}/return-to-play")
def player_return_to_play(player_id: int, account=Depends(current_account), db: DbSession = Depends(get_db)):
    player = db.get(Player, player_id)
    if player is None or not _may_see(account, player):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Player not found")
    return return_to_play(db, account, player)


@router.get("/rehab-alerts")
def list_rehab_alerts(account=Depends(current_account), db: DbSession = Depends(get_db)):
    return rehab_alerts(db, account)


@router.get("/patients/{patient_id}/suggestions")
def exercise_suggestions(patient_id: int, therapist=Depends(require_therapist), db: DbSession = Depends(get_db)):
    return suggestions(db, therapist_patient(db, therapist, patient_id))
