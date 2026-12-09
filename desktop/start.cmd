@echo off
rem 启动事务科桌面端（不弹控制台窗口）
cd /d "%~dp0"
if exist "node_modules\electron\dist\electron.exe" (
  start "" "node_modules\electron\dist\electron.exe" "%~dp0"
) else (
  echo 还没安装依赖，先在本目录运行：npm install
  pause
)
