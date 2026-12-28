@echo off
setlocal
cd /d "%~dp0"
py -3 -c "import sys;sys.exit(sys.version_info < (3,10))" >nul 2>&1
if not errorlevel 1 (
    py -3 -X utf8 -B "%~dp0join.py" %*
    goto finished
)
python -c "import sys;sys.exit(sys.version_info < (3,10))" >nul 2>&1
if errorlevel 1 (
    echo RelayCTF needs Python 3.10 or newer. Install Python and enable the py launcher.
    pause
    exit /b 1
)
python -X utf8 -B "%~dp0join.py" %*
:finished
set "RC=%ERRORLEVEL%"
if not "%RC%"=="0" pause
exit /b %RC%
