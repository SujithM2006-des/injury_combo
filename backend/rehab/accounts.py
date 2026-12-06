"""
One login for the whole of AthleteGuard.

The login is the AthleteGuard account (table users, backend/models.py: username or email + bcrypt
password, or Sign in with Google). A RehabRep profile (table rehab_users) is linked to it by
rehab_users.account_id and holds the rehab side: name, rehab role, suspension, therapist
verification, patient record.

  AthleteGuard role   RehabRep role
  admin               ADMIN
  medical             THERAPIST   (medical staff added by the admin are verified automatically;
                                   clinicians who register themselves wait for an admin to verify them)
  player              PATIENT     (a rehab patient record is made when rehab starts)
  coach, owner        -           (read-only rehab status of their team's players, see bridge_routes.py)

A profile is made the first time an admin / medical / player login uses a rehab page, and a login is
made whenever RehabRep creates an account (therapist registration, invited patient, new admin).
"""

import os
import re
import secrets
from datetime import datetime

from fastapi import HTTPException, status
from passlib.context import CryptContext
from sqlalchemy.orm import Session as DbSession

import models as ag_models  # AthleteGuard tables (users, players, injury_events ...)
from auth import create_access_token
from crypto_store import load_json, lookup_hash, save_json, session_key

from .crypto import blind_index
from .database import OUTPUT_DIR
from .models import TherapistProfile, User

Account = ag_models.User
Player = ag_models.Player

REHAB_ROLE = {"admin": "ADMIN", "medical": "THERAPIST", "player": "PATIENT"}
ACCOUNT_ROLE = {v: k for k, v in REHAB_ROLE.items()}
NO_PASSWORD = "!"  # rehab_users.password_hash: passwords live on the AthleteGuard login now
STAFF_PROFESSION = "TEAM_MEDICAL"  # medical staff added by the AthleteGuard admin (no certificates needed)
PLAYER_ACCOUNTS_FILE = os.path.join(OUTPUT_DIR, "player_accounts.json")
_pwd = CryptContext(schemes=["bcrypt"], deprecated="auto")
MAX_PASSWORD_BYTES = 72  # bcrypt only uses the first 72 bytes


# ---------------------------------------------------------------------------
# Looking things up
# ---------------------------------------------------------------------------
def account_of(db: DbSession, user: User):
    """The AthleteGuard login of a RehabRep profile (None for a profile with no login yet)."""
    return db.get(Account, user.account_id) if user is not None and user.account_id else None


def find_account(db: DbSession, name_or_email):
    """AthleteGuard login with this username or email (case-insensitive), else None."""
    value = (name_or_email or "").strip()
    if not value:
        return None
    h = lookup_hash(value)
    return (db.query(Account).filter(Account.username_lookup == h).first()
            or db.query(Account).filter(Account.email_lookup == h).first())


def player_accounts() -> dict:
    """{"<login id>": <roster player id>} - which roster player each player login belongs to."""
    data = load_json(PLAYER_ACCOUNTS_FILE, {})
    return data if isinstance(data, dict) else {}


def player_id_of(account):
    if account is None or account.role != "player":
        return None
    try:
        value = player_accounts().get(str(account.id))
        return int(value) if value is not None else None
    except (TypeError, ValueError):
        return None


def account_of_player(db: DbSession, player_id: int):
    """The login that belongs to this roster player, else None."""
    for account_id, pid in player_accounts().items():
        if str(pid) == str(player_id) and str(account_id).isdigit():
            account = db.get(Account, int(account_id))
            if account is not None and account.role == "player":
                return account
    return None


def link_player(account_id: int, player_id: int):
    data = player_accounts()
    data[str(account_id)] = int(player_id)
    os.makedirs(os.path.dirname(PLAYER_ACCOUNTS_FILE), exist_ok=True)
    save_json(PLAYER_ACCOUNTS_FILE, data)


def display_name(db: DbSession, account) -> str:
    pid = player_id_of(account)
    player = db.get(Player, pid) if pid is not None else None
    return player.name if player is not None else account.username


# ---------------------------------------------------------------------------
# Profile <-> login
# ---------------------------------------------------------------------------
def _placeholder_email(account) -> str:
    slug = re.sub(r"[^a-z0-9._-]+", "-", (account.username or "user").lower()).strip("-") or "user"
    return f"{slug}.{account.id}@athleteguard.local"


def profile_for(db: DbSession, account, create: bool = True):
    """RehabRep profile of an AthleteGuard login; made on first use for admin / medical / player."""
    if account is None:
        return None
    user = db.query(User).filter(User.account_id == account.id).first()
    if user is not None or not create:
        return user
    role = REHAB_ROLE.get(account.role)
    if role is None:
        return None

    email = (account.email or _placeholder_email(account)).strip().lower()
    user = db.query(User).filter(User.email_hash == blind_index(email)).first()
    if user is not None and user.account_id is None and user.role == role:
        user.account_id = account.id  # a RehabRep account with the same email: join the two
    else:
        if user is not None:  # same email, different person/role: keep both apart
            email = _placeholder_email(account)
        user = User(
            name=display_name(db, account),
            email=email,
            email_hash=blind_index(email),
            password_hash=NO_PASSWORD,
            role=role,
            status="ACTIVE",
            account_id=account.id,
            created_at=datetime.utcnow(),
        )
        db.add(user)
        db.flush()
    if role == "THERAPIST" and user.therapist_profile is None:
        # added by the AthleteGuard admin as medical staff -> trusted, no certificate check
        db.add(TherapistProfile(
            user_id=user.id,
            profession=STAFF_PROFESSION,
            registration_number="AthleteGuard medical staff",
            issuing_body="Added by the AthleteGuard administrator",
            status="APPROVED",
            decision_reason="Medical staff login created by the AthleteGuard administrator",
            submitted_at=datetime.utcnow(),
            reviewed_at=datetime.utcnow(),
        ))
    db.commit()
    db.refresh(user)
    return user


def create_login_for(db: DbSession, user: User, password=None):
    """Make the AthleteGuard login for a RehabRep account that was just created (no commit)."""
    if user.account_id:
        return account_of(db, user)
    if find_account(db, user.email) is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "This email already has an AthleteGuard login.")
    account = Account(
        username=user.email,
        password_hash=_pwd.hash(password if password else secrets.token_urlsafe(32)),
        role=ACCOUNT_ROLE[user.role],
        team_id=None,
    )
    account.set_email(user.email)
    db.add(account)
    db.flush()
    user.account_id = account.id
    return account


def set_password(db: DbSession, user: User, password: str):
    account = account_of(db, user) or create_login_for(db, user)
    account.password_hash = _pwd.hash(password)


def check_password(password: str):
    if len((password or "").encode("utf-8")) > MAX_PASSWORD_BYTES:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f"Password must be {MAX_PASSWORD_BYTES} characters or fewer")


def email_in_use(db: DbSession, email) -> bool:
    """True if a RehabRep account OR an AthleteGuard login already uses this email."""
    clean = (email or "").strip().lower()
    return bool(db.query(User).filter(User.email_hash == blind_index(clean)).first() or find_account(db, clean))


# ---------------------------------------------------------------------------
# Sign-in rules shared by both halves
# ---------------------------------------------------------------------------
def login_problem(db: DbSession, account):
    """Why this login may not sign in at all (None = fine)."""
    user = profile_for(db, account, create=False)
    if user is None:
        return None
    if user.status == "SUSPENDED":
        return "Account suspended. Contact the administrator."
    if user.status in ("INVITED", "DRAFT"):
        return "Open the invitation link from your therapist to choose your password first."
    return None


def match_access_problem(db: DbSession, account):
    """Why this login may not use the match (injury) pages (None = fine)."""
    problem = login_problem(db, account)
    if problem:
        return problem
    if account.role == "medical":
        user = profile_for(db, account, create=False)
        profile = user.therapist_profile if user is not None else None
        if profile is not None and profile.status != "APPROVED":
            return "Your professional verification is not approved yet."
    return None


def issue_login(db: DbSession, account) -> dict:
    """The same login answer as POST /auth/login: token + this session's response key."""
    sid = secrets.token_urlsafe(18)
    token = create_access_token({"user_id": account.id, "role": account.role, "team_id": account.team_id, "sid": sid})
    import base64

    return {
        "access_token": token,
        "token": token,  # older RehabRep name
        "session_key": base64.b64encode(session_key(sid)).decode("ascii"),
        "role": account.role,
        "team_id": account.team_id,
        "username": account.username,
        "player_id": player_id_of(account),
    }
