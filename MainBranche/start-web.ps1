param(
  [int]$Port = 0,
  [switch]$NoOpen
)

$ErrorActionPreference = 'Stop'

$MainRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$EnvFile = Join-Path $MainRoot '.env'
$DshDir = Join-Path $MainRoot 'deepseek-harness'
$PathsScript = Join-Path $MainRoot 'xiahua\scripts\xiahua-paths.cjs'
$RuntimePatchScript = Join-Path $MainRoot 'xiahua\scripts\runtime-patch.cjs'
$PatchTemplate = Join-Path $MainRoot 'xiahua\cordis.patch.yml'
$XiaHuaDir = Join-Path $MainRoot 'xiahua'

# 1. 加载本地 .env（密钥与配置与代码隔离）
if (Test-Path $EnvFile) {
  Get-Content $EnvFile | ForEach-Object {
    $line = $_.Trim()
    if (-not $line -or $line.StartsWith('#')) { return }
    $idx = $line.IndexOf('=')
    if ($idx -gt 0) {
      $key = $line.Substring(0, $idx).Trim()
      $val = $line.Substring($idx + 1).Trim()
      if (($val.StartsWith('"') -and $val.EndsWith('"')) -or ($val.StartsWith("'") -and $val.EndsWith("'"))) {
        $val = $val.Substring(1, $val.Length - 2)
      }
      [Environment]::SetEnvironmentVariable($key, $val, 'Process')
    }
  }
}

if (-not $env:ZAI_CODING_CN_API_KEY) {
  Write-Warning '未检测到 ZAI_CODING_CN_API_KEY，请检查 MainBranche\.env 文件。'
}

if ($Port -le 0) {
  if ($env:XIAHUA_WEB_PORT -and ($env:XIAHUA_WEB_PORT -as [int]) -gt 0) {
    $Port = [int]$env:XIAHUA_WEB_PORT
  } else {
    $Port = 3080
  }
}

$pathsInfo = (& node.exe $PathsScript --ensure --migrate --json | ConvertFrom-Json)
$XiaHuaDataDir = if ($pathsInfo.paths) { $pathsInfo.paths.dataDir } else { $pathsInfo.dataDir }
$DshHome = if ($pathsInfo.paths) { $pathsInfo.paths.dshHome } else { $pathsInfo.dshHome }
$CompileCacheDir = if ($pathsInfo.paths) { $pathsInfo.paths.compileCacheDir } else { $pathsInfo.compileCacheDir }

$env:XIAHUA_DATA_DIR = $XiaHuaDataDir
$env:DSH_HOME = $DshHome
$env:NODE_COMPILE_CACHE = $CompileCacheDir
$env:XIAHUA_DSH_DIR = $DshDir
$env:XIAHUA_APP_ROOT = Join-Path $MainRoot 'xiahua-desktop'

$PatchFile = (& node.exe $RuntimePatchScript --template $PatchTemplate --xiahua-dir $XiaHuaDir --output-dir $XiaHuaDataDir).Trim()

$BootstrapScript = Join-Path $MainRoot 'xiahua\scripts\bootstrap-profile.cjs'
if (Test-Path $BootstrapScript) {
  & node.exe $BootstrapScript --dsh-home $DshHome --install-community
}

$PnpmCmd = Join-Path $DshDir 'node_modules\.bin\pnpm.cmd'
if (-not (Test-Path $PnpmCmd)) {
  throw "未找到 $PnpmCmd，请先在 deepseek-harness 目录下执行 pnpm install 与 pnpm run build:artifacts。"
}

Write-Host "[XiaHua] DATA_DIR = $XiaHuaDataDir"
Write-Host "[XiaHua] DSH_HOME = $DshHome"
Write-Host "[XiaHua] Patch    = $PatchFile"
Write-Host "[XiaHua] Web URL  = http://127.0.0.1:$Port"

Push-Location $DshDir
try {
  $argsList = @('dsh', 'web', '--patch', $PatchFile, '--port', "$Port")
  if ($NoOpen) { $argsList += '--no-open' }
  & $PnpmCmd @argsList
} finally {
  Pop-Location
}
