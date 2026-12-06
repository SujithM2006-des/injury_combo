"""
The combined AthleteGuard app: ONE login for the match pages and RehabRep (/rehab), the encrypted
transport over both, and the injury -> rehab bridge.

    python -m pytest tests -q
"""

import base64
import json

import pytest
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi.testclient import TestClient

import main  # backend/main.py - the whole app (rehab mounted at /rehab)


class Login:
    """Requests as one signed-in person; decrypts the encrypted JSON answers like the browser does."""

    def __init__(self, client, data):
        self.c, self.data = client, data
        self.aes = AESGCM(base64.b64decode(data["session_key"]))
        self.h = {"Authorization": "Bearer " + data["access_token"]}

    def _open(self, r):
        try:
            body = r.json()
        except ValueError:
            return r, None
        if isinstance(body, dict) and "__ag_enc" in body:
            raw = base64.b64decode(body["__ag_enc"])
            body = json.loads(self.aes.decrypt(raw[:12], raw[12:], None))
        return r, body

    def get(self, path):
        return self._open(self.c.get(path, headers=self.h))

    def post(self, path, payload=None):
        return self._open(self.c.post(path, json=payload or {}, headers=self.h))

    def delete(self, path):
        return self._open(self.c.delete(path, headers=self.h))


@pytest.fixture(scope="module")
def client():
    with TestClient(main.app) as c:
        yield c


def sign_in(client, username, password, expect=200):
    r = client.post("/auth/login", json={"username": username, "password": password})
    assert r.status_code == expect, r.text
    return Login(client, r.json()) if expect == 200 else r.json()


def roster(admin, team, jersey):
    _, players = admin.get("/players")
    teams = {t["id"]: t["name"] for t in admin.get("/teams")[1]}
    return next(p for p in players if teams.get(p["team_id"]) == team and p["jersey_number"] == jersey)


def injury(client, player_id, region="LEFT KNEE"):
    r = client.post("/events", json={"player_id": player_id, "event_type": "fall", "region": region, "risk": "HIGH"})
    assert r.status_code in (200, 201), r.text
    return r.json()["event_id"]


ITEM = {"exercise_type": "mini_squat", "sets": 2, "reps_per_set": 5, "min_angle": 60, "max_angle": 100,
        "days": [0, 1, 2, 3, 4, 5, 6]}


def test_one_login_opens_both_halves_encrypted(client):
    admin = sign_in(client, "admin", "admin123")
    raw = client.get("/rehab/me", headers=admin.h).json()
    assert set(raw) == {"__ag_enc"}  # rehab answers are encrypted too
    r, me = admin.get("/rehab/me")
    assert r.status_code == 200 and me["role"] == "ADMIN"
    assert admin.get("/events")[0].status_code == 200

    medical = sign_in(client, "medical1", "medical123")
    _, me = medical.get("/rehab/me")
    assert me["role"] == "THERAPIST" and me["therapist"]["status"] == "APPROVED"
    assert medical.get("/rehab/patients")[0].status_code == 200


def test_forged_or_missing_token_is_refused(client):
    assert client.get("/rehab/me").status_code == 401
    assert client.get("/rehab/me", headers={"Authorization": "Bearer x.y.z"}).status_code == 401


def test_coach_has_no_rehab_profile_but_sees_team_status(client):
    coach = sign_in(client, "coach1", "coach123")
    assert coach.get("/rehab/me")[0].status_code == 403
    r, rows = coach.get("/rehab/team-rehab")
    assert r.status_code == 200 and isinstance(rows, list)


def test_injury_to_rehab_for_player_with_login(client):
    admin = sign_in(client, "admin", "admin123")
    medical = sign_in(client, "medical1", "medical123")
    cr7 = roster(admin, "Portugal", 17)
    event_id = injury(client, cr7["id"])

    r, out = medical.post(f"/rehab/injuries/{event_id}/start-rehab")
    assert r.status_code == 201, out
    assert out["created"] and out["invitation"] is None  # CR7 already has a login
    pid = out["patient_id"]
    r, saved = medical.post(f"/rehab/patients/{pid}/exercise-plans", {"items": [ITEM]})
    assert r.status_code == 201, saved

    # starting again from the same injury reuses the record
    r, again = medical.post(f"/rehab/injuries/{event_id}/start-rehab")
    assert r.status_code == 201 and again == {"patient_id": pid, "created": False, "invitation": None}

    player = sign_in(client, "CR7", "123456")
    _, me = player.get("/rehab/me")
    assert me["role"] == "PATIENT" and me["patient_id"] == pid
    r, plans = player.get("/rehab/my/plans")
    assert r.status_code == 200 and len(plans) == 1

    # coach of Portugal: status, no clinical detail; Netherlands coach: nothing; owner: condition
    r, s = sign_in(client, "coach2", "coach123").get(f"/rehab/players/{cr7['id']}/rehab")
    assert r.status_code == 200 and s["in_rehab"] and s["plan_status"] == "ACTIVE" and "condition" not in s
    assert sign_in(client, "coach1", "coach123").get(f"/rehab/players/{cr7['id']}/rehab")[0].status_code == 404
    _, s = sign_in(client, "owner1", "owner123").get(f"/rehab/injuries/{event_id}/rehab")
    assert s["condition"] == "Fall - left knee" and s["therapist"]

    # a player cannot start rehab; another player's status is hidden
    assert player.post(f"/rehab/injuries/{event_id}/start-rehab")[0].status_code == 403
    figo = roster(admin, "Portugal", 7)
    assert player.get(f"/rehab/players/{figo['id']}/rehab")[0].status_code == 404


def test_injury_to_rehab_invites_player_without_login(client):
    admin = sign_in(client, "admin", "admin123")
    medical = sign_in(client, "medical1", "medical123")
    figo = roster(admin, "Portugal", 7)
    event_id = injury(client, figo["id"], region="RIGHT ANKLE")

    r, out = medical.post(f"/rehab/injuries/{event_id}/start-rehab")
    assert r.status_code == 400 and "email" in out["detail"]
    r, out = medical.post(f"/rehab/injuries/{event_id}/start-rehab", {"email": "figo@x.com"})
    assert r.status_code == 201, out
    token = out["invitation"]["url"].rsplit("/", 1)[1]

    sign_in(client, "figo@x.com", "anything12", expect=401)  # no password until the invitation is used
    assert client.post(f"/rehab/auth/invitations/{token}/accept", json={"password": "figopass1"}).status_code == 200

    figo_login = sign_in(client, "figo@x.com", "figopass1")
    assert figo_login.data["role"] == "player" and figo_login.data["player_id"] == figo["id"]
    _, me = figo_login.get("/rehab/me")
    assert me["role"] == "PATIENT" and me["patient_id"] == out["patient_id"]


def test_unverified_clinician_cannot_see_match_data(client):
    from rehab.crud import create_therapist
    from rehab.database import SessionLocal

    db = SessionLocal()
    try:
        create_therapist(db, "Dr. Pending", "pending.doc@x.com", "pending123", "PHYSIOTHERAPIST", "PT-1", "Council")
    finally:
        db.close()
    doc = sign_in(client, "pending.doc@x.com", "pending123")
    assert doc.data["role"] == "medical"
    assert doc.get("/events")[0].status_code == 403
    _, me = doc.get("/rehab/me")
    assert me["therapist"]["status"] == "PENDING"
    assert doc.get("/rehab/patients")[0].status_code == 403


def test_suspension_and_deleted_login(client):
    admin = sign_in(client, "admin", "admin123")
    medical = sign_in(client, "medical1", "medical123")
    deco_player = roster(admin, "Portugal", 20)
    event_id = injury(client, deco_player["id"])
    r, out = medical.post(f"/rehab/injuries/{event_id}/start-rehab", {"email": "deco@x.com"})
    token = out["invitation"]["url"].rsplit("/", 1)[1]
    client.post(f"/rehab/auth/invitations/{token}/accept", json={"password": "decopass1"})
    deco = sign_in(client, "deco@x.com", "decopass1")
    _, me = deco.get("/rehab/me")

    assert admin.post(f"/rehab/admin/users/{me['id']}/suspend", {"reason": "test"})[0].status_code == 200
    assert "suspended" in sign_in(client, "deco@x.com", "decopass1", expect=403)["detail"].lower()
    assert deco.get("/events")[0].status_code == 403  # an open session stops working too
    assert deco.get("/rehab/me")[0].status_code == 403
    admin.post(f"/rehab/admin/users/{me['id']}/reactivate", {"reason": "test over"})
    sign_in(client, "deco@x.com", "decopass1")

    _, users = admin.get("/admin/users")
    login_id = next(u["id"] for u in users if u["username"] == "deco@x.com")
    assert admin.delete(f"/admin/users/{login_id}")[0].status_code == 200
    sign_in(client, "deco@x.com", "decopass1", expect=401)
