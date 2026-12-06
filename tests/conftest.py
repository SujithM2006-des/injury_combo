"""
Test setup: a throw-away SQLite database and throw-away keys, so tests never touch the real
PostgreSQL data, .env or secrets/. backend/ goes on the path like the running server
(uvicorn --app-dir backend): AthleteGuard modules at the top, RehabRep as the rehab package.
"""

import base64
import os
import secrets
import sys
import tempfile

TMP = tempfile.mkdtemp(prefix="athleteguard_test_")
os.environ["DATABASE_URL"] = "sqlite:///" + os.path.join(TMP, "test.db").replace("\\", "/")
os.environ["ATHLETEGUARD_DATABASE_URL"] = os.environ["DATABASE_URL"]  # wins over any .env setting
os.environ["REHABREP_DATA_DIR"] = TMP
os.environ["ATHLETEGUARD_DATA_KEY"] = base64.urlsafe_b64encode(secrets.token_bytes(32)).decode().rstrip("=")
from cryptography.fernet import Fernet  # noqa: E402

os.environ["REHABREP_ENC_KEY"] = Fernet.generate_key().decode()

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "backend"))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # tests import helpers from each other
os.environ["ATHLETEGUARD_OUTPUT_DIR"] = os.path.join(TMP, "output")  # never the real output/ folder
