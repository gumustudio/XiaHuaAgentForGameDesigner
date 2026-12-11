---
name: find-skills
description: "技能与插件发现助手（Find Skills & Plugins）。当用户询问“有没有现成技能做 X”“帮我找一个 XX 技能/插件”“如何给虾滑扩展 XX 能力”时激活。统筹检索已装能力、DeepSeek Harness 社区插件市场与开源 Agent Skills 生态（skills.sh / GitHub），完成安全质量筛选并指导一键安装或导入虾滑。"
when-to-use: "用户说：找个技能 / find skill / 有没有插件能做 XX / 想扩展虾滑能力 / 帮我搜一下现成的 skill"
version: "1.0.0"
author: "XiaHua V2"
tags: [技能发现, 插件市场, 生态检索, 能力扩展]
---

# 虾滑 V2 技能与插件发现助手（Find Skills）

当用户寻找现成能力来扩展虾滑时，按以下流程帮用户快速找到、筛准并安全装好，避免重复造轮子或装入冲突包。

---

## 一、先判形态：装 Skill 还是装 DSH Plugin？

| 需求特征 | 推荐形态 | 落地入口 |
|---|---|---|
| 专业方法论、策划写作模板、审查清单、轻量 Python/Node 脚本流程 | **Skill（SKILL.md 技能包）** | 虾滑左侧「技能」页导入 `.zip` 或放入 `%APPDATA%\XiaHua\skills\`（`$XIAHUA_DATA_DIR/skills/`，零重启热生效） |
| 新的交互式 UI 面板、连接器、图表/文档渲染器、底层工具或模型能力 | **DSH 插件（Plugin）** | 虾滑左侧「插件 → 发现」市场一键安装，或经用户审批后调用插件管理工具安装 |
| 高度贴合本团队内部流程/专属界面且外部无现成方案 | **自建** | 轻量流程转用 `skill-creator`；完整功能模块转用 `xiahua-plugin-dev` |

---

## 二、标准检索与推荐流程（5 步）

### 第 1 步：先查本地已有，避免重复安装
- 核对当前已启用的虾滑技能与内置技能（如 `office` 文档读写、`smart-charts` ECharts 图表、`game-table-workflow` 配表工作流、原生 `xiahua-flowchart` 流程图、原生 `xiahua-memory` 长期记忆）。
- 若现有能力已能直接完成，先告知用户怎么用，无需额外安装。

### 第 2 步：双通道检索外部生态
- **通道 A（DSH 插件市场）**：当需求偏 UI/工具/连接器时，优先检查已预置的 DSH 社区插件目录（`https://cdn.jsdelivr.net/npm/dsh-plugin-catalog/index.json` / 左侧「插件 → 发现」页）。
- **通道 B（开源 Agent Skills 生态）**：
  - 使用 `web_search` 检索 `skills.sh` 排行榜、GitHub `SKILL.md` 仓库（优先看 `anthropics/skills`、`vercel-labs/agent-skills`、`ComposioHQ` 等高星权威源）；
  - 若本机可用 Node/npx，也可用终端执行 `npx skills find <英文精准关键词>` 检索（如 `game design`、`excel`、`mermaid`、`writing`、`data analysis`）。

### 第 3 步：安全与兼容性把关（推荐前必查）
**严禁只看搜索标题就盲目推荐**，必须核查 4 项：
1. **可信度**：优先官方或高星/高安装量仓库（如 Star ≥ 100 或安装量 ≥ 1K）；来源不明的小众包必须明确提醒用户风险。
2. **与虾滑 V2 架构冲突检查**：
   - **禁止推荐安装 `dsh-univer-office`**（会与虾滑内置独立 Univer 表格工作台冲突）；
   - **禁止推荐安装 `@fooxe/dsh-memory`**（会与虾滑原生 `xiahua-memory` + AutoDream 双套记忆冲突）。
3. **虾滑技能安全校验规范**：Skill 包内不得含 `.exe/.dll/.zip` 等黑名单文件、不得含 `node_modules/.git`、不得含符号链接，需具备规范的 `SKILL.md` YAML frontmatter（`name` 为小写 `kebab-case`，含 `description`）。
4. **运行环境匹配**：确认是否依赖额外 CLI（如 `python`/`uv`/`git`）或环境变量，若有依赖提前向用户说明。

### 第 4 步：结构化呈现候选（最多推荐 1–3 个精选）
每个候选简洁列出：
- **名称与形态**（Skill / DSH Plugin）及核心用途（1 句话）；
- **来源与可信度**（仓库 / 安装量 / 维护方）；
- **安装方式与前置依赖**（如：在「插件 → 发现」一键安装；或下载后在「技能」页导入 `.zip` / 写入 `$XIAHUA_DATA_DIR/skills/<name>/SKILL.md`）；
- **来源链接**（便于用户查阅原文）。

### 第 5 步：经用户确认后协助落地
- **装 DSH 插件**：须经用户确认后再安装（避免未经许可改动 profile 依赖）。
- **装外部 Skill**：下载或整理其 `SKILL.md` 与辅助文档到 `$XIAHUA_DATA_DIR/skills/<kebab-case-name>/`（Windows 默认 `%APPDATA%\XiaHua\skills\`，清洗不兼容字段、确认无黑名单文件）；完成后提示用户在左侧「技能」页点刷新即可立刻在聊天框 `/` 补全中热生效，**无需重启虾滑**。
- **未找到合适现成项时**：坦诚告知，并直接提议用通用能力完成，或引导调用 `skill-creator` / `xiahua-plugin-dev` 为用户量身打造。
