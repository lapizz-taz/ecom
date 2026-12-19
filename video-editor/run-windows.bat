@echo off
REM Reel Studio on Windows without Docker: Python (through uv), ffmpeg, then http://localhost:8765
cd /d "%~dp0"
set "PATH=%LOCALAPPDATA%\Microsoft\WinGet\Links;%USERPROFILE%\.local\bin;%PATH%"

call :findffmpeg
where ffmpeg >nul 2>nul || (
  echo Installing ffmpeg...
  winget install -e --id Gyan.FFmpeg --accept-source-agreements --accept-package-agreements
)
call :findffmpeg
where ffmpeg >nul 2>nul || (echo ffmpeg was not found. Close this window and run this file again. & pause & exit /b 1)
where uv >nul 2>nul || (
  echo Installing uv...
  powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"
)
if not exist .venv\Scripts\python.exe (
  echo Setting up Python...
  uv venv --python 3.12 .venv || (echo Python setup failed. & pause & exit /b 1)
)
uv pip install --python .venv\Scripts\python.exe -q -r requirements.txt || (echo Package install failed. & pause & exit /b 1)

REM fonts and the editor's speech models (Git Bash runs setup.sh; English captions only)
if not exist fonts\Anton-Regular.ttf (
  where bash >nul 2>nul && (set SKIP_VENV=1& set WHISPER=none& bash setup.sh)
)

echo Reel Studio: http://localhost:8765  (close this window to stop it)
start "" http://localhost:8765
.venv\Scripts\python.exe -m uvicorn server:app --host 127.0.0.1 --port 8765
pause
exit /b

:findffmpeg
where ffmpeg >nul 2>nul && exit /b
for /d %%D in ("%LOCALAPPDATA%\Microsoft\WinGet\Packages\Gyan.FFmpeg*") do for /d %%E in ("%%D\ffmpeg-*") do set "PATH=%%E\bin;%PATH%"
exit /b
