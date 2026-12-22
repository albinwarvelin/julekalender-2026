@echo off
cd /d "%~dp0"
python tools\analytics\launch.py %*
if errorlevel 1 pause
