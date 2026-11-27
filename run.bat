@echo off
setlocal
set "PY=%~dp0venv\Scripts\python.exe"
if not exist "%PY%" (
    echo [VibeSpace] Local virtual environment not found.
    echo [VibeSpace] Run setup.bat first, then start again.
    pause
    exit /b 1
)
set PORT=5566
if not "%~1"=="" set PORT=%~1
echo.
echo   VibeSpace (Django)
echo   Open: http://127.0.0.1:%PORT%/
echo   Other devices: use this PC LAN IP on the same Wi-Fi.
echo   Stop: press Ctrl+C in this window
echo.
"%PY%" "%~dp0manage.py" migrate --noinput
if errorlevel 1 goto :fail
"%PY%" "%~dp0manage.py" runserver 0.0.0.0:%PORT% --noreload
if errorlevel 1 goto :fail
exit /b 0
:fail
echo.
echo [VibeSpace] Server could not start. See the error above.
pause
exit /b 1
