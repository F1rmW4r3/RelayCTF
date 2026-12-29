@echo off
setlocal
title RelayCTF v0.13.0
echo RelayCTF v0.13.0 - Open only the address printed below. Keep this window open.
cd /d "%~dp0"
if not exist "%~dp0relay_version.py" (
    echo Please extract the entire ZIP to a new folder before starting RelayCTF.
    pause
    exit /b 1
)
py -3 -c "import sys;sys.exit(sys.version_info < (3,10))" >nul 2>&1
if not errorlevel 1 (
    py -3 -X utf8 -B "%~dp0relay.py" --team %*
    goto finished
)
python -c "import sys;sys.exit(sys.version_info < (3,10))" >nul 2>&1
if errorlevel 1 (
    echo RelayCTF needs Python 3.10 or newer. Install Python and enable the py launcher.
    pause
    exit /b 1
)
python -X utf8 -B "%~dp0relay.py" --team %*
:finished
set "RC=%ERRORLEVEL%"
if not "%RC%"=="0" pause
exit /b %RC%
