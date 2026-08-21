@echo off
chcp 65001 >nul
cd /d %~dp0
echo [1/2] Node 패키지를 설치합니다...
call npm install
if errorlevel 1 goto :fail
echo [2/2] Playwright Chromium을 설치합니다...
call npx playwright install chromium
if errorlevel 1 goto :fail
echo.
echo 설치가 완료되었습니다. RUN_WINDOWS.bat을 실행하세요.
pause
exit /b 0
:fail
echo.
echo 설치 중 오류가 발생했습니다. Node.js 22 이상과 인터넷 연결을 확인하세요.
pause
exit /b 1
