@echo off
setlocal
pushd "%~dp0" || exit /b 1
py -3 -c "import sys;sys.exit(sys.version_info < (3,10))" >nul 2>&1
if not errorlevel 1 (
    py -3 -X utf8 -B host.py %*
    goto finished
)
python -c "import sys;sys.exit(sys.version_info < (3,10))" >nul 2>&1
if errorlevel 1 (
    echo RelayCTF needs Python 3.10 or newer. Install Python and enable the py launcher.
    pause
    popd
    exit /b 1
)
python -X utf8 -B host.py %*
:finished
set "RC=%ERRORLEVEL%"
popd
if not "%RC%"=="0" pause
exit /b %RC%
