@echo off
chcp 65001 >nul
powershell -ExecutionPolicy Bypass -File "%~dp0start-desktop.ps1" %*
if errorlevel 1 pause
