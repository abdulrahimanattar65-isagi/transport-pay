@echo off
title TransportPay
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Node.js is not installed.
  echo  1. Open https://nodejs.org  and download the "LTS" version.
  echo  2. Install it - just click Next, Next, Finish.
  echo  3. Then double-click this file again.
  echo.
  pause
  exit /b
)
if not exist "node_modules\express" (
  echo Installing for the first time, please wait...
  call npm install --omit=dev
  if errorlevel 1 ( echo Install failed. Check internet and try again. & pause & exit /b )
)
node server/index.js
pause
