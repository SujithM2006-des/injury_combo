"""Puts backend/ on the import path: the detector uses the backend's database.py, models.py and crypto_store.py
(one copy of each for the whole project). Appended, so the detector's own modules still win on a name clash."""
import os
import sys

BACKEND_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "backend")
if BACKEND_DIR not in sys.path:
    sys.path.append(BACKEND_DIR)
