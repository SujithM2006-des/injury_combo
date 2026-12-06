"""
ReHabRep - Database connection.

RehabRep shares AthleteGuard's database connection (backend/database.py, DATABASE_URL) but keeps
its own table registry (Base), so its tables are created next to the match tables. Every RehabRep
table name starts with "rehab_" so it never collides with a match table.
"""

import os

from sqlalchemy.orm import declarative_base

from database import DATABASE_URL, SessionLocal, engine, get_db  # noqa: F401  (AthleteGuard's shared connection)

# repo root: backend/rehab/database.py -> backend/rehab -> backend -> root
PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DATA_DIR = os.getenv("REHABREP_DATA_DIR", os.path.join(PROJECT_ROOT, "data"))  # tests use a temp folder
os.makedirs(DATA_DIR, exist_ok=True)
# the match side's output folder (player logins, assessments) - same rule as backend/main.py
OUTPUT_DIR = os.environ.get("ATHLETEGUARD_OUTPUT_DIR") or os.path.join(PROJECT_ROOT, "output")

Base = declarative_base()


def init_db():
    """Create all RehabRep tables (safe to call many times)."""
    import database as ag_database  # AthleteGuard's registry: the login table (users) must exist too
    import models as ag_models  # noqa: F401

    from . import models  # noqa: F401  (registers the tables on Base)

    ag_database.Base.metadata.create_all(bind=engine)
    Base.metadata.create_all(bind=engine)
