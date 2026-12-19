@echo off
setlocal
rem ============================================================
rem  Creative Cafe launcher (Windows)
rem  ASCII-only on purpose: cmd parses .bat with the active code page,
rem  so any non-ASCII byte can break the script under UTF-8 terminals.
rem  Real logic lives in scripts\start.ps1 (UTF-8 with BOM).
rem ============================================================

set "ARGS="
:parse
if "%~1"=="" goto :run
if /i "%~1"=="--check"    (set "ARGS=%ARGS% -Check"   & shift & goto :parse)
if /i "%~1"=="--no-pause" (set "ARGS=%ARGS% -NoPause" & shift & goto :parse)
if /i "%~1"=="--help"     (set "ARGS=%ARGS% -Help"    & shift & goto :parse)
if /i "%~1"=="-h"         (set "ARGS=%ARGS% -Help"    & shift & goto :parse)
set "ARGS=%ARGS% %~1"
shift
goto :parse

:run
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start.ps1" %ARGS%
set "CODE=%errorlevel%"
endlocal & exit /b %CODE%
