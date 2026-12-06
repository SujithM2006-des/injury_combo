"""
Database connection shared by the whole of AthleteGuard (match injuries AND RehabRep rehab).

DATABASE_URL picks the database (environment variable, or DATABASE_URL=... in the project's .env).
Default: the local PostgreSQL database the injury system has always used.
The same file is in backend/ and detector/ - keep them identical.
"""

import os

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


DATABASE_URL = os.environ.get("DATABASE_URL") or _from_env_file("DATABASE_URL") or DEFAULT_DATABASE_URL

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
