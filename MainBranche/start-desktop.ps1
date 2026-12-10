param(
  [string]$DshUrl = '',
  [string]$SmokeVerify = '',
  [switch]$SmokeOpenTables
)

$ErrorActionPreference = 'Stop'

$MainRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$DesktopDir = Join-Path $MainRoot 'xiahua-desktop'
$ElectronCmd = Join-Path $DesktopDir 'node_modules\.bin\electron.cmd'

if (-not (Test-Path $DesktopDir)) {
  throw "未找到桌面端目录: $DesktopDir"
}

if (-not (Test-Path $ElectronCmd)) {
  Write-Host '[XiaHua V2 Desktop] 首次运行，正在安装 Electron 依赖...'
  Push-Location $DesktopDir
  try {
    & npm.cmd install
    if ($LASTEXITCODE -ne 0) {
      throw "npm install 失败，退出码: $LASTEXITCODE"
    }
  } finally {
    Pop-Location
  }
}

$argsList = @('.')
if ($DshUrl) {
  $argsList += @('--dsh-url', $DshUrl)
}
if ($SmokeVerify) {
  $argsList += @('--smoke-verify', $SmokeVerify)
}
if ($SmokeOpenTables) {
  $argsList += '--smoke-open-tables'
}

Write-Host '[XiaHua V2 Desktop] 正在启动虾滑 V2 桌面壳（内嵌 DeepSeek Harness）...'
Push-Location $DesktopDir
try {
  & $ElectronCmd @argsList
  exit $LASTEXITCODE
} finally {
  Pop-Location
}
