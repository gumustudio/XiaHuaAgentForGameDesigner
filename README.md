<div align="center">

<img src="MainBranche/xiahua-desktop/assets/icons/xiahua-128.png" alt="XiaHua" width="76" height="76" />

# 虾滑 · XiaHua

**面向游戏策划的 AI Agent 桌面工作台**

集 **多会话策划助手** · **开源 Univer 表格工作台** · **安全防冲突改表** · **可视化文件夹知识库** · **四大引擎 MCP** · **流程图画布** · **热插拔技能与长期记忆** 于一体

<p>
  <strong>简体中文</strong> ·
  <a href="README.en.md">English</a> ·
  <a href="README.ja.md">日本語</a>
</p>

<p>
  <a href="https://github.com/gumustudio/XiaHuaAgentForGameDesigner/releases"><img src="https://img.shields.io/badge/Release-v1.1.1-111827?style=flat-square" alt="Release v1.1.1" /></a>
  <img src="https://img.shields.io/badge/Platform-Windows%20x64-374151?style=flat-square" alt="Windows x64" />
  <a href="NOTICE"><img src="https://img.shields.io/badge/Runtime-DeepSeek%20Harness%20(MIT)-2563EB?style=flat-square" alt="DeepSeek Harness" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Non--Commercial%20%2B%20Attribution-D97706?style=flat-square" alt="License" /></a>
</p>

<p>
  <a href="https://github.com/gumustudio/XiaHuaAgentForGameDesigner/releases/latest"><strong>下载 Windows 安装包（~30 秒极速安装）</strong></a> ·
  <a href="#界面与功能全景">界面全景</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="Doc/ARCHITECTURE.md">架构文档</a> ·
  <a href="#开源许可与商业授权">许可与商用授权</a>
</p>

<br />

<img src="docs/images/hero-workspace.png" alt="虾滑 AI 策划工作台：安全改表协同与右侧策划表格树" width="96%" />

<sub>三栏原生工作台：左侧分支会话与功能导航 · 中央「虾滑策划模式」安全查表/改表与字段级回退 · 右侧项目表格目录树</sub>

</div>

---

## 核心亮点

| 模块 | 核心能力 |
|---|---|
| **独立表格工作台** | 基于官方开源 **Univer Preset** 打造，与对话区独立挂载切换不丢状态；支持多表标签页、「只看自己」视图筛选、最近打开记录与外部改表自动热刷新 |
| **毫秒查表 & 安全改表** | 增量跨表索引秒查 ID / 外键引用；AI 改表经三重防冲突锁（编辑器未保存脏锁拦截 + 乐观基线 + 写前备份原子落盘），支持字段级 Diff 对比与一键撤回 |
| **可视化文件夹知识库** | 三层目录融合（内置通用规范 / 个人库 / 分支挂载策划案目录）+ **总入口渐进式披露**（第 0 层仅常驻精简 `INDEX.md`，问答按大纲精准下钻读取，省 Token 且不污染工程仓库） |
| **四大引擎 & 分支工作区** | 自动识别 **Unreal 5.8/5.9 · Unity · Godot 4 · Cocos Creator 3.8+** 并预置 `on-demand` MCP 连接器；多分支环境自动置顶左侧工作区，顶栏便捷切换 |
| **热插拔技能与长期记忆** | 内置 9 个策划与引擎专属技能，支持 `.zip` 安全导入、在线编辑与零重启 `/` 唤起；分层 Markdown 长期记忆配合每日 **AutoDream** 自动整理 |
| **策划协同画布与网络** | 右侧原生 **React Flow** 通用流程图画布（AI 一键生成状态机与自动排版、导出 Mermaid / PNG）、双端内置浏览器与零配置免费聚合搜索 |
| **开箱即用桌面体验** | Windows 安装包内置独立 Node 24 与极速一步直解安装器（实测 ~30 秒装完）；托盘秒开、浅/深色主题全链路同步，支持 GitHub Releases 在线检查与更新 |

---

## 界面与功能全景

### 1. 独立 Univer 表格工作台
双击右侧策划表格树即可打开 `.xlsx / .xlsm / .csv / .tsv` 多表标签页，与对话区互不干扰；支持按策划署名一键**「只看自己」**，并在 AI 修改同一张表时提供未保存脏锁保护与自动热刷新。

<div align="center">
  <img src="docs/images/tables-workbench.png" alt="独立 Univer 表格工作台" width="94%" />
</div>

### 2. 可视化文件夹知识库 · 浅色 / 深色双主题
左侧管理三层文件夹树与置顶总入口 `INDEX.md`（实时预算监控与一键同步目录），右侧支持 Markdown 预览/编辑、文内关联文档跳转与 **AI 第 1 层 H1–H3 章节大纲**，全界面原生适配浅色与深色主题。

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/images/knowledge-workbench.png" alt="可视化文件夹知识库（浅色主题）" width="100%" />
      <sub><strong>浅色模式</strong> · 三层目录树、公式与表格预览及章节大纲</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/images/dark-mode-showcase.png" alt="可视化文件夹知识库（深色主题）" width="100%" />
      <sub><strong>深色模式</strong> · 全工作台 1:1 同步原生深色视觉体系</sub>
    </td>
  </tr>
</table>

### 3. AI 协同通用流程图画布
与对话区左右分屏协同设计 Boss AI 状态机、玩法循环与任务分支；支持 AI 直接生成 `.flow.json` 并通过 `dagre` 一键无重叠排版，随时导出 **Mermaid** 代码或高清 **PNG**。

<div align="center">
  <img src="docs/images/flowchart-canvas.png" alt="Boss 三阶段 AI 状态机流程图画布" width="94%" />
</div>

### 4. 四大游戏引擎 MCP 与原生热插拔技能工坊

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/images/settings-engine.png" alt="多分支项目环境与游戏引擎 MCP 设置" width="100%" />
      <sub><strong>项目分支与四大引擎 MCP</strong> · 自动识别引擎版本并按需挂载工具集</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/images/skills-manager.png" alt="原生技能管理工坊" width="100%" />
      <sub><strong>原生技能工坊</strong> · 9 大策划/引擎内置技能，启停与 `/` 补全热生效</sub>
    </td>
  </tr>
</table>

<details>
<summary><strong>点击查看：交互式工作台分区与快速上手导览</strong></summary>
<br />
<div align="center">
  <img src="docs/images/quickstart-guide.png" alt="虾滑工作台分区与快速上手导览" width="90%" />
</div>
</details>

---

## 整体架构

基于 **DeepSeek Harness (`dsh` / Cordis 微内核)** 构建，严守**上游零魔改**原则，所有能力均以独立插件声明式挂载：

```mermaid
flowchart LR
  Shell["Electron 桌面壳<br/>顶栏 / 分支切换 / 托盘秒开"] --> DSH["DeepSeek Harness 微内核<br/>会话 / 插件 / 定时任务 / Office"]
  Shell --> Univer["独立 Univer 表格工作台<br/>只看自己 / 最近打开 / 脏锁协同"]
  DSH --> P1["表格全栈插件<br/>跨表索引 / 安全改表 / Diff 撤回"]
  DSH --> P2["知识库与长期记忆<br/>三层目录 / 渐进式披露 / AutoDream"]
  DSH --> P3["引擎与项目环境<br/>UE·Unity·Godot·Cocos MCP / 分支同步"]
  DSH --> P4["策划扩展生态<br/>技能工坊 / 流程图 / 浏览器 / 聚合搜索"]
  P1 & P2 & P3 & P4 --> Data["%APPDATA%/XiaHua/<br/>配置 · 知识库 · 技能 · 记忆 · 缓存（升级不丢）"]
```

更多目录结构与插件扩展规范请参阅 [Doc/ARCHITECTURE.md](Doc/ARCHITECTURE.md)。

---

## 快速开始

### 方式一：直接安装 Windows Release（推荐）

1. 前往 [**Releases 页面**](https://github.com/gumustudio/XiaHuaAgentForGameDesigner/releases/latest) 下载最新 Windows 安装包（如 `XiaHua-1.1.1-Setup-win-x64.exe`）；
2. 双击安装并启动（**无需预先安装 Node.js 或 Git**，实测 ~30 秒极速装完）；
3. 首次打开后，在左下角 **「设置 → 模型」** 填入任意兼容大模型 API Key，在 **「设置 → 游戏项目」** 绑定你的策划表格与项目目录即可开用。

> 所有配置、个人知识库、自定义技能、长期记忆与历史会话均保存在 `%APPDATA%\XiaHua\`，后续通过「设置 → 关于」在线更新覆盖安装不会丢失数据。

### 方式二：从源码运行与自行打包

前置环境：Node.js 24+、Git。

```powershell
# 1. 克隆仓库（含只读上游子模块）
git clone --recurse-submodules https://github.com/gumustudio/XiaHuaAgentForGameDesigner.git
cd XiaHuaAgentForGameDesigner\MainBranche

# 2. 构建 DeepSeek Harness 运行时产物
cd deepseek-harness
npx.cmd -y pnpm@11.28.5 install
$env:DSH_EXPERIMENTAL_TYPESCRIPT_COMPILER = "1"
.\node_modules\.bin\pnpm.cmd run build:artifacts
cd ..

# 3. 启动桌面端（或打包 Windows 安装包）
.\start-desktop.bat

# 如需自行构建 Release 安装包：
cd xiahua-desktop
npm install
npm run dist:win
```

---

## 开源许可与商业授权

Copyright © 2026 **gumustudio**. All Rights Reserved.

本项目采用 **「非商用源可用 + 商业付费授权」双轨许可**（完整中英文条款见 [LICENSE](LICENSE)，第三方开源致谢见 [NOTICE](NOTICE)）：

| 使用场景 | 授权说明 |
|---|---|
| 个人学习、研究、非营利演示与评估 | **免费允许**，保留版权与许可文件 |
| 非商用二次开发并**开源发布** | **免费允许**，须显著署名 `gumustudio` 与原仓库链接，并沿用同等非商用限制（不可改签 MIT/Apache 绕过） |
| 商业公司 / 游戏工作室 / 外包团队用于商业研发与生产 | **须先付费协商商业授权** |
| 出售、转授权、SaaS 托管或集成进闭源商业产品 | **须先付费协商商业授权** |

- **商业授权咨询通道**：[提交商业授权 Issue](https://github.com/gumustudio/XiaHuaAgentForGameDesigner/issues/new?template=commercial-license.md)
- **开源衍生署名示例**：
  > 本项目基于 [gumustudio/XiaHuaAgentForGameDesigner（虾滑）](https://github.com/gumustudio/XiaHuaAgentForGameDesigner) 二次开发，遵循原项目「非商用署名半开源许可协议」，仅限非商业用途，商用请联系原版权方 `gumustudio` 获取授权。
