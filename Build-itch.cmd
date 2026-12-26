@echo off
cd /d "%~dp0"
set "GAME_HOST="
set /p GAME_HOST=Paste your Render HTTPS URL here (or leave blank for offline build) 
node release.mjs
pause
