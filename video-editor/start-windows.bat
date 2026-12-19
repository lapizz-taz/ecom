@echo off
REM Reel Studio on Windows: builds the app with Docker Desktop and opens http://localhost:10000
REM Needs Docker Desktop (https://www.docker.com/products/docker-desktop/) installed and running.
cd /d "%~dp0"
where docker >nul 2>nul
if errorlevel 1 (
  echo Docker Desktop is not installed. Install it, start it, then run this file again.
  start https://www.docker.com/products/docker-desktop/
  pause
  exit /b 1
)
docker info >nul 2>nul
if errorlevel 1 (
  echo Docker Desktop is not running. Start it, wait until it says "Engine running", then run this file again.
  pause
  exit /b 1
)
echo Building Reel Studio. The first time takes 10 to 15 minutes...
docker build -t reel-studio . || (echo The build failed. & pause & exit /b 1)
docker rm -f reel-studio >nul 2>nul
docker run -d --name reel-studio -p 10000:10000 -v reelstudio:/data reel-studio || (echo Could not start it. & pause & exit /b 1)
echo Starting...
timeout /t 8 /nobreak >nul
start http://localhost:10000
echo.
echo Reel Studio is running at http://localhost:10000
echo To stop it: docker stop reel-studio    To start it again: docker start reel-studio
pause
