@echo off
chcp 65001 >nul
set "ELECTRON_EXE=%~dp0xiahua-desktop\node_modules\electron\dist\electron.exe"
if exist "%ELECTRON_EXE%" (
  start "" /B "%ELECTRON_EXE%" "%~dp0xiahua-desktop" %*
  exit /b 0
)
powershell -ExecutionPolicy Bypass -File "%~dp0start-desktop.ps1" %*
if errorlevel 1 pause
