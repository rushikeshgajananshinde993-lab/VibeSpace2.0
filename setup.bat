@echo off
setlocal
echo.
echo   VibeSpace - one-time setup (safe to run again)
echo.
set "PY=%~dp0venv\Scripts\python.exe"
if not exist "%PY%" (
    echo Creating local virtual environment...
    python -m venv "%~dp0venv"
)
if not exist "%PY%" (
    echo [ERROR] Could not create the virtual environment. Install Python 3.12 first.
    pause
    exit /b 1
)
echo Installing / checking dependencies...
"%PY%" -m pip install --disable-pip-version-check -r "%~dp0requirements.txt"
if errorlevel 1 goto :fail
echo Preparing database...
"%PY%" "%~dp0manage.py" migrate --noinput
if errorlevel 1 goto :fail
echo.
echo Setup complete. Start the app with: run.bat
pause
exit /b 0
:fail
echo.
echo [ERROR] Setup failed. See the message above.
pause
exit /b 1
