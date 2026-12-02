@echo off
setlocal
cd /d "%~dp0"
echo ====================================================
echo   GHSub Studio - Automatic Environment Setup
echo ====================================================
echo.

where node >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js 20+ not found! Download from https://nodejs.org/
  pause
  exit /b 1
)

where python >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Python 3.10+ not found! Download from https://python.org/
  pause
  exit /b 1
)

echo [1/3] Installing Node.js & Electron dependencies...
call npm install
if errorlevel 1 (
  echo [ERROR] npm install failed.
  pause
  exit /b 1
)

echo.
echo [2/3] Creating Python virtual environment (.venv)...
if not exist ".venv\Scripts\python.exe" (
  python -m venv .venv
)

echo.
echo [3/3] Installing Python AI packages (OpenCV, DirectML, Whisper, RapidOCR, Edge-TTS)...
".venv\Scripts\python.exe" -m pip install --upgrade pip
".venv\Scripts\python.exe" -m pip install -r requirements.txt

echo.
echo ====================================================
echo   Setup Complete! Double-click GHSubStudio.vbs to launch.
echo   (Optional) For Local NVIDIA GPU Voice Cloning (Seed-VC):
echo   .venv\Scripts\pip install torch torchaudio --index-url https://download.pytorch.org/whl/cu128
echo   .venv\Scripts\pip install seed-vc huggingface_hub matplotlib flatten-dict audiotools tensorboard
echo ====================================================
pause
