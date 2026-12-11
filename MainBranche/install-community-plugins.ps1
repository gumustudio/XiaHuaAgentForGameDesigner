param(
  [switch]$Force,
  [switch]$Strict
)

$ErrorActionPreference = 'Stop'

$MainRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$PathsScript = Join-Path $MainRoot 'xiahua\scripts\xiahua-paths.cjs'
$BootstrapScript = Join-Path $MainRoot 'xiahua\scripts\bootstrap-profile.cjs'

if (-not (Test-Path $BootstrapScript)) {
  throw "未找到引导脚本: $BootstrapScript"
}

$pathsInfo = (& node.exe $PathsScript --ensure --migrate --json | ConvertFrom-Json)
$XiaHuaDataDir = if ($pathsInfo.paths) { $pathsInfo.paths.dataDir } else { $pathsInfo.dataDir }
$DshHome = if ($pathsInfo.paths) { $pathsInfo.paths.dshHome } else { $pathsInfo.dshHome }
$env:XIAHUA_DATA_DIR = $XiaHuaDataDir
$env:DSH_HOME = $DshHome

$nodeArgs = @($BootstrapScript, '--dsh-home', $DshHome, '--install-community')
if ($Force) { $nodeArgs += '--force' }
if ($Strict) { $nodeArgs += '--strict' }

Write-Host '[XiaHua V2] 正在初始化 8 个官方内置可选插件、社区插件市场源及预置社区插件...'
& node.exe @nodeArgs
if ($LASTEXITCODE -ne 0) {
  throw "插件初始化脚本退出码异常: $LASTEXITCODE"
}
Write-Host '[XiaHua V2] 插件生态初始化完成。'
