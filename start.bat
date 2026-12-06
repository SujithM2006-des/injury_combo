@echo off
rem AthleteGuard: starts the backend (port 8000) and the website (port 5173) in two windows.
cd /d "%~dp0"
if not exist ".env" (
  echo No .env found. Copy .env.example to .env and run: python backend\crypto_store.py --new-key
  pause
  exit /b 1
)
if not exist "frontend\node_modules" (
  echo Installing website packages...
  pushd frontend && call npm install && popd
)
start "AthleteGuard backend" cmd /k python -m uvicorn main:app --app-dir backend --port 8000
start "AthleteGuard website" cmd /k "cd /d frontend && npm run dev"
timeout /t 6 /nobreak >nul
start "" http://localhost:5173
