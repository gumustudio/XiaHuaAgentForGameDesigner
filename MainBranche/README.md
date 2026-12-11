# XiaHua Developer Workspace (`MainBranche`)

基于 **DeepSeek Harness (`dsh`)** 与开源 **Univer** 构建的虾滑（XiaHua）源码开发与打包主干目录。

## 目录结构

- `deepseek-harness/`：上游 [deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness) 只读子模块（零魔改）。
- `xiahua/cordis.patch.yml`：便携式插件、预设与模型覆盖层配置（使用 `__XIAHUA_PLUGINS__` 占位符，由 `runtime-patch.cjs` 启动时展开）。
- `xiahua/scripts/`：
  - `xiahua-paths.cjs` / `xiahua-paths.ts`：统一将全部用户可写数据收拢至 `%APPDATA%\XiaHua\`（支持 `XIAHUA_USER_DATA_DIR` 隔离覆盖）。
  - `runtime-patch.cjs`：按当前工作区或安装目录动态生成 `$XIAHUA_DATA_DIR/runtime-cordis.patch.yml`。
  - `bootstrap-profile.cjs`：Web Profile 幂等首启引导（启用 8 个官方内置可选包、预置社区插件市场源与 `dsh-mermaid` / `dsh-smart-charts`）。
- `xiahua/skills/`：9 个内置只读游戏策划与四大引擎专属技能（`xiahua-plugin-dev`、`self-evolution`、`find-skills`、`skill-creator`、`game-table-workflow`、`ue-designer`、`unity-designer`、`godot-designer`、`cocos-designer`）。
- `xiahua/plugins/`：全部 12 个原生插件（`xiahua-bootstrap`、`xiahua-brand`、`xiahua-designer-context`、`xiahua-settings`、`xiahua-about`、`xiahua-skill-manager`、`xiahua-browser`、`xiahua-flowchart`、`xiahua-web-search`、`xiahua-tables`、`xiahua-memory`、`xiahua-game-engines`）。
- `xiahua-desktop/`：Electron 桌面壳、开源 Univer 独立表格工作台（`tables-editor/`）、Node 表格安全网关（`tables-backend/`）与 Windows NSIS 一键打包脚本（`scripts/package-win.mjs`）。
- `.env`（本地 gitignored，模板见 `.env.example`）：本地可选环境变量与端口配置。

## 本地源码运行

### 1. 构建上游产物（首次）

```powershell
cd deepseek-harness
npx.cmd -y pnpm@11.28.5 install
$env:DSH_EXPERIMENTAL_TYPESCRIPT_COMPILER = "1"
.\node_modules\.bin\pnpm.cmd run build:artifacts
cd ..
```

### 2. 启动桌面端 / 本地 Web

```powershell
# 桌面端（推荐）
.\start-desktop.bat

# 或仅启动本地 Web 服务
.\start-web.bat
```

## 打包 Windows 安装包（Release）

```powershell
cd xiahua-desktop
npm install
npm run dist:win
```

构建完成后将在 `MainBranche/xiahua-desktop/dist/` 生成：
- `XiaHua-<version>-Setup-win-x64.exe`（内置独立 Node 24 与精简扁平化 `dsh-runtime`，终端用户零环境依赖开箱即用）
- `XiaHua-<version>-Setup-win-x64.exe.sha256`
