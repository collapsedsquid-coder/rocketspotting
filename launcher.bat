@echo off
rem Starts the app and opens it in your browser. Close this window to stop it.
cd /d "%~dp0"
where npm >nul 2>nul || (echo Node.js is not installed. Get the LTS version from https://nodejs.org, then run setup.bat. & pause & exit /b 1)
if not exist node_modules (echo First run: setting up... & call npm install || (pause & exit /b 1))
call npm run dev -- --open
pause
