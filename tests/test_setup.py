"""Setup safety: which database is used, and refusing to start with a key that does not open the data."""
import base64
import os
import secrets
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BACKEND = os.path.join(ROOT, "backend")


def _run(code, env_extra, tmp_path):
    env = {k: v for k, v in os.environ.items() if k not in ("DATABASE_URL", "ATHLETEGUARD_DATABASE_URL")}
    env.update(env_extra)
    env["ATHLETEGUARD_OUTPUT_DIR"] = str(tmp_path / "output")
    env["REHABREP_DATA_DIR"] = str(tmp_path / "data")
    return subprocess.run([sys.executable, "-c", code], cwd=BACKEND, env=env, capture_output=True, text=True, timeout=300)


def _key():
    return base64.urlsafe_b64encode(secrets.token_bytes(32)).decode().rstrip("=")


def test_athleteguard_database_url_wins_over_database_url(tmp_path):
    mine = "sqlite:///" + str(tmp_path / "mine.db").replace("\\", "/")
    other = "sqlite:///" + str(tmp_path / "other-program.db").replace("\\", "/")
    r = _run("import database; print(database.DATABASE_URL); print(database.describe_database())",
             {"DATABASE_URL": other, "ATHLETEGUARD_DATABASE_URL": mine, "ATHLETEGUARD_DATA_KEY": _key()}, tmp_path)
    assert r.returncode == 0, r.stderr
    url, described = r.stdout.strip().splitlines()
    assert url == mine
    assert "ATHLETEGUARD_DATABASE_URL (environment)" in described


def test_password_is_hidden_in_the_log(tmp_path):
    r = _run("import database; print(database.describe_database())",
             {"ATHLETEGUARD_DATABASE_URL": "postgresql://someone:s3cret@localhost:5432/x", "ATHLETEGUARD_DATA_KEY": _key()},
             tmp_path)
    assert r.returncode == 0, r.stderr
    assert "s3cret" not in r.stdout and "someone:***@" in r.stdout


def test_backend_refuses_a_key_that_does_not_open_the_data(tmp_path):
    db = {"ATHLETEGUARD_DATABASE_URL": "sqlite:///" + str(tmp_path / "ag.db").replace("\\", "/")}
    start = "import main; main.bootstrap_data(); print('STARTED')"
    first = _run(start, {**db, "ATHLETEGUARD_DATA_KEY": _key()}, tmp_path)  # creates the demo data with key 1
    assert "STARTED" in first.stdout, first.stderr
    second = _run(start, {**db, "ATHLETEGUARD_DATA_KEY": _key()}, tmp_path)  # another key
    assert second.returncode != 0
    assert "does not open the data in this database" in second.stderr
