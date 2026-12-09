# 在桌面创建「事务科」快捷方式。
# 优先指向打包好的独立 exe（dist\事务科-win32-x64\事务科.exe）；
# 没打包时退回 electron.exe + 应用目录参数。
# 直接把裸 electron.exe 固定到任务栏只会打开 Electron 欢迎页。
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$packaged = Join-Path $root 'dist\事务科-win32-x64\事务科.exe'
$devExe = Join-Path $root 'node_modules\electron\dist\electron.exe'
$ico = Join-Path $root 'assets\icon.ico'

if (Test-Path $packaged) {
  $exe = $packaged
  $args = ''
  $useIco = $false   # 独立 exe 自带图标，不再指外部 ico（搬走目录也不会丢）
} elseif (Test-Path $devExe) {
  $exe = $devExe
  $args = '"' + $root + '"'
  $useIco = $true
} else {
  throw "既没有打包产物，也没有 node_modules\electron；先 npm install 或 npm run dist"
}

$lnk = Join-Path ([Environment]::GetFolderPath('Desktop')) '事务科.lnk'
$shell = New-Object -ComObject WScript.Shell
$sc = $shell.CreateShortcut($lnk)
$sc.TargetPath = $exe
$sc.Arguments = $args
$sc.WorkingDirectory = Split-Path -Parent $exe
if ($useIco -and (Test-Path $ico)) {
  $sc.IconLocation = $ico + ',0'
} else {
  # 指回 exe 自身的内嵌图标（直接置空不会清掉旧值）
  $sc.IconLocation = $exe + ',0'
}
$sc.Description = '事务科 · 今日待办'
$sc.WindowStyle = 1
$sc.Save()

Write-Output "CREATED $lnk"
Write-Output "TARGET  $exe"
