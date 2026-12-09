# 在桌面创建「事务科」快捷方式：指向 electron.exe + 应用目录 + 自带图标。
# 直接把裸 electron.exe 固定到任务栏会打开 Electron 欢迎页，因为缺少应用路径参数。
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$exe = Join-Path $root 'node_modules\electron\dist\electron.exe'
$ico = Join-Path $root 'assets\icon.ico'

if (-not (Test-Path $exe)) { throw "找不到 $exe，先运行 npm install" }
if (-not (Test-Path $ico)) { throw "找不到 $ico，先运行 tools\make-icon.js" }

$lnk = Join-Path ([Environment]::GetFolderPath('Desktop')) '事务科.lnk'
$shell = New-Object -ComObject WScript.Shell
$sc = $shell.CreateShortcut($lnk)
$sc.TargetPath = $exe
$sc.Arguments = '"' + $root + '"'
$sc.WorkingDirectory = $root
$sc.IconLocation = $ico + ',0'
$sc.Description = '事务科 · 今日待办'
$sc.WindowStyle = 1
$sc.Save()

Write-Output "CREATED $lnk"
