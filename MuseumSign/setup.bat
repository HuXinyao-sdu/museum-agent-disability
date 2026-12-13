@echo off
setlocal
cd /d "%~dp0"
if exist ".venv\Scripts\python.exe" goto install
py -3.12 -m venv .venv
if not errorlevel 1 goto install
if not exist "%LocalAppData%\Programs\Python\Python312\python.exe" goto failed
"%LocalAppData%\Programs\Python\Python312\python.exe" -m venv .venv
if errorlevel 1 goto failed
:install
".venv\Scripts\python.exe" -m pip install -r requirements.txt
if errorlevel 1 goto failed
".venv\Scripts\python.exe" -m tools.prepare_assets
if errorlevel 1 goto failed
echo Ready. Run start.bat to open MuseumSign.
pause
exit /b 0
:failed
echo Setup failed. Check Python 3.12 x64 and the installation messages above.
pause
exit /b 1
