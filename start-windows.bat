@echo off
REM Starts the Jarvis hub on Windows (for testing on the laptop, or as the laptop helper).
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Get the LTS version from https://nodejs.org & pause & exit /b 1)
if not exist node_modules (echo Installing dependencies... & call npm install --omit=dev)
if not exist .env (copy .env.example .env >nul & echo Created .env - open it in Notepad and set ADMIN_PASSWORD, then run this again. & notepad .env & exit /b 0)
start "" http://localhost:8787/admin/
node apps\hub\src\server.js
pause
