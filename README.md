# AthleteGuard

Match injury detection and home rehab in one app, with one login and one database.

- **Match side** (from Injury-v2): the detector watches match video, catches falls and collisions, identifies the player and alerts medical staff. The wristband adds live vitals.
- **Rehab side** (from KSR_Hackathon / ReHabRep, now "AthleteGuard Rehab"): a therapist prescribes exercises, and the patient does them at home in front of the camera with YOLO pose rep counting and form checks.
- **The link between them:** on an injury page, medical staff click **Start rehab**. The injured player becomes their rehab patient, linked to the injury. A player without a login gets an invitation link. Coaches see their team's rehab progress, without clinical detail.
  - The plan builder **suggests exercises** for the injured joint and side (from the assessment, the AI body part or the detector region).
  - The player page shows **return to play**: injury, assessment, rehab start, plan, sessions, cleared (the assessment status *Cleared*).
  - **High pain** after a rehab session (7/10 or more), "stopped for pain" and "not well" skips appear on the staff **Alerts** page.
  - The **wristband** sends heart rate and SpO2 during rehab: the live session shows it, the session report summarises it.

## Wristband vitals during rehab

The vitals sketch (`wristband/vitals_test`) prints the heart rate and SpO2 on the band's USB serial port.
`wristband/vitals_uploader.py` forwards them to the backend for one player's rehab record:

```
python wristband/vitals_uploader.py --player 11 --port COM7
python wristband/vitals_uploader.py --player 11 --simulate   # no band: made-up readings
```

It posts to `POST /band/vitals?key=<band key>` (the key from Admin > Settings > Wristband).

## Staff message on high pain (optional)

Set these in `.env` or `secrets/alerts.env` to also send an SMS or WhatsApp message (through Twilio) when a
player reports pain of 7/10 or more:

```
REHABREP_TWILIO_SID=AC...
REHABREP_TWILIO_TOKEN=...
REHABREP_TWILIO_FROM=+14155550100
REHABREP_STAFF_ALERT_TO=+919000000000            # SMS
# REHABREP_STAFF_ALERT_TO=whatsapp:+919000000000 # WhatsApp (REHABREP_TWILIO_WHATSAPP_FROM if the sender differs)
```

Without them the alert still shows on the Alerts page.

## Roles

| Login        | Match pages                    | Rehab                                        |
|--------------|--------------------------------|----------------------------------------------|
| Admin        | everything                     | Rehab admin: verify clinicians, audit log    |
| Medical      | injuries, assessments          | Therapist: patients, plans, session reports  |
| Coach        | own team                       | Rehab progress of own team (no diagnosis)    |
| Owner        | own team                       | Rehab progress of own team                   |
| Player       | own record                     | Patient: exercises, sessions                 |

Clinicians can also register at `/rehab/register`. An admin must verify their certificates before they can see match data or take patients.

## Layout

```
backend/      FastAPI app (main.py). The rehab API is mounted at /rehab (backend/rehab/)
detector/     match video detector (multi_player_injury.py), started from the app
wristband/    wristband firmware tests, a virtual band and the rehab vitals uploader
frontend/     React + TypeScript + Tailwind website (rehab screens in src/rehab/, browser tests in e2e/)
tests/        pytest suite (rehab + combined login / injury -> rehab)
```

## Setup

You need Python 3.10+, Node 18+, and PostgreSQL. SQLite also works for trying it out.

```
pip install -r requirements.txt
cd frontend && npm install && cd ..

copy .env.example .env
python backend/crypto_store.py --new-key   # writes ATHLETEGUARD_DATA_KEY to .env: back it up
```

Set `ATHLETEGUARD_DATABASE_URL` in `.env` if you don't use the default local Postgres database
(`postgresql://injury_app_user:injury123@localhost:5432/injury_detection_db`). It wins over a
`DATABASE_URL` that another program may have set in Windows. The backend prints the database it uses
when it starts, and it refuses to start if `ATHLETEGUARD_DATA_KEY` cannot open that database's data.
The tables for both sides are created on first start. The rehab tables are named `rehab_*`.

## Run

Run `start.bat`, or start the two parts yourself:

```
python -m uvicorn main:app --app-dir backend --port 8000
cd frontend && npm run dev        # http://localhost:5173
```

The pose model (`yolo11n-pose.pt`) downloads on the first rehab session.

### Faster match detection (NVIDIA GPU, once per PC)

The match detector runs about twice as fast with its pose model compiled for your GPU by TensorRT,
with practically the same results (same players found, keypoints within a third of a pixel):

```
pip install tensorrt-cu12 onnx onnxslim
cd detector
python build_engine.py        # takes 10-20 minutes, writes yolo11m-pose-736x1280-fp16.engine
```

The detector uses the engine by itself when it is there and the video is 16:9 (broadcast footage);
any other video keeps the normal model. `DETECTOR_TENSORRT=0` turns it off. Build it again after
changing GPU or TensorRT version. The detector prints a `[SPEED]` line every 300 frames with the
frames per second and the time each stage takes.

## Tests

```
python -m pytest tests
cd frontend && npm run build
```

Browser tests (Playwright) start their own backend on a throw-away SQLite database and the website on port 5173,
so stop `npm run dev` first:

```
cd frontend
npx playwright install chromium   # once
npm run e2e
```

GitHub Actions (`.github/workflows/ci.yml`) runs all three on every push to `main` and on pull requests. It installs
only `requirements-api.txt` (the API and its tests). `requirements.txt` includes that file and adds the detector and
pose-model packages.

## History

Both original repositories are merged with their full git history (`git log --follow <file>` works across the move).
