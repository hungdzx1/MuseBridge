@echo off
cd /d "%~dp0"
if not exist ".env" copy ".env.example" ".env" >nul
echo Starting Muse Bridge Server...
"%~dp0target\debug\muse-bridge-server.exe"
pause
