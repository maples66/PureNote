@echo off
chcp 65001 >nul
REM Sujian / PureNote PC build (double-click). Needs build-pc.ps1 in the same folder.
REM Extra args are passed to the ps1, e.g.: build-pc.bat -Name "Sujian-Setup-0.1.0-win-x64"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0build-pc.ps1" %*
echo.
pause
