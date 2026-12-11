# XiaHuaAgentForGameDesigner（虾滑 V2）

[![License](https://img.shields.io/badge/License-Non--Commercial%20%2B%20Attribution%20(Dual%20License)-orange.svg)](LICENSE)
[![Commercial Use](https://img.shields.io/badge/Commercial%20Use-Paid%20License%20Required-red.svg)](#开源许可与商业授权license--commercial-use)
[![Built on DeepSeek Harness](https://img.shields.io/badge/Runtime-DeepSeek%20Harness%20(MIT)-blue.svg)](NOTICE)

面向**游戏策划**的 AI Agent 工作台 V2 重构项目，基于 **DeepSeek Harness (`dsh` / Cordis 微内核)** 构建，采用**小步渐进迁移、插件化挂载、零上游魔改**的演进方式。

> **半开源授权提示**：本项目采用**「非商用源可用 + 商业付费授权」双轨许可**（详见 [LICENSE](LICENSE)）。允许个人学习研究与非商用开源二开（**必须署名 `gumustudio` 且衍生项目须沿用相同非商用限制**）；**任何商业用途及企业/工作室商业项目研发使用均须先付费协商商业授权**。

## 仓库结构

- [Doc/V2重构规划与阶段成果文档.md](Doc/V2重构规划与阶段成果文档.md)：重构路线图、阶段成果验收与资产迁移清单
- `MainBranche/`：V2 代码主干
  - `deepseek-harness/`：上游 [deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness)（以 Git Submodule 方式锁定版本）
  - `xiahua/cordis.patch.yml`：虾滑 V2 覆盖配置（模型路由、默认 `虾滑策划模式` 预设含 `tool-plugin-manager` / `tool-plugin-market`、全局最小去噪与插件挂载）
  - `xiahua/scripts/xiahua-paths.cjs` / `xiahua-paths.ts`：统一用户数据目录解析与首次平滑迁移模块（将所有可写数据标准化至 `%APPDATA%\XiaHua\`，隔离安装目录与源码工作区，支持 `XIAHUA_USER_DATA_DIR` 测试覆盖）
  - `xiahua/scripts/bootstrap-profile.cjs`：Web Profile 幂等首启引导脚本（首次自动启用 8 个官方内置实验包、写入社区市场双索引源，并支持通过官方 `dsh plugin --profile web` 预装 2 款高频社区插件，自动迁出旧第三方 `@fooxe/dsh-memory` 避免双套记忆冲突，绝不覆盖用户后续手动启停配置）
  - `xiahua/skills/`：虾滑内置只读技能目录（预置 5 个通用技能：`xiahua-plugin-dev`、`self-evolution`、`find-skills`、`skill-creator`、`game-table-workflow`，以及 4 个四大引擎策划专属技能：`ue-designer`、`unity-designer`、`godot-designer`、`cocos-designer`；并隔离个人全局编程技能、保留内置 `office` 技能）
  - `xiahua/plugins/xiahua-bootstrap/`：M0 最小验证插件（注册 `xiahua_status` 自检工具）
  - `xiahua/plugins/xiahua-brand/`：原生品牌插件（移除侧栏与欢迎页 Logo，左上角仅保留纯文字「虾滑」，并在配置中禁用 DSH 账号登录与意见反馈）
  - `xiahua/plugins/xiahua-designer-context/`：策划上下文注入插件（在 `虾滑策划模式` 内通过 `ctx.systemPrompt.context()` 动态注入当前活跃项目环境、目录配置及自动识别的游戏引擎版本、目录约定与 MCP 实时连接状态）
  - `xiahua/plugins/xiahua-settings/`：原生设置、分支工作区联动与老版导入双端插件（在设置面板注册「游戏项目」与「策划表格」页签，配置保存于 `%APPDATA%\XiaHua\xiahua-settings.json`；宿主侧实时对账 `workspaceRegistry` 将项目分支环境置顶至左侧「工作区」并施加不可删/不可改名双重保护；内置对老版 `%APPDATA%\xiahua-excel-lite` 的严格只读检测与分项安全导入，支持项目环境与表格偏好、用户自装 Skill、历史长期记忆按需导入并自动剔除废弃耦合字段）
  - `xiahua/plugins/xiahua-about/`：原生「关于」与 GitHub Releases 自动更新双端插件（在设置面板注册「关于」页签，展示产品能力、实时内核版本与双轨许可声明；内置启动延迟检查 + 定期后台检测、SemVer/预发布版本比对、流式进度下载与 SHA-256 校验，并支持一键启动安装包安装）
  - `xiahua/plugins/xiahua-skill-manager/`：原生技能管理双端插件（注册自定义 Skill Provider 统一接管只读内置 `xiahua/skills/` 与可写用户 `%APPDATA%\XiaHua\skills\` 双层目录、独立状态持久化于 `%APPDATA%\XiaHua\xiahua-skills-state.json`、防穿越 ZIP 导入与零重启热刷新，原生融入左侧边栏「技能」入口）
  - `xiahua/plugins/xiahua-browser/`：双端原生浏览器插件（界面侧启用并桥接 DSH 原生 `ui-sidebar-browser` 右侧浏览器与顶栏 `🌐` 按钮；AI 侧自动探测本机 Chrome / Edge 挂载 DSH 内置 Playwright MCP 浏览器工具并在缺失 Chromium 时安全降级，同时提供 `xiahua_open_browser` 工具将网页实时弹到右侧栏）
  - `xiahua/plugins/xiahua-flowchart/`：通用策划流程图与状态机设计插件（基于 `@xyflow/react` + `@dagrejs/dagre`，原生注册为 DSH 右侧边栏一等标签页「流程图」并联动顶栏按钮；支持 `.flow.json`、5 类通用策划节点、自动排版、Mermaid/PNG 导出与 AI `xiahua_flowchart` 工具自动生成和实时刷新）
  - `xiahua/plugins/xiahua-web-search/`：零配置内置免费多引擎聚合搜索插件（对接 `ctx.web.registerSearchProvider()` 注册 `xiahua-free-search` 并设为唯一默认 `searchProvider`；并发融合 360 搜索/资讯、必应中国与 DuckDuckGo，自动过滤广告/跳链/诱饵页、URL 归一化去重与 RRF 融合排序，内建短期缓存，无需任何 API Key）
  - `xiahua/plugins/xiahua-tables/`：策划表格全栈能力插件（独立右侧目录树 + 增量跨表索引与毫秒级查询工具 `xiahua_table_investigate` / `xiahua_table_query` + 三重防冲突安全改表工具 `xiahua_table_edit`；内建 Univer 未保存脏锁协同校验、乐观 `mtimeMs` 基线、外部 Excel/WPS 占用检测、写前备份原子落盘，以及对话内 `tool.call.toolview` 字段级可视化 Diff 卡片与一键撤回）
  - `xiahua/plugins/xiahua-memory/`：原生长期记忆与每日自动做梦整理（AutoDream）双端插件（`%APPDATA%\XiaHua\memory\` 人类可读分层 Markdown 记忆：`MEMORY.md` ≤ 150 行/4KB 核心索引自动注入 `虾滑策划模式`、`project.md` / `lessons.md` / `preferences.md` / `recent.md` / 只归档不硬删的 `archive.md`；提供 `xiahua_memory_read` / `xiahua_memory_write` / `xiahua_dream_collect` 增量过滤采集工具；首次幂等出厂预置每日 03:00 的 `每日记忆整理（AutoDream）` 自动化任务并固定复用专属梦境会话；客户端精准裁剪「自动化任务」空态推荐卡片，仅保留「每日简报」与「每周回顾」）
  - `xiahua/plugins/xiahua-game-engines/`：四大游戏引擎（Unreal Engine 5.8/5.9、Unity、Godot 4、Cocos Creator 3.8+）原生 MCP 接入与引擎自动识别插件（首次启动经 `configEditor.insert` 向 profile patch 幂等播种 4 台 `toolLoading: 'on-demand'` 待命 MCP 服务器，支持在「插件 → 连接器」自由开关与改端口/环境变量；在「设置 → 游戏项目」提供项目目录自动引擎识别、一键联动开关、实时连接检测与 3 步引擎端开启指引）
  - `xiahua-desktop/`：Electron 桌面壳（对齐 DeepSeek Harness 视觉规范；顶栏「对话 / 表格 / 流程图 / 浏览器」四入口已全部实装，彻底移除旧占位层；内置纯官方开源 Univer Preset 表格工作台 `tables-editor/` 与 Node 宿主安全读写网关 `tables-backend/`）
  - `install-community-plugins.ps1`：一键初始化/修复 8 个官方内置实验包、社区市场源与预置社区插件（支持 `-Force`）
  - `start-desktop.bat` / `start-desktop.ps1`：一键启动虾滑 V2 Electron 桌面客户端
  - `start-web.bat` / `start-web.ps1`：一键启动独立本地 Web 对话界面

## 开箱即用插件生态（自动首启初始化）

首次运行 `start-desktop.bat` / `start-web.bat`（或单独执行 `MainBranche\install-community-plugins.ps1`）时，所有用户可写数据均统一收拢在 Windows 用户数据目录 `C:\Users\<用户名>\AppData\Roaming\XiaHua\`（升级 EXE 安装包不丢数据，不污染源码或安装目录，也不与老版 `xiahua-excel-lite` 共用 Chromium 缓存）；通过 `dsh-home/xiahua-profile-seed.json` 保证以下首启初始化幂等（**绝不覆盖用户后续在界面上的手动启停或源修改**）：

- **默认启用的 8 个官方内置可选插件**：`plugin-market-bundle`（发现页）、`client-ui-connectors`（连接器）、`auto-review`（自动授权审查）、`client-ui-sidechat`（侧栏分支对话）、`session-search`（跨历史会话搜索）、`session-titles-bundle`（随对话自动更新标题）、`cua-bundle`（Windows 自动电脑操作 CUA）、`session-auto-resume`（重启续跑）。
- **预置社区插件市场源（插件 → 发现）**：优先 `https://cdn.jsdelivr.net/npm/dsh-plugin-catalog/index.json`，备用 `https://dshmarket.com/index.json`。
- **预装 2 款高频社区插件**（长期记忆已收敛为原生 `xiahua-memory` + AutoDream 插件，自动清理旧第三方 `@fooxe/dsh-memory` 避免双套冲突）：
  1. `dsh-mermaid`：对话内 `mermaid` 代码块直接渲染为支持缩放、全屏、编辑与 SVG 导出的交互矢量图；
  2. `dsh-smart-charts`（`github:hherosoul/dsh-smart-charts`）：将 Excel / CSV / JSON 数值表一键转化为交互式离线 ECharts HTML 图表（自动写入 pnpm `allowBuilds`）。
  > 注：刻意不安装 `dsh-univer-office` 与 `@fooxe/dsh-memory`，避免与虾滑自研独立 Univer 表格工作台及原生 `xiahua-memory` 冲突。

## 快速开始（M0 基线）

```powershell
# 1. 拉取仓库及上游子模块
git clone --recurse-submodules https://github.com/gumustudio/XiaHuaAgentForGameDesigner.git
cd XiaHuaAgentForGameDesigner\MainBranche

# 2. 安装依赖并构建 deepseek-harness 运行时产物
cd deepseek-harness
npx.cmd -y pnpm@11.28.5 install
$env:DSH_EXPERIMENTAL_TYPESCRIPT_COMPILER = "1"
.\node_modules\.bin\pnpm.cmd run build:artifacts
cd ..

# 3. 复制环境变量模板并填入密钥
copy .env.example .env
# 编辑 .env 填入 ZAI_CODING_CN_API_KEY

# 4. 启动虾滑 V2 Electron 桌面端（推荐，首次会自动安装 Electron）
.\start-desktop.bat

# 或仅启动独立本地 Web 对话界面
.\start-web.bat
```

## 开发规范与架构约束（Vibe Coding 指导原则）

> 每次开启新任务或新增模块前，须先遵守以下约束，确保项目长期可维护、可热插拔且易于定位问题。

1. **上游零魔改（只读禁区）**
   - 严禁修改 `MainBranche/deepseek-harness/` 内任何源码；
   - 所有后端能力均以独立插件放于 `xiahua/plugins/`，通过 `xiahua/cordis.patch.yml` 挂载。
2. **薄壳 + 竖切模块（强物理隔离）**
   - 桌面端保持「极薄的壳（窗口、导航、模块注册表）+ 独立业务模块（对话、Univer 表格、流程图、浏览器等）」；
   - **禁止跨模块互相引用内部文件**，模块间通信统一经由壳提供的事件总线；
   - 单文件原则上不超过 **400~500 行**，超限即按职责拆分。
3. **热插拔标准与“拔线测试”**
   - 前端模块统一在注册表声明标准生命周期（挂载 / 激活 / 隐藏 / 卸载 / 自检），后端插件统一在 `cordis.patch.yml` 声明；
   - **验收标准**：在清单中注释掉任意非核心模块后，主程序仍能正常启动与对话，不得白屏或报错。
4. **唯一通信契约与显性报错（禁止静默吞错）**
   - Electron 前后端（IPC）的频道名与数据格式集中定义于唯一契约文件，并做基础参数校验；
   - **严禁空 `try / catch` 静默吞错**；模块边界及插件错误必须携带 `[模块名]` 标签记录，并在界面状态/诊断面板中暴露（模块健康灯 + 最近错误日志）。
5. **表格数据安全唯一闸门**
   - 所有对用户本地 Excel / 配置表的落盘写入（含 Univer 与 AI 工具），必须走统一的「表格读写网关」：**修改前自动快照备份 → 临时文件原子替换 → 写后完整性校验**；
   - 严禁各模块散落直接覆写用户原表。
6. **性能与进程解耦**
   - 重度模块（如 Univer、内置浏览器）按需懒加载，并与对话界面做好视图/进程隔离；
   - 大表格解析、读写与重计算全部放在后台进程（DSH / Worker），严禁阻塞界面主线程。
7. **迭代、冒烟自检与安全回退**
   - **小步验证提交**：每个小步完成后，跑通存量冒烟自检（启动不白屏、核心链路畅通、表格数据无损）再做一次粒度清晰的本地 Conventional Commit（如 `feat(m1): ...`），确保每步可随时 `git reset` / `git revert`；
   - **两轮止损**：同一 Bug 连续修复 2 轮仍越改越乱时，立即回退到上一个干净 commit 重新设计，不在烂代码上继续打补丁；
   - **密钥隔离**：`.env`（真实 API Key）与 `.dsh-home/` 运行态已由 `.gitignore` 隔离，严禁提交到仓库，提交前须检查暂存区。

---

## 开源许可与商业授权（License & Commercial Use）

Copyright © 2026 **gumustudio**. All Rights Reserved.

本项目（`XiaHuaAgentForGameDesigner / 虾滑`）采用 **「非商用源可用 + 商业付费授权」双轨许可（Dual License）**，完整中英文法律文本请查阅根目录 [LICENSE](LICENSE)，第三方开源组件及上游协议声明请查阅 [NOTICE](NOTICE)。

| 使用场景 | 是否允许 | 要求与说明 |
|---|---|---|
| 个人学习、研究、演示、非营利评估 | 允许（免费） | 保留原始版权与许可文件 |
| 基于本项目二次开发并**开源发布**（非商用） | 允许（免费） | **必须显著署名** `gumustudio` 与原仓库链接；完整保留 `LICENSE` 与 `NOTICE`；**衍生开源项目须继续沿用相同非商用限制**（禁止改签为 MIT/Apache 等商用协议绕过限制） |
| 商业公司 / 游戏工作室 / 外包团队用于**商业项目研发与生产** | **禁止（需付费授权）** | 即使仅在公司内部用于商业游戏配表、工具链或工作流，也属于商业使用，须先获取书面商业授权 |
| 出售、转授权、SaaS 托管、集成进闭源/付费商业产品 | **禁止（需付费授权）** | 须先与版权方协商并签署付费商业授权协议 |

### 二次开发开源署名示例

如您基于本项目进行非商用二次开发并开源，请在仓库 `README` 及软件「关于」界面显眼位置保留类似声明：

> 本项目基于 [gumustudio/XiaHuaAgentForGameDesigner（虾滑）](https://github.com/gumustudio/XiaHuaAgentForGameDesigner) 二次开发，遵循原项目「非商用署名半开源许可协议」，仅限非商业用途，商用请联系原版权方 `gumustudio` 获取授权。

### 获取商业授权（Commercial Licensing）

如需将虾滑用于游戏工作室/企业团队生产环境、商业项目配表协作、闭源二次开发或定制功能支持，请通过以下方式联系 `gumustudio` 协商商业授权：

- **GitHub Issue（推荐）**：[提交商业授权咨询 Issue](https://github.com/gumustudio/XiaHuaAgentForGameDesigner/issues/new?template=commercial-license.md)
- **商务邮箱**：`<请替换为您的商务邮箱>`
- **微信联系**：`<请替换为您的微信号或商务联系方式>`

> **第三方开源声明**：本许可仅覆盖本仓库中由 `gumustudio` 原创的虾滑代码与资源；引用的上游子模块与开源依赖（如 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) MIT、[Univer](https://github.com/dream-num/univer) Apache-2.0、[React Flow](https://github.com/xyflow/xyflow) MIT）均保留其各自原始开源协议，详见 [NOTICE](NOTICE)。
