"""
Database connection shared by the whole of AthleteGuard (match injuries AND RehabRep rehab).

Which database, first match wins:
  1. ATHLETEGUARD_DATABASE_URL  environment variable, then the project's .env
  2. DATABASE_URL               environment variable, then the project's .env
  3. the local PostgreSQL database the injury system has always used
ATHLETEGUARD_DATABASE_URL comes first so a DATABASE_URL set for some other program on this PC
(e.g. in the Windows user settings) cannot point AthleteGuard at the wrong database.
The detector uses this file too (it puts backend/ on its import path).
"""

import os
import re

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker, declarative_base

DEFAULT_DATABASE_URL = "postgresql://injury_app_user:injury123@localhost:5432/injury_detection_db"
_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _from_env_file(name):
    for path in (os.path.join(_ROOT, ".env"), os.path.join(_ROOT, "detector", ".env"), os.path.join(_ROOT, "backend", ".env")):
        try:
            with open(path, "r", encoding="utf-8") as f:
                for line in f:
                    k, _, v = line.strip().partition("=")
                    if k.strip() == name and v.strip():
                        return v.strip().strip('"').strip("'")
        except OSError:
            pass
    return None


def _pick_url():
    for name in ("ATHLETEGUARD_DATABASE_URL", "DATABASE_URL"):
        if os.environ.get(name):
            return os.environ[name].strip(), name + " (environment)"
        value = _from_env_file(name)
        if value:
            return value, name + " (.env)"
    return DEFAULT_DATABASE_URL, "default"


DATABASE_URL, DATABASE_URL_SOURCE = _pick_url()


def describe_database() -> str:
    """The database in use without its password, e.g. for the startup log."""
    return re.sub(r"://([^:/@]+):[^@]*@", r"://\1:***@", DATABASE_URL) + "  [from " + DATABASE_URL_SOURCE + "]"


_connect_args = {"check_same_thread": False} if DATABASE_URL.startswith("sqlite") else {}
engine = create_engine(DATABASE_URL, connect_args=_connect_args, pool_pre_ping=True)

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

Base = declarative_base()


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
