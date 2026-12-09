@echo off
rem Launch the Todo desktop app without a console window.
rem ASCII only: cmd.exe may use a legacy code page and garble non-ASCII text.
setlocal
cd /d "%~dp0"
set "APPDIR=%~dp0"
if "%APPDIR:~-1%"=="\" set "APPDIR=%APPDIR:~0,-1%"
if exist "node_modules\electron\dist\electron.exe" (
  start "" "node_modules\electron\dist\electron.exe" "%APPDIR%" %*
) else (
  echo Electron is not installed in this folder.
  echo Run this once first:  npm install
  pause
)
endlocal
