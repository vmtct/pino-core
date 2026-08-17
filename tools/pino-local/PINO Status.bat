@echo off
setlocal
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0pino-local.ps1" -Action status
pause
endlocal
