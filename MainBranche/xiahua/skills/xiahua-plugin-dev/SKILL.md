---
name: xiahua-plugin-dev
description: "虾滑 V2 插件化自我开发指导。当用户希望用虾滑内的 AI 为虾滑开发新插件、新增 AI 工具、扩展左侧栏/右侧栏/设置页 UI、接入新数据或外部能力、或排查虾滑插件挂载问题时激活。完整覆盖 DeepSeek Harness（Cordis 微内核）+ 虾滑 V2 双端插件规范、零上游魔改红线与验收清单。"
when-to-use: "用户说：给虾滑加个功能 / 开发一个虾滑插件 / 给 AI 新增一个工具 / 在侧栏加个新面板 / 怎么扩展虾滑 / 帮我写个 DSH 插件"
version: "1.0.0"
author: "XiaHua V2"
tags: [插件开发, DeepSeek-Harness, Cordis, 架构指导]
---

# 虾滑 V2 插件化自我开发指导（DeepSeek Harness / Cordis）

当用户希望借助虾滑自身的 AI 为虾滑扩展新功能、新工具或新界面时，严格按本指南进行设计与实现。

> 脚手架代码模板见同目录 `reference/templates.md`，动手写代码前请先读取参考。

---

## 一、必须遵守的 6 条架构红线

1. **上游零魔改（只读禁区）**
   - **严禁修改 `MainBranche/deepseek-harness/` 下的任何源码或构建产物**。
   - 所有自定义后端服务、AI 工具、提示词注入与 Web UI 扩展，一律作为独立插件放在 `MainBranche/xiahua/plugins/<plugin-name>/`，通过 `MainBranche/xiahua/cordis.patch.yml` 挂载。
2. **先选对扩展形态（由轻到重，不杀鸡用牛刀）**
   - **纯工作流 / 方法论 / 规范指导** → 做成 **Skill**（走 `skill-creator`，写入 `$XIAHUA_DATA_DIR/skills/`，Windows 默认 `%APPDATA%\XiaHua\skills\`，零代码热生效）。
   - **通用社区能力**（图表、连接器等）→ 先看「插件 → 发现」市场（走 `find-skills`）或 `tool-plugin-manager`。
   - **需要新 AI 工具、后端 HTTP/SSE、持久状态、或原生 UI 插槽** → 开发 **虾滑原生插件**（本指南）。
   - **仅当需要独立全屏重型桌面能力**才触碰 `MainBranche/xiahua-desktop/`（桌面壳保持极薄，优先用 DSH 原生侧栏/面板插槽）。
3. **热插拔与“拔线测试”**
   - 插件之间禁止直接相对路径 import 对方内部文件；跨插件协作统一通过 Cordis 服务容器 `ctx.provide('serviceName', api)` + `ctx.inject(['serviceName'], ...)` 或 `ctx.get('serviceName')` 优雅降级。
   - 在 `cordis.patch.yml` 中注释掉你的插件后，主程序仍必须能正常启动与对话。
4. **Node 24 原生 TypeScript 剥离兼容**
   - 宿主插件 `.ts` 文件由 Node 24 原生运行（不经额外 tsc 编译），必须遵守：
     - 相对导入**必须带 `.ts` 扩展名**（如 `import { foo } from './store.ts'`）；
     - 纯类型导入**必须使用 `import type { ... }`**；
     - **禁止使用** `enum`、`namespace`、构造函数参数属性（`constructor(private x: number)`）。
5. **运行态数据隔离与显性报错**
   - 所有本地状态、缓存、配置与备份必须写入 `$DSH_HOME/`（`process.env.DSH_HOME`），绝不往 Git 仓库源码目录写运行态文件，严禁把任何 API Key/密钥硬编码进代码。
   - **严禁空 `try / catch` 静默吞错**；错误日志统一带 `[plugin-name]` 前缀并向用户/AI 返回结构化错误信息。
   - 涉及修改用户项目策划表格文件时，必须复用 `ctx.get('xiahuaTables')` 安全网关（脏锁 + 乐观基线 + 写前备份原子落盘），禁止直接覆盖原表。
6. **单文件克制与可逆清理**
   - 单文件尽量控制在 **400–500 行** 以内，按职责拆分为 `store.ts` / `tools.ts` / `index.ts` / `client.js`。
   - 所有注册（事件、定时器、路由、插槽）都必须通过 `ctx.effect(() => disposer)` 管理，确保重载与退出时干净释放。

---

## 二、虾滑 V2 现有目录与可参考范例

动手前，先按目标形态阅读 1 个仓库内最相近的现有插件（全部位于 `MainBranche/xiahua/plugins/`），直接对齐其代码风格：

| 你想做的能力 | 最推荐参考的现有插件 | 核心机制 |
|---|---|---|
| 极简后端工具 | `xiahua-bootstrap` | 最小 `index.ts` + `ctx.tools.register` |
| 预设上下文注入 | `xiahua-designer-context` | `ctx.systemPrompt.context({ order, text })` |
| 左侧栏独立管理页 | `xiahua-skill-manager` | `sidebar.panellist` + 主视图插槽 + `/xiahua/*` 受鉴权 HTTP |
| 右侧分屏交互面板 | `xiahua-flowchart` | `ui-sidebar-right` 标签页 + SSE 实时刷新 + AI 双向工具 |
| 设置弹窗新增页签 | `xiahua-settings` | `settings` 页签插槽 + `ctx.provide('xiahuaSettings', ...)` |
| 对话内工具专属卡片 | `xiahua-tables` | `tool.call.toolview` 插槽渲染 Diff 卡片 + 一键操作 |
| 定时自动化与长期记忆 | `xiahua-memory` | `ctx.inject(['schedule', 'sessionController'])` + `meta.stylesheets` |
| 扩展 DSH 内置 Provider | `xiahua-web-search` | `ctx.web.registerSearchProvider()` 接入原生工具 |

---

## 三、双端插件标准开发流程（6 步闭环）

### 第 1 步：明确边界与设计方案
- 向用户确认 3 件事：**核心场景、交互入口（纯 AI 工具 / 左栏页 / 右栏面板 / 设置页签 / 工具卡片）、数据落盘位置**。
- 决定插件名（全小写 `kebab-case`，建议以 `xiahua-` 开头，如 `xiahua-balance-sim`）。

### 第 2 步：创建插件目录与 `package.json`
目录固定建在 `MainBranche/xiahua/plugins/<plugin-name>/`：
- **纯后端/工具插件**：只需 `index.ts`（及可选 `tools.ts`）。
- **含前端 UI 的双端插件**：必须包含 `package.json`（声明 `"type": "module"`、`"exports": { ".": "./index.ts", "./client": "./client.js" }` 与 `"dsh": { "client": { "platform": "web", "inject": [...] } }`），DSH 的 `ClientModuleRegistry` 会自动发现并加载 `./client`。

### 第 3 步：编写宿主后端（`index.ts`）与预设工具（`tools.ts`）
- **宿主服务（挂载于 `cordis.patch.yml` 顶层 `insert`）**：
  - 用 `ctx.provide('xiahuaYourService', api)` 暴露业务能力；
  - 需要 HTTP / SSE 接口时，通过 `ctx.inject(['webServer'], ...)` 调用 `webCtx.webServer.register({ kind: 'prefix', path: '/xiahua/<name>', auth: 'required', handler })`（**必须设置 `auth: 'required'`**，前端直接 `fetch('/xiahua/<name>/...')` 即可自动携带同源会话鉴权）。
- **AI 工具与上下文（挂载于 `cordis.patch.yml` 的 `preset-xiahua-designer.config.plugins` 内）**：
  - 这样工具只在「虾滑策划模式」激活，不污染原生 `standard`/`ptc`/`minimal`/`cordis` 模式；
  - `ctx.tools.register` 必须提供规范的 JSON Schema `parameters`、`output: { schema, render }` 与清晰的 `description`（写清适用时机、参数要求与错误返回格式）；
  - `ctx.systemPrompt.context` 的 `order` 建议放在 `106–109` 之间（位于 `xiahua:project-context(105)` 与 `SANDBOX_POLICY(110)` 之间），并保持输出精炼。

### 第 4 步：编写 Web 客户端（`client.js`，如需 UI）
- 使用 DSH 客户端模块包装器 `window.__ModuleLoader__.load({ id, factory, meta })`（免构建直跑，无需打包工具）；
- 通过 `const React = require('react')` + `React.createElement` 编写组件；
- **样式与主题铁律**：
  - 所有样式写在 `meta: () => ({ stylesheets: { '<name>.css': { text: () => '...' } } })` 中，自动随插件生命周期清理；
  - **颜色必须全部使用 DSH 语义变量**（如 `--dsw-alias-bg-base`、`--dsw-alias-bg-layer-1`、`--dsw-alias-label-primary`、`--dsw-alias-label-secondary`、`--dsw-alias-border-l1`、`--dsw-alias-brand-primary`），严禁写死 `#fff`/`#000` 破坏深浅色切换；
  - 边框与圆角对齐 DSH 规范（中性分割线/描边 `0.5px` 或 `1px`，优先复用 DSH 现有圆角尺度）。

### 第 5 步：挂载到 `MainBranche/xiahua/cordis.patch.yml`
- 宿主插件（含 `client.js` 与 `ctx.provide` 服务）加到顶层 `- insert:` 列表中，路径使用便携占位符 `'__XIAHUA_PLUGINS__/<plugin-name>/index.ts'`（启动时自动展开为当前安装/工作区绝对路径）；
- 预设工具/上下文插件加到 `preset-xiahua-designer` → `config.plugins` 末尾。

### 第 6 步：自检、实机验收与本地提交
在汇报完成前，必须依次完成以下验证：
1. **Node 24 模块加载自检**：用 `node --input-type=module -e "import('./MainBranche/xiahua/plugins/<name>/index.ts').then(m => console.log(m.name))"` 确认无 TypeScript 剥离语法报错；
2. **上游纯净校验**：检查 `MainBranche/deepseek-harness` 的 `git status -s -u` 必须为空；
3. **功能与界面实机验收**：重启虾滑引擎后确认无启动报错、浅/深色主题正常、AI 可正确发现并调用新工具、异常输入有清晰报错提示；
4. **安全与提交**：确认没有把 `.env` / `.dsh-home/` / 密钥带入暂存区，做一次粒度清晰的本地 Conventional Commit（如 `feat(plugin): ...`），便于随时安全回退。

---

## 四、基层核心组件（DeepSeek Harness + Univer）定期版本巡检与升级规范

虾滑建立在两大开源基层组件之上：**DeepSeek Harness**（`MainBranche/deepseek-harness` Git 子模块）与 **Univer 表格套件**（`@univerjs/presets`、`@univerjs/preset-sheets-core`、`@univerjs/preset-sheets-filter`）。定期巡检并跟进上游稳定发布可及时获得底层缺陷修复与性能优化：

1. **一键只读巡检上游新版本**
   - 执行 `node MainBranche/xiahua/scripts/check-upstream-updates.mjs`（或在 `MainBranche/xiahua-desktop` 下执行 `npm run check:upstream`，支持 `--json` 输出）。
   - 脚本会自动比对 GitHub 官方最新 `dsh-v*` Release Tag 以及 npm 官方 `latest` 稳定版（过滤未稳定 `alpha/nightly` 以保障表格数据安全）。
2. **DeepSeek Harness 升级四步闭环**
   - 在 `MainBranche/deepseek-harness` 中 `git fetch origin --tags && git checkout <最新 dsh-v* Tag>`（保持子模块工作树 100% 干净零魔改）；
   - 执行 `corepack pnpm install --frozen-lockfile && corepack pnpm run build:artifacts` 编译全部宿主与前端产物；
   - 核对 `packages/bundle/web-app` 下内置插件或实验包是否有转正/改名，同步更新 `MainBranche/xiahua/scripts/bootstrap-profile.cjs`（已内置 `compatibility.json` 社区插件豁免自动续期逻辑）；
   - 启动桌面端实机回归验证会话流、工具护栏、预置社区插件与设置页正常后，在主仓库提交子模块指针更新。
3. **Univer 表格套件升级三步闭环**
   - 在 `MainBranche/xiahua-desktop` 中将 `@univerjs/presets`、`@univerjs/preset-sheets-core`、`@univerjs/preset-sheets-filter` 保持严格同版本号升级至最新 `latest` 稳定版；
   - 执行 `node scripts/build-tables-editor.mjs` 重新打包 `tables-editor.bundle.js/.css`；
   - 实机回归验证 `.xlsx/.xlsm/.csv` 打开、无损 XML 保存、三方并发合并、「只看自己」筛选与浅/深色主题联动正常。
