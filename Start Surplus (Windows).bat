@echo off
rem Double-click to start Surplus: the Discord bot and your website, with data on this computer.
title Surplus
cd /d "%~dp0bot"
where node >nul 2>nul || (echo Node.js is not installed. Get the LTS version from https://nodejs.org and run this again. & pause & exit /b 1)
if not exist node_modules (echo Installing, first run only... & call npm ci --omit=dev || (pause & exit /b 1))
if not exist .env (node setup.js || (pause & exit /b 1))
set OPEN_BROWSER=1
node index.js
pause
