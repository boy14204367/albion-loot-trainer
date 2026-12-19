@echo off
chcp 65001 >nul
cd /d "%~dp0"

where python >nul 2>nul
if %errorlevel%==0 (
  echo Starting local server with Python on http://localhost:8765/index.html ...
  start "" http://localhost:8765/index.html
  python -m http.server 8765
  goto :eof
)

where py >nul 2>nul
if %errorlevel%==0 (
  echo Starting local server with Python Launcher on http://localhost:8765/index.html ...
  start "" http://localhost:8765/index.html
  py -3 -m http.server 8765
  goto :eof
)

echo Python not found. Starting built-in Windows PowerShell static server...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\serve.ps1" -Port 8765 -OpenBrowser
