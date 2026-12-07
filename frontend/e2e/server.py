"""
Backend for the browser tests (frontend/e2e): a throw-away SQLite database and throw-away keys, so the
tests never touch the real PostgreSQL data, .env or secrets/. Started by playwright.config.ts.

Before serving it prepares one story: CR7 falls (left knee), medical1 starts his rehab and saves a plan.
The ids go to e2e/.state.json for the tests.
"""

import base64
import json
import os
import secrets
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
TMP = tempfile.mkdtemp(prefix="athleteguard_e2e_")

os.environ["DATABASE_URL"] = "sqlite:///" + os.path.join(TMP, "e2e.db").replace("\\", "/")
os.environ["ATHLETEGUARD_DATABASE_URL"] = os.environ["DATABASE_URL"]  # wins over any .env setting
os.environ["REHABREP_DATA_DIR"] = TMP
os.environ["ATHLETEGUARD_OUTPUT_DIR"] = os.path.join(TMP, "output")
os.environ["ATHLETEGUARD_DATA_KEY"] = base64.urlsafe_b64encode(secrets.token_bytes(32)).decode().rstrip("=")
for name in ("REHABREP_TWILIO_SID", "REHABREP_TWILIO_TOKEN", "REHABREP_STAFF_ALERT_TO"):
    os.environ[name] = ""  # never send a real staff message from a test

from cryptography.fernet import Fernet  # noqa: E402

os.environ["REHABREP_ENC_KEY"] = Fernet.generate_key().decode()
sys.path.insert(0, os.path.join(ROOT, "backend"))

import uvicorn  # noqa: E402
from cryptography.hazmat.primitives.ciphers.aead import AESGCM  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import main  # noqa: E402

PORT = int(os.environ.get("E2E_API_PORT", "8100"))


def call(client, method, path, body=None, login=None):
    headers = {"Authorization": "Bearer " + login["access_token"]} if login else {}
    r = client.request(method, path, json=body, headers=headers)
    assert r.status_code < 300, f"{method} {path}: {r.status_code} {r.text}"
    data = r.json()
    if login and isinstance(data, dict) and "__ag_enc" in data:
        raw = base64.b64decode(data["__ag_enc"])
        data = json.loads(AESGCM(base64.b64decode(login["session_key"])).decrypt(raw[:12], raw[12:], None))
    return data


def prepare(client):
    def sign_in(user, password):
        return call(client, "POST", "/auth/login", {"username": user, "password": password})

    admin, medical = sign_in("admin", "admin123"), sign_in("medical1", "medical123")
    teams = {t["id"]: t["name"] for t in call(client, "GET", "/teams", login=admin)}
    cr7 = next(p for p in call(client, "GET", "/players", login=admin)
               if teams.get(p["team_id"]) == "Portugal" and p["jersey_number"] == 17)
    event = call(client, "POST", "/events", {"player_id": cr7["id"], "event_type": "fall", "region": "LEFT KNEE", "risk": "HIGH"})
    rehab = call(client, "POST", f"/rehab/injuries/{event['event_id']}/start-rehab", {}, login=medical)
    call(client, "POST", f"/rehab/patients/{rehab['patient_id']}/exercise-plans",
         {"items": [{"exercise_type": "mini_squat", "sets": 2, "reps_per_set": 5, "min_angle": 60,
                     "max_angle": 100, "days": [0, 1, 2, 3, 4, 5, 6]}]}, login=medical)
    return {"player_id": cr7["id"], "player_name": cr7["name"], "patient_id": rehab["patient_id"], "event_id": event["event_id"]}


if __name__ == "__main__":
    with TestClient(main.app) as c:
        state = prepare(c)
    with open(os.path.join(HERE, ".state.json"), "w", encoding="utf-8") as f:
        json.dump(state, f)
    print("e2e data:", state, flush=True)
    uvicorn.run(main.app, host="127.0.0.1", port=PORT, log_level="warning")
