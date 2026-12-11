# XiaHuaForGameDesigner V2 (`MainBranche`)

基于 **DeepSeek Harness (`dsh`)** 的虾滑 V2 最小可运行底座（当前里程碑：**M0.5 · Electron 桌面壳 + DSH 主会话内嵌**）。

## 目录说明

- `deepseek-harness/`：克隆自 `https://github.com/deepseek-ai/deepseek-harness` 的上游源码与构建产物（保持纯净、不直接魔改）。
- `xiahua/cordis.patch.yml`：虾滑 V2 的插件、预设与模型覆盖配置（默认模型 `glm-5.3-flash`，新增默认 `虾滑策划模式` 同时保留原生 4 模式并启用 `tool-plugin-manager` / `tool-plugin-market`，停用 DeepSeek 官方 API/遥测/源码开发提示/推荐卡片，并挂入虾滑全套原生插件）。
- `xiahua/scripts/xiahua-paths.cjs` / `xiahua-paths.ts`：统一用户数据目录解析与首次自动迁移模块（Windows 默认落盘在 `C:\Users\<用户名>\AppData\Roaming\XiaHua\`，支持 `XIAHUA_USER_DATA_DIR` / `XIAHUA_DATA_DIR` 测试隔离覆盖；首次切换时从开发期遗留的 `MainBranche/.dsh-home` 无损单次迁移）。
- `xiahua/scripts/bootstrap-profile.cjs`：Web Profile 幂等首启引导模块（供 `xiahua-desktop/main.js`、`start-web.ps1`、`start-desktop.ps1` 与 `install-community-plugins.ps1` 共用）：首次自动在 `%APPDATA%\XiaHua\dsh-home\profiles\web\package.json` 启用 8 个官方内置实验包、在 `profiles/web/cordis.patch.yml` 预置社区插件市场双索引源，并支持经官方 `dsh plugin --profile web` 预装 2 款高频社区插件（`dsh-mermaid` / `dsh-smart-charts`，含自动 `allowBuilds` 与 `allow-version` 兼容放行，并自动移除已收敛为原生插件的 `@fooxe/dsh-memory`）；已种子项记录于 `%APPDATA%\XiaHua\dsh-home\xiahua-profile-seed.json`，后续重启不会覆盖用户手动开关选择。
- `xiahua/skills/`：虾滑内置只读技能目录（预置 5 个通用技能 `xiahua-plugin-dev` / `self-evolution` / `find-skills` / `skill-creator` / `game-table-workflow` 与 4 个四大引擎策划专属技能 `ue-designer` / `unity-designer` / `godot-designer` / `cocos-designer`，均 100% 适配 DeepSeek Harness / 虾滑 V2 架构并与具体项目解耦；由 `xiahua-skill-manager` 接管并保留原生 `office` / `smart-charts` 技能）。
- `xiahua/plugins/xiahua-bootstrap/index.ts`：M0 最小验证插件，注册 `xiahua_status` 自检工具。
- `xiahua/plugins/xiahua-brand/`：虾滑 V2 原生品牌插件，移除侧栏与欢迎页两处 Logo（左上角仅保留纯文字「虾滑」），配合 `cordis.patch.yml` 关闭 DeepSeek 原有品牌、登录、意见反馈与消息点踩入口。
- `xiahua/plugins/xiahua-designer-context/`：虾滑 V2 策划上下文注入插件（挂载于 `虾滑策划模式` 预设作用域内，通过 `ctx.systemPrompt.context()` 动态读取 `ctx.xiahuaSettings` 活跃项目环境与 `ctx.xiahuaGameEngines` 识别出的游戏引擎/版本/目录约定及 MCP 连接状态并注入运行时上下文快照）。
- `xiahua/plugins/xiahua-settings/`：虾滑 V2 原生设置、分支工作区联动与老版数据导入双端插件（`dsh.client`）：① 在设置面板内注入「游戏项目」与「策划表格」两个页签，配置原子保存于 `%APPDATA%\XiaHua\xiahua-settings.json` 并暴露 `ctx.xiahuaSettings`；② 宿主侧 `workspace-sync.ts` 实时将分支环境对账同步并置顶为左侧工作区（优先 `projectFolder`，回退 `excelFolder`，标题与环境名一致），自动清理启动残留的内部 `deepseek-harness` 默认工作区，并对受管分支工作区施加前后端双重不可删/不可改名保护；③ 内置 `legacy-importer.ts` 只读检测老版 `%APPDATA%\xiahua-excel-lite`，在「游戏项目」页签提供分项安全导入（项目环境与表格偏好 / 用户自装 Skill 跳过 `innerskill` / 可选历史长期记忆，自动剔除废弃的 `flowchartFolder` 与 `kgsceneIntegration` 等耦合字段，绝不修改老版目录）。
- `xiahua/plugins/xiahua-about/`：虾滑 V2 原生「关于」与 GitHub Releases 自动更新双端插件（`dsh.client`），在设置面板末尾注入「关于」页签；展示产品名片、实时内核与表格引擎版本、双轨许可声明及 GitHub 快捷入口，并在宿主侧提供启动延迟检查 + 定期后台检查（默认每 6 小时，持久化于 `%APPDATA%\XiaHua\xiahua-update-state.json`）、SemVer/预发布版本比对、SSE 实时进度流式下载安装包（落盘 `%APPDATA%\XiaHua\updates\` + SHA-256 校验）及一键启动安装程序能力。
- `xiahua/plugins/xiahua-skill-manager/`：虾滑 V2 原生技能管理双端插件（`dsh.client`），注册 `xiahua-skills` 自定义 Skill Provider 统一接管只读内置目录 `xiahua/skills/` 与可写用户目录 `%APPDATA%\XiaHua\skills\`，状态原子持久化于 `%APPDATA%\XiaHua\xiahua-skills-state.json`，提供受鉴权的 `/xiahua/skills/*` 接口（含零依赖防路径穿越 ZIP 导入、安全/依赖校验与在线编辑），通过 `sidebar.panellist` 原生融入左侧边栏「技能」页，启停/编辑/导入均零重启热生效至模型目录与聊天框 `/` 补全。
- `xiahua/plugins/xiahua-browser/`：虾滑 V2 双端原生浏览器插件（`dsh.client` + `ai.ts`），界面侧启用 DSH 原生 `ui-sidebar-browser` 并通过 SSE 与顶栏 `🌐` 按钮桥接；AI 侧在 `虾滑策划模式` 中自动探测本机 Chrome / Edge 路径并挂载 DSH 内置 `@deepseek-ai/dsh-browser-use` + `@deepseek-ai/dsh-experimental-browser-use-playwright-mcp`（`mode: launch`, `headless: true`，无可用 Chromium 时自动降级跳过不阻断会话），同时注册 `xiahua_open_browser` 工具支持在右侧栏直接为策划展示网页。
- `xiahua/plugins/xiahua-flowchart/`：虾滑 V2 通用策划流程图与状态机设计插件（`@xyflow/react` + `@dagrejs/dagre`），注册为 DSH 右侧边栏一等标签页「流程图」并与顶栏「流程图」按钮打通；读写当前工作区 `flowcharts/*.flow.json`，内置 5 类通用策划节点、双击内联编辑、`Ctrl+S` 保存、一键 `dagre` 自动排版（TB/LR）、复制 Mermaid 与高清 PNG 导出，并通过 AI 工具 `xiahua_flowchart`（`list/read/save`）与 SSE 实现 AI 生成后画布实时刷新。
- `xiahua/plugins/xiahua-web-search/`：虾滑 V2 零配置内置免费多引擎聚合搜索插件（不依赖任何外部 npm 包与 API Key），通过 `ctx.web.registerSearchProvider()` 注册 `xiahua-free-search` 并在 `cordis.patch.yml` 设为唯一默认 `searchProvider`；并发聚合国内免代理直连源（360 搜索/资讯、必应中国 RSS/HTML）与 DuckDuckGo HTML/Lite，内置广告与跳链过滤、诱饵页相关性门禁、URL 归一化去重、RRF 多源融合排序与 5 分钟短期缓存，在「插件 → 网页搜索与获取」页面原生展示并供内置 `web_search` 工具开箱调用。
- `xiahua/plugins/xiahua-tables/`：虾滑 V2 策划表格全栈双端插件（`dsh.client` + `tools.ts`）：① 独立右侧停靠表格目录树，实时扫描当前项目环境的 `excelFolder`；② 基于 `mtimeMs + size` 增量持久化索引的毫秒级查表工具 `xiahua_table_investigate`（跨表主键与外键引用秒查）与 `xiahua_table_query`（兼容 1~5 行中英文表头查看及严格列名条件筛选，错列名直接报错并给相似度 Top-5 提示）；③ 三重防冲突安全改表工具 `xiahua_table_edit`（Univer 编辑器脏状态协同锁硬拦截 + 乐观基线 `mtimeMs` 校验 + 外部 `~$` / 句柄占用检测 + 写前备份原子落盘）；④ 通过 DSH 原生 `tool.call.toolview` 在对话流渲染字段级可视化 Diff 卡片，支持直达编辑器打开与一键撤回原样恢复。
- `xiahua/plugins/xiahua-memory/`：虾滑 V2 原生长期记忆与每日自动做梦整理（AutoDream）双端插件（`dsh.client` + `preset-context.ts`）：① 在 `%APPDATA%\XiaHua\memory\` 维护人类可读的分层 Markdown 记忆（`MEMORY.md` 硬上限 ≤ 150 行且 ≤ 4KB 动态注入 `虾滑策划模式`、`project.md`、`lessons.md`、`preferences.md`、`recent.md` 与只归档不硬删的 `archive.md`）；② 暴露 `xiahua_memory_read`、`xiahua_memory_write` 与宿主侧增量会话采集工具 `xiahua_dream_collect`（基于 `dream-state.json` 游标自动排除做梦任务自身、子代理、空会话与纯寒暄）；③ 首次幂等调用 `ctx.schedule.create` 出厂预置每日 03:00（`Asia/Shanghai`）的 `每日记忆整理（AutoDream）` 自动化任务并固定复用单个梦境会话，后续严格尊重用户在界面上的暂停/改时/编辑；④ 客户端样式精准裁剪「自动化任务」空态推荐卡片，仅保留「每日简报」与「每周回顾」。
- `xiahua/plugins/xiahua-game-engines/`：虾滑 V2 四大游戏引擎原生 MCP 接入与自动识别宿主插件：① 首次启动经 `configEditor.insert` + `pluginManager.setPluginEnabled(..., false)` 向当前 profile patch 幂等播种 4 台引擎 MCP 服务器（`unreal_engine`、`unity_engine`、`cocos_creator`、`godot_engine`，全部显式 `toolLoading: 'on-demand'` 且零 `!!js` 表达式，初始化标记记录于 `$DSH_HOME/xiahua-engines-state.json`），支持在「插件 → 连接器」自由开关及编辑端口/环境变量；② 提供 `detectProjectEngine` 自动探测 `*.uproject` / `ProjectSettings/ProjectVersion.txt` / `project.godot` / Cocos `package.json`（`creator`）或 `settings/v2` + `assets`；③ 暴露 `/xiahua/engines/*` 受鉴权接口与 `ctx.xiahuaGameEngines`，驱动「设置 → 游戏项目」的「游戏引擎与 MCP 连接」卡片（一键启停、连接检测与 3 步开启指引）以及策划上下文注入。
- `xiahua-desktop/`：虾滑 V2 Electron 桌面壳（1:1 对齐 DSH 视觉与深浅主题；显式将 Electron `userData` 固定到 `%APPDATA%\XiaHua\`，不与老版共用目录；顶栏「对话 / 表格 / 流程图 / 浏览器」四入口均已实装；内含纯开源 Univer Preset 表格工作台 `tables-editor/` 与 Node 宿主表格安全读写网关 `tables-backend/`，缓存与备份统一写入 `%APPDATA%\XiaHua\tables-cache\`）。
- `.env`（本地 gitignored，模板见 `.env.example`）：存放 `ZAI_CODING_CN_API_KEY` 与端口配置。
- **用户数据目录**（Windows 默认 `C:\Users\<用户名>\AppData\Roaming\XiaHua\`，与安装目录/源码工作区彻底解耦）：
  - `dsh-home/`（`DSH_HOME`：profiles、已装插件、连接器、会话、定时任务、凭据）
  - `compile-cache/`（`NODE_COMPILE_CACHE`：Node 24 V8 字节码编译缓存）
  - `xiahua-settings.json` / `skills/` / `xiahua-skills-state.json` / `memory/` / `knowledge/cache/` / `tables-cache/` / `xiahua-update-state.json` / `updates/`
- `install-community-plugins.ps1`：独立插件生态初始化/修复脚本（一键配齐 8 个官方内置可选实验包、社区市场源及 `dsh-mermaid` / `dsh-smart-charts`，加 `-Force` 可强制重装）。
- `start-desktop.bat` / `start-desktop.ps1`：一键启动 Electron 桌面壳（首次运行自动执行插件生态初始化与依赖安装；后续跳过 PowerShell 壳直启 `electron.exe`，使用预编译 `apps/cli/lib/bin.js` + 并行抢跑启动 + 系统托盘常驻秒开）。
- `start-web.bat` / `start-web.ps1`：一键启动独立 Web 调试界面（启动前自动执行幂等插件首启引导）。

## 快速启动

### 方式一：Electron 桌面端（推荐）

双击 `start-desktop.bat` 即可无黑框直启（首次缺失 Electron 时会自动安装）。
- **冷启动加速**：自动使用预编译 `apps/cli/lib/bin.js` + Node V8 字节码缓存并与 Electron 初始化并行启动。
- **托盘秒开**：点右上角关闭窗口默认最小化至 Windows 系统托盘（后台保活引擎），再次点击托盘或双击 `start-desktop.bat` 可零等待秒开；需要彻底关闭时，请右键系统托盘选择「彻底退出（关闭引擎）」，或在右上角状态浮窗点击「彻底退出」。

### 方式二：独立本地 Web 界面

双击 `start-web.bat`，或在终端执行：

```powershell
powershell -ExecutionPolicy Bypass -File .\start-web.ps1
```

默认打开 `http://127.0.0.1:3080`（如需仅启动服务不自动弹浏览器，加 `-NoOpen`）。

## 首次使用提示

1. 打开后进入默认 **`虾滑策划模式`**，左侧「插件 → 已安装」已默认启用 8 个官方内置实验包（自定义插件索引、连接器、自动授权审查、侧栏对话、会话搜索、随对话更新的标题、自动电脑操作 CUA、会话续跑）与 2 款社区插件（`dsh-mermaid`、`dsh-smart-charts`）；长期记忆与每日 03:00 自动整理（`每日记忆整理（AutoDream）`）已由虾滑原生 `xiahua-memory` 插件内置提供；点开「插件 → 发现」可直接浏览并安装社区市场插件。
2. 如克隆新副本后希望手动重新初始化或离线后补装预置社区插件，执行：
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\install-community-plugins.ps1
   ```
3. 如使用 `dsh-smart-charts` 生成交互式 ECharts 图表，建议本机已安装 `uv` 或 Python 3.11–3.12（含 `pandas`、`numpy`、`openpyxl`、`xlrd`）；Windows 下默认支持通过 `uv run --python 3.12` 自动按需执行。
4. 默认模型已自动指向 **智谱 GLM (Coding Plan) · `glm-5.3-flash`**，可直接发起多轮流式对话，也可发送 `请调用 xiahua_status 工具检查虾滑 V2 状态` 验证自定义插件链路。
