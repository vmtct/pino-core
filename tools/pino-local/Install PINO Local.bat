@echo off
setlocal
echo PINO Local Platform v1
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-pino-local.ps1"
echo.
pause
endlocal
