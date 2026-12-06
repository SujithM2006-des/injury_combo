"""
ReHabRep - Login and role checks (shared by every API module).

Login
  There is ONE login for AthleteGuard: the token from POST /auth/login (or Google sign-in) on the
  main API. It is accepted here too; accounts.profile_for() finds (or makes) the RehabRep profile
  of that login. A suspended profile, or a login whose role has no rehab side, is refused.

Role checks (FastAPI dependencies)
  current_account         any AthleteGuard login (coaches and owners too: read-only rehab status)
  current_user            the RehabRep profile of the login (admin / medical / player)
  require_admin           ADMIN
  require_therapist_any   THERAPIST, verified or not (own verification pages)
  require_therapist       THERAPIST whose verification is APPROVED (patient management)
  require_patient         PATIENT
"""

from typing import Optional

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session as DbSession

from auth import decode_access_token  # AthleteGuard login tokens

from .accounts import REHAB_ROLE, Account, issue_login, profile_for
from .clock import iso_utc
from .crud import DOCUMENT_LABELS, latest_consent, required_documents
from .database import get_db
from .models import User

bearer = HTTPBearer(auto_error=False)


def current_account(
    creds: Optional[HTTPAuthorizationCredentials] = Depends(bearer),
    db: DbSession = Depends(get_db),
):
    if creds is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Not logged in")
    payload = decode_access_token(creds.credentials)
    if not payload or not payload.get("sid"):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid or expired token")
    account = db.get(Account, payload.get("user_id"))
    if account is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "User not found")
    return account


def current_user(account=Depends(current_account), db: DbSession = Depends(get_db)) -> User:
    user = profile_for(db, account)
    if user is None:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Rehab is for medical staff, players and administrators.")
    if REHAB_ROLE.get(account.role) != user.role:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "This login's role changed; ask the administrator to update its rehab profile.")
    if user.status == "SUSPENDED":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Account suspended. Contact the administrator.")
    return user


def login_out(db: DbSession, user: User) -> dict:
    """Signed-in answer for RehabRep flows that log the person in (registration, invitation)."""
    from .accounts import account_of

    return {**issue_login(db, account_of(db, user)), "user": user_out(user, db)}


def require_admin(user: User = Depends(current_user)) -> User:
    if user.role != "ADMIN":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Administrators only")
    return user


def require_therapist_any(user: User = Depends(current_user)) -> User:
    if user.role != "THERAPIST":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Therapists only")
    return user


def require_therapist(user: User = Depends(require_therapist_any)) -> User:
    profile = user.therapist_profile
    if profile is None or profile.status != "APPROVED":
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            "Your professional verification is not approved yet. Patient features unlock after approval.",
        )
    return user


def require_patient(user: User = Depends(current_user)) -> User:
    if user.role != "PATIENT" or user.patient_profile is None:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Patients only")
    return user


def therapist_status_out(profile) -> Optional[dict]:
    if profile is None:
        return None
    return {
        "status": profile.status,
        "profession": profile.profession,
        "workplace": profile.workplace,
        "phone": profile.phone,
        "registration_number": profile.registration_number,
        "issuing_body": profile.issuing_body,
        "decision_reason": profile.decision_reason,
        "reviewed_at": iso_utc(profile.reviewed_at),
        "submitted_at": iso_utc(profile.submitted_at),
        "has_document": bool(profile.documents),
        "document_name": profile.documents[0].name if profile.documents else None,
        "documents": [document_out(d) for d in profile.documents],
        "required_documents": required_documents_out(profile),
        "missing_documents": [r["kind"] for r in required_documents_out(profile) if not r["provided"]],
    }


def document_out(doc) -> dict:
    by = doc.uploaded_by
    return {
        "id": doc.id,
        "kind": doc.kind,
        "label": DOCUMENT_LABELS.get(doc.kind, doc.kind),
        "name": doc.name,
        "content_type": doc.content_type,
        "uploaded_at": iso_utc(doc.uploaded_at),
        "uploaded_by": by.name if by else None,
        "uploaded_by_admin": bool(by and by.role == "ADMIN"),
    }


def required_documents_out(profile) -> list:
    have = {d.kind for d in profile.documents}
    return [{"kind": k, "label": DOCUMENT_LABELS[k], "provided": k in have} for k in required_documents(profile.profession)]


def user_out(user: User, db: DbSession = None) -> dict:
    """What the frontend needs to know about the logged-in user."""
    consent = None
    if user.role == "PATIENT" and db is not None:
        from .serializers import consent_out  # local import: serializers imports crud, avoid a cycle at load

        consent = consent_out(latest_consent(db, user.id))
    return {
        "id": user.id,
        "name": user.name,
        "email": user.email,
        "role": user.role,
        "status": user.status,
        "patient_id": user.patient_profile.id if user.patient_profile else None,
        "therapist": therapist_status_out(user.therapist_profile) if user.role == "THERAPIST" else None,
        "consent": consent,  # patients only: {given, camera_allowed, needs_consent, ...}
    }