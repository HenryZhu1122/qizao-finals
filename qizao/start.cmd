@echo off
cd /d "%~dp0.."
set "PYTHONUTF8=1"
echo Open http://127.0.0.1:8796/ when the server is ready.
python -m qizao.server
if errorlevel 1 pause
