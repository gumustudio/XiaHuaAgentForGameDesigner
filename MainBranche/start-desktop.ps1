param(
  [string]$DshUrl = '',
  [string]$SmokeVerify = '',
  [switch]$SmokeOpenTables,
  [switch]$SmokeNewChat
)

$ErrorActionPreference = 'Stop'

$MainRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$DesktopDir = Join-Path $MainRoot 'xiahua-desktop'
$ElectronExe = Join-Path $DesktopDir 'node_modules\electron\dist\electron.exe'
$ElectronCmd = Join-Path $DesktopDir 'node_modules\.bin\electron.cmd'

if (-not (Test-Path $DesktopDir)) {
  throw "未找到桌面端目录: $DesktopDir"
}

if (-not (Test-Path $ElectronExe) -and -not (Test-Path $ElectronCmd)) {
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

$BundleJs = Join-Path $DesktopDir 'renderer\tables-editor.bundle.js'
if (-not (Test-Path $BundleJs)) {
  Write-Host '[XiaHua V2 Desktop] 正在构建 Univer 表格编辑器离线包...'
  Push-Location $DesktopDir
  try {
    & npm.cmd run build:tables
    if ($LASTEXITCODE -ne 0) {
      throw "build:tables 失败，退出码: $LASTEXITCODE"
    }
  } finally {
    Pop-Location
  }
}

$FlowchartDir = Join-Path $MainRoot 'xiahua\plugins\xiahua-flowchart'
if ((Test-Path $FlowchartDir) -and (-not (Test-Path (Join-Path $FlowchartDir 'node_modules')))) {
  Write-Host '[XiaHua V2 Desktop] 正在安装通用流程图插件依赖...'
  Push-Location $FlowchartDir
  try {
    & npm.cmd install
    if ($LASTEXITCODE -ne 0) {
      throw "xiahua-flowchart npm install 失败，退出码: $LASTEXITCODE"
    }
  } finally {
    Pop-Location
  }
}

$FlowBundleJs = Join-Path $DesktopDir 'renderer\flowchart-editor.bundle.js'
if (-not (Test-Path $FlowBundleJs)) {
  Write-Host '[XiaHua V2 Desktop] 正在构建独立流程图工作台离线包...'
  Push-Location $DesktopDir
  try {
    & npm.cmd run build:flowchart
    if ($LASTEXITCODE -ne 0) {
      throw "build:flowchart 失败，退出码: $LASTEXITCODE"
    }
  } finally {
    Pop-Location
  }
}

$BootstrapScript = Join-Path $MainRoot 'xiahua\scripts\bootstrap-profile.cjs'
if (Test-Path $BootstrapScript) {
  & node.exe $BootstrapScript --install-community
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
if ($SmokeNewChat) {
  $argsList += '--smoke-new-chat'
}

Write-Host '[XiaHua V2 Desktop] 正在启动虾滑 V2 桌面端...'
Push-Location $DesktopDir
try {
  if (Test-Path $ElectronExe) {
    if ($SmokeVerify) {
      & $ElectronExe @argsList | Out-Default
    } else {
      Start-Process -FilePath $ElectronExe -ArgumentList $argsList -WorkingDirectory $DesktopDir
    }
  } else {
    & $ElectronCmd @argsList
  }
  exit $LASTEXITCODE
} finally {
  Pop-Location
}
