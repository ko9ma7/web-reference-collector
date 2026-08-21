@echo off
chcp 65001 >nul
cd /d %~dp0
if not exist node_modules (
  echo 먼저 SETUP_WINDOWS.bat을 실행해주세요.
  pause
  exit /b 1
)
start "Web Reference Collector" cmd /k npm run dev
timeout /t 4 /nobreak >nul
start "" http://localhost:5173
