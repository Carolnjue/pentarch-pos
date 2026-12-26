@echo off
rem Pentarch Local Bridge - double-click to install (by Pentarch Systems).
rem Asks Windows for administrator rights, then runs install.ps1 from this folder.
net session >nul 2>&1
if %errorlevel% neq 0 (
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" %*
echo.
pause
