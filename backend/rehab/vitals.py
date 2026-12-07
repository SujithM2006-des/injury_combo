"""
Wristband vitals during rehab: heart rate and SpO2 from the band (MAX30100) while the patient exercises.

  The band (or wristband/vitals_uploader.py reading the band's serial output) sends
      POST /band/vitals?key=<band key>   {"player_id": 11, "heart_rate": 92, "spo2": 97}
  The live session page shows the latest reading; the session report shows the average,
  highest and lowest heart rate and the lowest SpO2 while that session ran.

The readings are camera-free estimates from a finger / wrist sensor: guidance, not a clinical measurement.
"""

from datetime import timedelta

from sqlalchemy.orm import Session as DbSession

from .clock import iso_local, local_now
from .models import Patient, Session, VitalReading

HR_RANGE = (30, 230)  # anything outside is a bad read
SPO2_RANGE = (70, 100)
MIN_GAP_S = 2  # at most one stored reading per patient every 2 s
LIVE_S = 15  # a reading older than this is not "live" any more
SESSION_MARGIN_S = 30  # readings this long before / after a session still belong to it
HIGH_HR = 160  # shown as a warning on the live page


class VitalsError(ValueError):
    pass


def find_patient(db: DbSession, player_id=None, patient_id=None):
    if patient_id:
        return db.get(Patient, patient_id)
    if player_id:
        return db.query(Patient).filter(Patient.player_id == player_id).first()
    return None


def _readings(db: DbSession, patient_id: int):
    return db.query(VitalReading).filter(VitalReading.patient_id == patient_id).order_by(VitalReading.id.desc())


def reading_out(r: VitalReading) -> dict:
    return {"at": iso_local(r.at), "heart_rate": r.heart_rate, "spo2": r.spo2}


def record(db: DbSession, patient: Patient, heart_rate, spo2=None, source="band") -> dict:
    """Store one reading. Returns {"stored": bool, ...}; a reading right after the last one is skipped."""
    try:
        hr = int(round(float(heart_rate)))
    except (TypeError, ValueError):
        raise VitalsError("heart_rate must be a number")
    if not HR_RANGE[0] <= hr <= HR_RANGE[1]:
        raise VitalsError(f"heart_rate must be {HR_RANGE[0]}-{HR_RANGE[1]}")
    ox = None
    if spo2 not in (None, ""):
        try:
            ox = int(round(float(spo2)))
        except (TypeError, ValueError):
            raise VitalsError("spo2 must be a number")
        if not SPO2_RANGE[0] <= ox <= SPO2_RANGE[1]:
            ox = None  # the band's SpO2 is a rough estimate: drop impossible values, keep the heart rate

    now = local_now()
    last = _readings(db, patient.id).first()
    if last is not None and last.at and (now - last.at).total_seconds() < MIN_GAP_S:
        return {"stored": False, "patient_id": patient.id, "reason": "too soon"}
    db.add(VitalReading(patient_id=patient.id, at=now, heart_rate=hr, spo2=ox, source=(source or "band")[:20]))
    db.commit()
    return {"stored": True, "patient_id": patient.id}


def latest(db: DbSession, patient_id: int):
    """The newest reading if it is still live, else None."""
    r = _readings(db, patient_id).first()
    if r is None or not r.at or (local_now() - r.at).total_seconds() > LIVE_S:
        return None
    return {**reading_out(r), "high": r.heart_rate >= HIGH_HR}


def session_vitals(db: DbSession, s: Session):
    """Heart rate / SpO2 summary while this session ran, or None when the band sent nothing."""
    if not s.started_at or not s.ended_at or s.status == "SKIPPED":  # nothing was exercised
        return None
    start = s.started_at - timedelta(seconds=SESSION_MARGIN_S)
    end = s.ended_at + timedelta(seconds=SESSION_MARGIN_S)
    rows = [r for r in _readings(db, s.patient_id).all() if r.at and start <= r.at <= end]
    if not rows:
        return None
    rows.reverse()  # oldest first, for the chart
    hrs = [r.heart_rate for r in rows]
    oxs = [r.spo2 for r in rows if r.spo2 is not None]
    return {
        "readings": len(rows),
        "hr_avg": round(sum(hrs) / len(hrs)),
        "hr_max": max(hrs),
        "hr_min": min(hrs),
        "spo2_min": min(oxs) if oxs else None,
        "points": [reading_out(r) for r in rows],
    }
