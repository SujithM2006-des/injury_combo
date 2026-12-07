"""
Rehab care on the match side: exercise suggestions from the injury, high-pain alerts to the
medical staff, and the return-to-play timeline.

    python -m pytest tests/test_rehab_care.py -q
"""

import uuid

import pytest

from rehab import care
from test_combined_app import ITEM, client, injury, roster, sign_in  # noqa: F401  (client is a fixture)

ASSESSMENT = {"pain": "Mild", "swelling": "None", "tenderness": "None", "rom": "Full", "weight": "Full",
              "neuro": "Normal", "notes": "", "imaging": "", "impression": "Left knee sprain, recovered"}


def patch(login, path, payload):
    return login._open(login.c.patch(path, json=payload, headers=login.h))


def put(login, path, payload):
    return login._open(login.c.put(path, json=payload, headers=login.h))


@pytest.mark.parametrize("texts, joints", [
    (["LEFT LEG"], ["Knee", "Hip"]),
    (["Right shoulder dislocation"], ["Shoulder", "Elbow"]),
    (["RIGHT ARM"], ["Elbow", "Shoulder"]),
    (["groin strain"], ["Hip", "Knee"]),
    (["HEAD"], []),
    ([None, "Ankle sprain", "LEFT ARM"], ["Knee", "Hip"]),  # the first text that matches decides
])
def test_injury_text_to_joints(texts, joints):
    assert care.joints_for(*texts) == joints


def test_side_from_text():
    assert care.side_for(None, "LEFT LEG") == "LEFT"
    assert care.side_for("right") == "RIGHT"
    assert care.side_for("TORSO") is None


def test_staff_message_needs_settings(monkeypatch):
    for key in ("REHABREP_STAFF_ALERT_TO", "REHABREP_TWILIO_SID"):
        monkeypatch.delenv(key, raising=False)
    monkeypatch.setattr(care.alerts, "_file_settings", lambda: {})
    assert care.send_staff_message("hello") == {"configured": False}


def test_staff_message_by_whatsapp(monkeypatch):
    monkeypatch.setattr(care.alerts, "_file_settings", lambda: {})
    for key, value in {"REHABREP_TWILIO_SID": "AC1", "REHABREP_TWILIO_TOKEN": "t", "REHABREP_TWILIO_FROM": "+14155550100",
                       "REHABREP_STAFF_ALERT_TO": "whatsapp:+91 90000 00000"}.items():
        monkeypatch.setenv(key, value)
    sent = []

    class Fake:
        def post(self, url, data):
            sent.append(data)
            return type("R", (), {"status_code": 201, "content": b"{}", "json": lambda self: {"status": "queued"}})()

    out = care.send_staff_message("Pain 8/10", client=Fake())
    assert out["configured"] and out["message"] == "queued"
    assert sent == [{"To": "whatsapp:+919000000000", "From": "whatsapp:+14155550100", "Body": "Pain 8/10"}]


def test_suggestions_alerts_and_return_to_play(client, monkeypatch):  # noqa: F811
    admin = sign_in(client, "admin", "admin123")
    medical = sign_in(client, "medical1", "medical123")
    cr7 = roster(admin, "Portugal", 17)
    event_id = injury(client, cr7["id"], region="LEFT LEG")
    _, started = medical.post(f"/rehab/injuries/{event_id}/start-rehab")
    pid = started["patient_id"]

    # 1. suggestions follow the injury that started the rehab
    r, sug = medical.get(f"/rehab/patients/{pid}/suggestions")
    assert r.status_code == 200, sug
    assert sug["injury_event_id"] == event_id and sug["joints"][:1] == ["Knee"] and sug["side"] == "LEFT"
    assert {e["joint"] for e in sug["exercises"]} <= {"Knee", "Hip"} and any(e["key"] == "mini_squat" for e in sug["exercises"])
    assert sign_in(client, "CR7", "123456").get(f"/rehab/patients/{pid}/suggestions")[0].status_code == 403

    # 2. the player reports high pain -> one staff message, and an alert on the Alerts page
    messages = []
    monkeypatch.setattr(care, "send_staff_message", lambda text, client=None: messages.append(text) or {"configured": True, "message": "queued"})
    player = sign_in(client, "CR7", "123456")
    _, consent = player.get("/rehab/consent")
    player.post("/rehab/me/consent", {"version": consent["version"], "camera_allowed": False})
    medical.post(f"/rehab/patients/{pid}/exercise-plans", {"items": [ITEM]})
    _, today = player.get("/rehab/me/today")
    r, s = player.post("/rehab/my/sessions/guided", {"plan_id": today["items"][0]["id"], "sets_done": 2,
                                                     "client_request_id": uuid.uuid4().hex})
    assert r.status_code == 201, s
    assert patch(player, f"/rehab/sessions/{s['id']}/pain", {"pain_score": 8})[0].status_code == 200
    patch(player, f"/rehab/sessions/{s['id']}/pain", {"pain_score": 9})  # still high: no second message
    assert len(messages) == 1 and "8/10" in messages[0] and cr7["name"] in messages[0]

    _, alerts = medical.get("/rehab/rehab-alerts")
    mine = [a for a in alerts if a["session_id"] == s["id"]]
    assert mine and mine[0]["kind"] == "HIGH_PAIN" and mine[0]["pain_score"] == 9 and mine[0]["mine"]
    assert sign_in(client, "coach2", "coach123").get("/rehab/rehab-alerts")[1] == []  # pain is clinical

    # 3. return to play: in rehab now, cleared after the medical assessment says so
    r, rtp = sign_in(client, "coach2", "coach123").get(f"/rehab/players/{cr7['id']}/return-to-play")
    assert r.status_code == 200 and rtp["stage"] == "IN_REHAB" and rtp["injury_event_id"] == event_id
    assert [st["key"] for st in rtp["steps"]] == ["injury", "assessment", "rehab", "plan", "sessions", "cleared"]
    assert "expected_return" not in rtp and "pain_alert" not in rtp  # coach: no clinical detail
    assert sign_in(client, "coach1", "coach123").get(f"/rehab/players/{cr7['id']}/return-to-play")[0].status_code == 404

    assert put(medical, f"/events/{event_id}/assessment", {**ASSESSMENT, "status": "Cleared"})[0].status_code == 200
    _, rtp = medical.get(f"/rehab/players/{cr7['id']}/return-to-play")
    assert rtp["stage"] == "CLEARED" and rtp["pain_alert"] is True
    steps = {st["key"]: st for st in rtp["steps"]}
    assert steps["cleared"]["done"] and "recovered" in steps["assessment"]["detail"]
    _, row = medical.get(f"/rehab/players/{cr7['id']}/rehab")
    assert row["rtp_stage"] == "CLEARED"
