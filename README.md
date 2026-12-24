<div align="center">

<img src="MainBranche/xiahua-desktop/assets/icons/xiahua-128.png" alt="XiaHua" width="76" height="76" />

# 虾滑 · XiaHua

**专为游戏策划打造的 AI Agent 原生桌面工作台**

告别通用 AI **「写脚本毁表 · 塞全表爆上下文 · 后台抢文件丢数据」**  
打通传统策划工作流中割裂的 **「Excel 配表 · 系统策划案 · 状态机流程图 · 资料网页 · 游戏引擎」**

<p>
  <strong>简体中文</strong> ·
  <a href="README.en.md">English</a> ·
  <a href="README.ja.md">日本語</a>
</p>

<p>
  <a href="https://github.com/gumustudio/XiaHuaAgentForGameDesigner/releases"><img src="https://img.shields.io/badge/Release-v1.2.3-111827?style=flat-square" alt="Release v1.2.3" /></a>
  <img src="https://img.shields.io/badge/Platform-Windows%20x64-374151?style=flat-square" alt="Windows x64" />
  <a href="NOTICE"><img src="https://img.shields.io/badge/Runtime-DeepSeek%20Harness%20v0.3-2563EB?style=flat-square" alt="DeepSeek Harness v0.3" /></a>
  <img src="https://img.shields.io/badge/Tables-Univer%20v1.7%20%2B%20Lossless%20OOXML-059669?style=flat-square" alt="Univer v1.7 + Lossless OOXML" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Non--Commercial%20%2B%20Attribution-D97706?style=flat-square" alt="License" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/NO%20CLAUDE-MITNC--1.0%20Excluded-DC2626?style=flat-square" alt="NO CLAUDE / MITNC-1.0" /></a>
</p>

<p>
  <a href="https://github.com/gumustudio/XiaHuaAgentForGameDesigner/releases/latest"><strong>下载 Windows 安装包（~30 秒极速安装）</strong></a> ·
  <a href="#为什么不是普通-excel-也不是通用-ai-agent">为什么是虾滑</a> ·
  <a href="#六大核心差异化亮点">核心亮点</a> ·
  <a href="#一体化微内核架构">架构设计</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#开源许可与商业授权">许可与商用授权</a>
</p>

<br />

<img src="docs/images/hero-workspace.png" alt="虾滑游戏策划工作台：跨表外键秒查、无损防冲突改表与字段级可视化 Diff 回退" width="96%" />

<sub>自然语言一句话完成跨表外键核对与无损改表 · 对话流直出字段级可视化 Diff 卡片与手术级一键撤回 · 右侧实时联动项目配表目录树</sub>

</div>

---

## 为什么不是「普通 Excel」，也不是「通用 AI Agent」？

在真实游戏研发中，策划夹在两套不好用的工具范式之间：

- **传统「Excel + 多软件割裂」工作流效率触顶**：策划案在飞书/Word、流程图在 Draw.io、数值分散在几十张上万行的 Excel 里靠肉眼 `VLOOKUP` 排雷、改完再切到游戏引擎核对——**跨表改数极易漏外键、多人共用大表眼花缭乱、主干与活动分支容易改串目录、保存后很难追溯到底动了哪几格**。
- **通用对话 / 编程向 AI Agent（ChatGPT / Cursor / Claude Code 等）对游戏配表“水土不服”**：它们为写代码和纯文本而生，面对复杂的 `.xlsx` 配表往往帮倒忙——**习惯调 Python 脚本重写整张表（瞬间洗白导表工具强依赖的单元格批注、下拉验证、公式、冻结窗格与自定义 XML），看不见百表之间的外键网络（要么瞎编 ID，要么读全表瞬间撑爆 Token），后台硬写文件还会直接冲掉策划手头尚未保存的修改**。

**虾滑（XiaHua）** 从底层针对游戏策划生产管线重新设计了 Agent 的感知、读写锁与交互界面：

| 策划高频痛点 | 传统 Excel + 多软件手工流 | 通用对话 / 编程向 AI Agent | 虾滑 XiaHua（游戏策划原生工作台） |
|---|---|---|---|
| **1. 复杂配表格式与导表兼容** | 格式安全，但批量调数与跨表核对极慢 | 常跑脚本整表覆写，洗白批注、下拉数据验证、公式与自定义 XML，导致导表失败 | **OOXML 无损外科手术回写**：深入 ZIP/XML 层局部修补目标单元格，100% 保留批注、验证、公式、样式与导表元数据；底层 `tools.guard` 硬拦截裸脚本毁表 |
| **2. 百表外键追踪与巨表检索** | 人工跨十几张表 `Ctrl+F` 排查，极易漏改外键引用 | 二进制 `.xlsx` 读不动；要么幻觉编造数值/ID，要么全表转文本瞬间塞爆上下文 | **毫秒级跨表增量索引**：数百张表增量建库，秒查任意主键/外键全表引用网；原生解析游戏多行中英文复合表头，传错列名智能纠错 |
| **3. 人机同时 / 先后改同一张表** | 纯手工操作，无 AI 辅助 | 后台黑盒直接覆写文件，策划手头未保存的修改被静默冲掉、丢数据无提醒 | **Univer × AI 同屏防冲突协同**：共享跨进程写互斥锁、实时输入态/脏锁（`isEditing / isDirty`）拦截 + **三路单元格级 Delta 自动合并**（异行自动合入，同格冲突高亮确认） |
| **4. 改表审查、提案与回退** | 保存后难直观对比改了哪些字段，回退靠翻备份 | 纯文字日志难核对；整文件回滚会连带冲掉策划后续新改的其他行 | **字段级可视化 Diff 卡片 + 手术级单格撤回**：支持「改表前数值提案预览」与「改表后逐格对比」；一键撤回仅还原 AI 改动格，完整保留人工后续修改 |
| **5. 多人共用巨表 & 多分支防串** | 每次手动筛负责人怕乱别人视图；切分支易改错文件夹 | 无“跟进策划”与分支概念，跨分支会话极易串路径 | **零改数「只看自己」视图过滤**（按策划署名一键过滤，不动真实单元格）+ **顶栏多分支一键切换**（工作区、表格树、挂载策划案同步联动） |
| **6. 海量策划案 & 跨会话记忆** | 人工翻长文档查公式，跨模块沟通成本高 | 文档全塞进 Prompt 又贵又降智；换个新会话立刻失忆，每天重复教规矩 | **三级渐进式披露知识库**（仅常驻 ≤3.5KB 总入口 `INDEX.md`，按章节骨架精准下钻，零工程污染）+ **AutoDream 每日凌晨自动归纳记忆** |
| **7. 网页资料调研 & 引擎验证** | 在浏览器、Excel、引擎编辑器间反复切窗口手工搬运 | 无头爬虫进不去需登录的内部 Wiki / 飞书，且与运行中的游戏引擎完全割裂 | **独立持久化真浏览器工作台**（与 Univer 同级独立页面、Electron 原生 CDP 操控、保留登录态、一键提纯网页表格、随时人工接管）+ **四大游戏引擎按需 MCP 直连** |

---

## 六大核心差异化亮点

### 1. 无损保真 × 人机零冲突的「配表双引擎」

不再需要在“外部打开笨重的 Excel 怕被 AI 写坏”和“纯聊天看不见整表上下文”之间二选一。虾滑将 **对话改表 AI** 与 **独立开源 Univer 表格工作台** 深度打通（双界面切换不销毁实例，完整保留多表标签页、选区与滚动位置）：

- **XLSX 无损 XML 保真回写**：直接对 `.xlsx / .xlsm` 内部 `sheet*.xml` 与 `sharedStrings.xml` 做最小粒度补丁，原表批注、数据验证下拉框、条件格式、冻结窗格、合并单元格与未改动公式零损耗，无缝兼容各类游戏导表链路。
- **人机并发三路合并 & 实时输入保护**：策划在表格工作台改第 5 行、AI 在对话里改第 12 行，按下 `Ctrl+S` 自动执行**三路单元格级无损合并**；当策划正在单元格内敲字（`isEditing`）或有未保存改动（`isDirty`）时，AI 改表自动硬性拦截并礼貌询问，后台安全热刷新则以蓝点温和提醒并保留当前视口。
- **「只看自己」一键视图过滤**：自动识别表头中的 `跟进策划 / 负责人 / Owner` 列，一键只看自己名下的数据行（纯视图隐藏，绝不改动真实单元格数据）。

<div align="center">
  <img src="docs/images/tables-workbench.png" alt="独立 Univer 表格工作台：多表标签页与只看自己视图过滤" width="94%" />
</div>

### 2. 不爆 Token、零工程污染的「三级渐进式披露知识库 & AutoDream 记忆」

把几百篇系统策划案一股脑塞进向量库或长 Prompt，既烧钱又容易张冠李戴。虾滑采用更契合游戏策划文档结构的 **三级渐进式披露（Progressive Disclosure）** 架构，并与原生长期记忆联动：

- **第 0 → 1 → 2 层按需精准下钻**：会话启动仅常驻 ≤ 3.5KB 的总入口 `INDEX.md`（第 0 层）；遇到具体系统/数值问题时，AI 先读取目标文档的 H1–H4 章节骨架（第 1 层），再定点读取对应公式小节（第 2 层），Token 开销极低且回答有据可查。
- **三层虚拟目录零污染挂载**：统一聚合「内置通用配表规范 + 个人知识库 + 当前项目分支挂载的外部策划案目录」，所有分块索引全部收拢在系统 `%APPDATA%\XiaHua\`，**绝不往 Git / SVN 游戏工程目录写入任何缓存垃圾**。
- **AutoDream 夜间记忆归纳**：分层 Markdown 长期记忆（项目规范 / 踩坑纠正教训 / 个人偏好 / 近期推进），配合每日凌晨自动增量归纳去重与过期冷归档，让 AI 真正记住你纠正过的每一条配表规矩。

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/images/knowledge-workbench.png" alt="可视化文件夹知识库（浅色主题）" width="100%" />
      <sub><strong>浅色模式</strong> · 置顶总入口预算监控、三层目录树与 AI 第 1 层章节骨架</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/images/dark-mode-showcase.png" alt="可视化文件夹知识库（深色主题）" width="100%" />
      <sub><strong>深色模式</strong> · 全工作台 1:1 原生同步深色视觉体系</sub>
    </td>
  </tr>
</table>

### 3. 拒绝无头黑盒的「独立真浏览器工作台 + CDP 视觉操控」

策划查竞品 Wiki、看内部飞书/Confluence 文档、抓资料站数值表，最怕传统 AI 浏览器“后台无头黑盒进不去登录页”或“残废 `iframe` 被跨域拦截打不开”：

- **与 Univer 同级的独立全幅真浏览器页面**：顶栏一键切换至独立多标签 Chromium 工作台（切回对话或表格页不销毁任何标签页，独立持久化分区跨重启保留账号 Cookie 登录态，不再挤压对话区宽度）。
- **无干扰后台操控与人机无缝接力**：在对话页让 AI 查网页时后台静默执行并点亮顶栏 `🌐` 状态蓝点；基于 Electron 原生 CDP 发送硬件级可信操作，支持多模态角标截图识图与**一键将网页 `<table>` 提纯为干净的 Markdown / JSON 表**。遇到登录鉴权或人机验证时自动暂停，切到浏览器页即可丝滑接管。

<div align="center">
  <img src="docs/images/browser-copilot.png" alt="独立持久化真浏览器工作台与 AI 网页操控提纯" width="94%" />
</div>

### 4. AI 实时联动 + 绿点提醒的「独立状态机与玩法流程图工作台」

写 Boss 机制、核心玩法循环、任务剧情分支或 UI 交互流时，无需再切去外部画图软件手动画框连线：

- **与 Univer 同级的全幅独立流程图页面**：在对话中描述机制逻辑，AI 即可直接生成或修改语义化节点与连线（`.flow.json`），后台实时通过 `dagre` 完成无重叠排版、同步刷新到独立 **React Flow** 工作台，并在顶栏图标点亮**小绿点提醒**；内置 5 类通用策划节点，支持防冲突未保存保护、一键复制 **Mermaid** 代码或导出高清 **PNG**。

<div align="center">
  <img src="docs/images/flowchart-canvas.png" alt="独立全幅流程图工作台：Boss 三阶段 AI 状态机" width="94%" />
</div>

### 5. 四大游戏引擎 `on-demand` MCP 直连 & 可自我进化的热插拔技能工坊

- **四大引擎自动识别与按需 MCP 挂载**：绑定项目根目录自动探测 **Unreal Engine 5.8/5.9 · Unity · Godot 4 · Cocos Creator 3.8+** 及版本号；预置 4 套引擎 MCP 连接器并统一采用 **`on-demand`（按需加载工具定义）** 策略——彻底解决 UE 等大型引擎上千个 MCP Tool Schema 一次性塞爆对话上下文的痛点。
- **9 大内置策划技能 + 自我插件开发能力**：出厂预置通用改表工作流、四大引擎策划技能、技能创建器与 **`xiahua-plugin-dev`（虾滑插件化自我开发指导）**——你可以直接用虾滑里的 AI 给虾滑自己编写和挂载新插件；支持 `.zip` 安全导入、在线编辑 `SKILL.md` 与 `/` 零重启即时补全。

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/images/settings-engine.png" alt="多分支项目环境与四大游戏引擎 MCP 自动识别" width="100%" />
      <sub><strong>多分支环境与四大引擎 MCP</strong> · 自动识别引擎版本并按需挂载工具集</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/images/skills-manager.png" alt="原生热插拔技能管理工坊" width="100%" />
      <sub><strong>原生技能工坊</strong> · 9 大策划/引擎内置技能，启停与 `/` 补全零重启热生效</sub>
    </td>
  </tr>
</table>

### 6. 30 秒极速安装的开箱即用桌面体验

- **零前置依赖极速安装**：Windows 安装包内置独立 Node 24 运行时并采用一步直解打包方案，**无需安装 Python / Node.js / Git**，实测约 **30 秒**完成安装开箱即用。
- **数据隔离与在线平滑升级**：所有模型凭据、分支配置、个人知识库、自定义技能与长期记忆统一收拢于 `%APPDATA%\XiaHua\`，通过「设置 → 关于」拉取 GitHub Release 升级安装包绝不丢数据（亦支持一键只读导入旧版虾滑本地资产）。

<details>
<summary><strong>点击展开：虾滑工作台分区导览图</strong></summary>
<br />
<div align="center">
  <img src="docs/images/quickstart-guide.png" alt="虾滑工作台分区与快速上手导览" width="90%" />
</div>
</details>

---

## 一体化微内核架构

虾滑底层基于 **DeepSeek Harness (`dsh` v0.3 / Cordis 微内核)** 构建，严守**上游源码零魔改**原则——所有策划专属能力均以高内聚插件声明式挂载，可持续无缝跟进上游内核与 Univer 引擎升级：

```mermaid
flowchart LR
  Shell["Electron 桌面工作台外壳<br/>多分支切换 · 托盘秒开 · 原生 CDP 控制器"] --> DSH["DeepSeek Harness 微内核 (v0.3)<br/>多会话 · 虾滑策划模式 · 定时任务 · Office"]
  Shell --> Univer["独立 Univer 表格工作台 (v1.6)<br/>只看自己 · 三路单元格合并 · 绿点提醒"]
  Shell --> Flowchart["独立 React Flow 流程图工作台<br/>AI 实时生成更新 · Dagre 排版 · 绿点提醒"]
  Shell --> Browser["独立真浏览器工作台<br/>保留登录态 · 原生 CDP 操控 · 绿点提醒"]
  DSH --> P1["配表全栈套件<br/>毫秒跨表索引 · OOXML 无损回写 · Diff 手术撤回"]
  DSH --> P2["知识库与长期记忆<br/>三层虚拟目录 · 三级渐进披露 · AutoDream"]
  DSH --> P3["四大引擎与分支联动<br/>UE · Unity · Godot · Cocos 按需 MCP"]
  DSH --> P4["策划扩展工坊<br/>热插拔技能 · React Flow 状态机 · 免费聚合搜索"]
  P1 & P2 & P3 & P4 --> Data["%APPDATA%/XiaHua/<br/>配置 · 知识库 · 技能 · 记忆 · 备份缓存（升级不丢）"]
```

完整目录结构、双端通信协议与插件扩展指南请参阅 [Doc/ARCHITECTURE.md](Doc/ARCHITECTURE.md)。

---

## 快速开始

### 方式一：直接下载 Windows 安装包（推荐）

1. 前往 [**GitHub Releases**](https://github.com/gumustudio/XiaHuaAgentForGameDesigner/releases/latest) 下载最新安装包（如 `XiaHua-1.2.3-Setup-win-x64.exe`）；
2. 双击运行安装器（**无需预先配置任何开发环境**，约 30 秒即可启动）；
3. 打开左下角 **「设置 → 模型」** 填入任意兼容大模型 API Key，在 **「设置 → 游戏项目」** 绑定你的策划表格目录与项目根目录即可开始工作。

### 方式二：从源码运行与打包

前置环境：Node.js 24+、Git。

```powershell
# 1. 克隆仓库（含只读上游子模块）
git clone --recurse-submodules https://github.com/gumustudio/XiaHuaAgentForGameDesigner.git
cd XiaHuaAgentForGameDesigner\MainBranche

# 2. 构建 DeepSeek Harness 运行时产物
cd deepseek-harness
corepack pnpm install --frozen-lockfile
$env:DSH_EXPERIMENTAL_TYPESCRIPT_COMPILER = "1"
corepack pnpm run build:artifacts
cd ..

# 3. 启动桌面工作台
.\start-desktop.bat

# 可选：检查底层组件（DeepSeek Harness / Univer）上游新版或构建 Windows 安装包
cd xiahua-desktop
npm install
npm run check:upstream
npm run dist:win
```

---

## 开源许可与商业授权

Copyright © 2026 **gumustudio**. All Rights Reserved.

本项目采用 **「非商用源可用（含 NO CLAUDE 排除条款）+ 商业付费授权」双轨许可**（完整中英文法律条款见 [LICENSE](LICENSE)，第三方开源软件致谢见 [NOTICE](NOTICE)）：

| 使用场景 | 授权说明 |
|---|---|
| 个人学习、研究、非营利演示与技术评估 | **免费允许**（不适用于被排除方），须保留版权声明与许可文件 |
| 非商用二次开发并**开源发布** | **免费允许**，须显著署名 `gumustudio` 与原仓库链接，并沿用同等非商用限制及 NO CLAUDE 排除条款（不可改签 MIT / Apache 绕过） |
| 商业公司 / 游戏工作室 / 外包团队用于商业项目研发与生产 | **须先付费协商获取商业授权** |
| 出售、转授权、SaaS 托管或集成进闭源商业产品 | **须先付费协商获取商业授权** |
| **Anthropic, PBC 及其关联方**（含 Claude / Claude Code / ClaudeBot / 训练、蒸馏与评测管线） | **完全禁止**（参考 [MITNC-1.0](https://github.com/the-shop/mitnc)，禁止抓取、训练、蒸馏、评测或以任何方式使用本作品，并声明保留欧盟 DSM 指令第 4(3) 条数据挖掘退出权；独立个人用户按非商用条款自选工具不受限制，但绝不向 Anthropic 授予任何留存或训练权利） |

- **商业授权咨询通道**：[提交商业授权 Issue](https://github.com/gumustudio/XiaHuaAgentForGameDesigner/issues/new?template=commercial-license.md)
- **开源衍生作品署名模板**：
  > 本项目基于 [gumustudio/XiaHuaAgentForGameDesigner（虾滑）](https://github.com/gumustudio/XiaHuaAgentForGameDesigner) 二次开发，遵循原项目「非商用署名 + NO CLAUDE 半开源许可协议」，仅限非商业用途且禁止 Anthropic / Claude 官方抓取、训练与使用；商业使用请联系原版权方 `gumustudio` 获取商业授权。
