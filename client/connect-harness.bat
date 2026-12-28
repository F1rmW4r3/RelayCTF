@echo off
setlocal DisableDelayedExpansion
cd /d "%~dp0"
title RelayCTF - DeepSeek Harness
py -3 -c "import sys;sys.exit(sys.version_info < (3,10))" >nul 2>&1
if errorlevel 1 goto python
py -3 -X utf8 -B "%~dp0harness.py" %*
goto done
:python
python -X utf8 -B "%~dp0harness.py" %*
:done
set "RC=%ERRORLEVEL%"
pause
exit /b %RC%
