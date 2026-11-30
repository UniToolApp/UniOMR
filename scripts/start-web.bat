@echo off
rem Run UniOMR as a local website (this computer only) and open the browser.
cd /d "%~dp0.."
if not exist app\dist\index.html (cd app && call npm install && call npm run build && cd ..)
cd engine
python -m uniomr --web %*
