# XiaHuaForGameDesigner V2 (`MainBranche`)

基于 **DeepSeek Harness (`dsh`)** 的虾滑 V2 最小可运行底座（当前里程碑：**M0.5 · Electron 桌面壳 + DSH 主会话内嵌**）。

## 目录说明

- `deepseek-harness/`：克隆自 `https://github.com/deepseek-ai/deepseek-harness` 的上游源码与构建产物（保持纯净、不直接魔改）。
- `xiahua/cordis.patch.yml`：虾滑 V2 的插件与模型覆盖配置（挂载智谱 Coding Plan `glm-5.3-flash` 并设为默认模型，挂入虾滑最小验证插件）。
- `xiahua/plugins/xiahua-bootstrap/index.ts`：M0 最小验证插件，注册 `xiahua_status` 自检工具。
- `xiahua-desktop/`：虾滑 V2 Electron 桌面壳（对齐 DeepSeek Harness 配色、超椭圆圆角与深浅主题；移除冗余左侧栏，直接复用 DSH 原生会话/插件/自动化管理，顶部保留模式切换与表格检索，右侧保留可折叠表格面板）。
- `.env`（本地 gitignored，模板见 `.env.example`）：存放 `ZAI_CODING_CN_API_KEY` 与端口配置。
- `.dsh-home/`（本地 gitignored）：隔离存放虾滑 V2 自己的会话历史、设置与凭据状态，不污染全局用户目录。
- `start-desktop.bat` / `start-desktop.ps1`：一键启动 Electron 桌面壳（自动拉起并托管本地 `dsh web`）。
- `start-web.bat` / `start-web.ps1`：一键启动独立 Web 调试界面。

## 快速启动

### 方式一：Electron 桌面端（推荐）

双击 `start-desktop.bat`，或在终端执行：

```powershell
powershell -ExecutionPolicy Bypass -File .\start-desktop.ps1
```

首次运行会自动在 `xiahua-desktop/` 安装 Electron，启动后自动托管本地 `dsh`（默认端口 `3081`，占用时自动分配空闲端口）并将主会话区接入 DeepSeek Harness，关闭窗口时自动回收子进程树。

### 方式二：独立本地 Web 界面

双击 `start-web.bat`，或在终端执行：

```powershell
powershell -ExecutionPolicy Bypass -File .\start-web.ps1
```

默认打开 `http://127.0.0.1:3080`（如需仅启动服务不自动弹浏览器，加 `-NoOpen`）。

## 首次使用提示

1. 打开 Web 页面后，在左侧/顶部**选择工作区**（可先选 `D:\AIWork\XiaHuaForGameDesigner\MainBranche` 或任意策划项目目录）。
2. 默认模型已自动指向 **智谱 GLM (Coding Plan) · `glm-5.3-flash`**，可直接发起多轮流式对话。
3. 可发送 `请调用 xiahua_status 工具检查虾滑 V2 状态` 验证自定义插件链路。
