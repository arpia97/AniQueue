@echo off
setlocal
cd /d "%~dp0"
title AniQueue - close this window to stop
set "mode="
if "%~1"=="--no-browser" set "mode=--no-browser"
python -I -B -c "import sys;sys.exit(sys.version_info < (3,10))" >nul 2>&1
if not errorlevel 1 (
    python -I -B "%~dp0aniqueue.py" %mode%
    goto done
)
py -3 -I -B -c "import sys;sys.exit(sys.version_info < (3,10))" >nul 2>&1
if not errorlevel 1 (
    py -3 -I -B "%~dp0aniqueue.py" %mode%
    goto done
)
echo AniQueue needs Python 3.10 or newer. Download it from https://www.python.org/downloads/
pause
exit /b 1
:done
if errorlevel 1 pause
endlocal
