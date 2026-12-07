"""
Wristband vitals during rehab: the band posts heart rate / SpO2, the patient sees the live value,
the session report shows the summary.

    python -m pytest tests/test_vitals.py -q
"""

import os
import sys
import uuid

import pytest

from rehab import vitals
from test_combined_app import ITEM, client, injury, roster, sign_in  # noqa: F401  (client is a fixture)

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "wristband"))
import vitals_uploader  # noqa: E402

KEY = "athleteguard-band-key"  # the default band key


def test_uploader_reads_the_sketch_lines():
    assert vitals_uploader.parse("HR=84 bpm  SpO2~97 %  quality=0.82") == (84.0, 97.0, 0.82)
    assert vitals_uploader.parse("No finger (IR=1200)") is None
    assert vitals_uploader.parse("Settings corrupted - repairing (#2)") is None


@pytest.mark.parametrize("hr", [29, 231, "x", None])
def test_impossible_heart_rate_is_refused(hr):
    with pytest.raises(vitals.VitalsError):
        vitals.record(None, None, hr)  # refused before the database is touched


def test_band_vitals_reach_the_session_report(client, monkeypatch):  # noqa: F811
    monkeypatch.setattr(vitals, "MIN_GAP_S", 0)
    admin = sign_in(client, "admin", "admin123")
    medical = sign_in(client, "medical1", "medical123")
    cr7 = roster(admin, "Portugal", 17)
    _, started = medical.post(f"/rehab/injuries/{injury(client, cr7['id'])}/start-rehab")
    pid = started["patient_id"]
    medical.post(f"/rehab/patients/{pid}/exercise-plans", {"items": [ITEM]})

    player = sign_in(client, "CR7", "123456")
    _, consent = player.get("/rehab/consent")
    player.post("/rehab/me/consent", {"version": consent["version"], "camera_allowed": False})
    _, today = player.get("/rehab/me/today")
    _, s = player.post("/rehab/my/sessions/guided", {"plan_id": today["items"][0]["id"], "sets_done": 2,
                                                     "client_request_id": uuid.uuid4().hex})

    # the band: wrong key, unknown player, bad value, then good readings
    band = lambda body, key=KEY: client.post(f"/band/vitals?key={key}", json=body)  # noqa: E731
    assert band({"player_id": cr7["id"], "heart_rate": 90}, key="nope").status_code == 403
    assert band({"player_id": 999999, "heart_rate": 90}).status_code == 404
    assert band({"player_id": cr7["id"], "heart_rate": 400}).status_code == 400
    for hr, ox in ((96, 98), (128, 97), (171, 101)):  # 101 % is impossible: dropped, heart rate kept
        r = band({"player_id": cr7["id"], "heart_rate": hr, "spo2": ox})
        assert r.status_code == 200 and r.json()["stored"], r.text

    r, live = player.get("/rehab/my/vitals/latest")
    assert r.status_code == 200 and live["reading"]["heart_rate"] == 171 and live["reading"]["high"] is True
    assert live["reading"]["spo2"] is None

    _, report = medical.get(f"/rehab/sessions/{s['id']}")
    v = report["vitals"]
    assert v["readings"] == 3 and v["hr_max"] == 171 and v["hr_min"] == 96 and v["hr_avg"] == 132
    assert v["spo2_min"] == 97 and len(v["points"]) == 3
    assert player.get(f"/rehab/sessions/{s['id']}")[1]["vitals"]["readings"] == 3  # the patient's own report too
