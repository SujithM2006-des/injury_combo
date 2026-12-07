"""
vitals_uploader.py - sends the wristband's heart rate and SpO2 to AthleteGuard during rehab.

The vitals sketch (vitals_test.ino) prints a line like
    HR=84 bpm  SpO2~97 %  quality=0.82
on the USB serial port about once a second. This script reads those lines and posts each
reading to the backend for the player's rehab record:
    POST /band/vitals?key=<band key>   {"player_id": 11, "heart_rate": 84, "spo2": 97}
The rehab session page then shows the live heart rate, and the session report its summary.

Run (with the backend running and the band plugged in):
    python vitals_uploader.py --player 11 --port COM7
No band at hand? Send made-up readings instead:
    python vitals_uploader.py --player 11 --simulate
"""

import argparse
import json
import math
import random
import re
import sys
import time
import urllib.error
import urllib.request

LINE = re.compile(r"HR=(\d+(?:\.\d+)?)\s*bpm\s+SpO2~(\d+(?:\.\d+)?)\s*%(?:\s+quality=([\d.]+))?")
MIN_QUALITY = 0.5  # the sketch's own "weak signal" limit


def parse(line):
    """'HR=84 bpm  SpO2~97 %  quality=0.82' -> (84.0, 97.0, 0.82); other lines -> None."""
    m = LINE.search(line)
    if not m:
        return None
    return float(m.group(1)), float(m.group(2)), float(m.group(3)) if m.group(3) else None


def send(server, key, who, heart_rate, spo2, source):
    body = json.dumps({**who, "heart_rate": heart_rate, "spo2": spo2, "source": source}).encode()
    req = urllib.request.Request(f"{server}/band/vitals?key={key}", data=body, method="POST",
                                 headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=3) as r:
            return json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        return {"error": e.code, "detail": e.read().decode(errors="replace")[:200]}
    except OSError as e:
        return {"error": "offline", "detail": str(e)}


def serial_readings(port):
    import serial  # pip install pyserial

    with serial.Serial(port, 115200, timeout=1) as ser:
        while True:
            raw = ser.readline().decode(errors="replace").strip()
            hit = parse(raw)
            if hit:
                yield hit


def simulated_readings():
    t = 0
    while True:
        effort = (math.sin(t / 20) + 1) / 2  # sets and rests
        yield 78 + 45 * effort + random.uniform(-3, 3), 97 + random.uniform(-1, 1), 0.9
        t += 1
        time.sleep(1)


def main():
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    who = p.add_mutually_exclusive_group(required=True)
    who.add_argument("--player", type=int, help="roster player id (the player in rehab)")
    who.add_argument("--patient", type=int, help="rehab patient id (for a patient with no roster player)")
    p.add_argument("--port", default="COM7", help="the band's serial port (default COM7)")
    p.add_argument("--server", default="http://127.0.0.1:8000")
    p.add_argument("--key", default="athleteguard-band-key", help="band key from Admin > Settings > Wristband")
    p.add_argument("--simulate", action="store_true", help="made-up readings, no band needed")
    args = p.parse_args()

    target = {"player_id": args.player} if args.player else {"patient_id": args.patient}
    source = "virtual" if args.simulate else "band"
    readings = simulated_readings() if args.simulate else serial_readings(args.port)
    print(f"Sending vitals for {target} to {args.server} ({source}). Ctrl+C to stop.")
    try:
        for hr, spo2, quality in readings:
            if quality is not None and quality < MIN_QUALITY:
                continue
            out = send(args.server, args.key, target, round(hr), round(spo2), source)
            state = "saved" if out.get("stored") else out.get("reason") or out.get("detail") or out
            print(f"HR {hr:.0f} bpm  SpO2 {spo2:.0f} %  -> {state}")
            if out.get("error") == 403:
                sys.exit("Wrong band key: use the key from Admin > Settings > Wristband.")
    except KeyboardInterrupt:
        print("Stopped.")


if __name__ == "__main__":
    main()
