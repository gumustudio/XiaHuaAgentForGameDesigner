# 虾滑开发与打包 · Windows x64

目录分工、四个工作台与数据路径见[架构说明](../Doc/ARCHITECTURE.md)。上游 `deepseek-harness/` 是只读子模块。虾滑插件通过 [cordis.patch.yml](xiahua/cordis.patch.yml) 注册，桌面脚本见 [package.json](xiahua-desktop/package.json)。

## 首次构建

克隆时带上 `--recurse-submodules`。准备 Git 和带 npm 的 Node.js（`^24.22.3 || >=26.13.1`）。Node.js 要求与 pnpm 版本以 `deepseek-harness/package.json` 为准。在 `MainBranche/` 打开 PowerShell，执行以下命令。

```powershell
Set-Location deepseek-harness
$pnpmSpec = (Get-Content -LiteralPath package.json -Raw | ConvertFrom-Json).packageManager
npx.cmd --yes $pnpmSpec install --frozen-lockfile
$env:DSH_EXPERIMENTAL_TYPESCRIPT_COMPILER = "1"
.\node_modules\.bin\pnpm.cmd run build:artifacts
Set-Location ..
npm.cmd ci --prefix .\xiahua\plugins\xiahua-flowchart
npm.cmd ci --prefix .\xiahua-desktop
```

## 本地运行

在 `MainBranche/` 运行 `.\start-desktop.ps1` 启动桌面端，或用 `.\start-web.bat` 单独启动 DSH Web 服务。端口等可选配置见 [.env.example](.env.example)。

以下命令在 `MainBranche/xiahua-desktop/` 执行。

| 命令 | 用途 |
| --- | --- |
| `npm start` | 直接启动 Electron |
| `npm run build:tables` / `npm run build:flowchart` | 分别重建 Univer 和 React Flow 前端包 |
| `npm run check:upstream` | 检查 DSH、Univer、Electron 和 ExcelJS 版本 |
| `npm run dist:win` | 构建 Windows x64 安装包和 SHA-256 校验文件 |
| `npm run dist:win:dir` | 只生成解包目录 `dist/win-unpacked/` |

## 打包与清理

[打包脚本](xiahua-desktop/scripts/package-win.mjs) 会捆绑当前 Node.js 和精简的 DSH 运行时。生成安装包需要 electron-builder 缓存中的 `makensis.exe` 和 `7za.exe`。构建会清理 `dist/` 下的旧安装包及校验文件，输出 `XiaHua-<version>-Setup-win-x64.exe` 和对应的 `.sha256`。

默认打包后删除解包目录。需保留时用 `npm run dist:win -- --keep-unpacked`。[npm run clean](xiahua-desktop/scripts/clean-artifacts.mjs) 还会删除旧版 `MainBranche/.dsh-home/` 和 `.node-compile-cache/`，执行前请确认旧数据已迁移。
