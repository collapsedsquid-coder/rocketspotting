@echo off
rem One-time setup: installs the libraries and runs the tests.
cd /d "%~dp0"
where npm >nul 2>nul || (echo Node.js is not installed. Get the LTS version from https://nodejs.org and run this again. & pause & exit /b 1)
call npm install || (echo npm install failed. & pause & exit /b 1)
call npm test
pause
