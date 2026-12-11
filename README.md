<div align="center">

<img src="MainBranche/xiahua-desktop/assets/icons/xiahua-128.png" alt="XiaHua" width="76" height="76" />

# 虾滑 · XiaHua

**面向游戏策划的 AI Agent 桌面工作台**

集 **多会话策划助手** · **开源 Univer 表格工作台** · **毫秒跨表检索与防冲突改表** · **四大引擎 MCP** · **流程图画布** · **热插拔技能与长期记忆** 于一体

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
  <a href="https://github.com/gumustudio/XiaHuaAgentForGameDesigner/releases/latest"><strong>下载 Windows 安装包（开箱即用）</strong></a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="Doc/ARCHITECTURE.md">架构文档</a> ·
  <a href="#开源许可与商业授权">许可与商用授权</a>
</p>

<br />

<img src="docs/images/quickstart-guide.png" alt="虾滑工作台分区与快速上手" width="92%" />

</div>

---

## 核心亮点

| 模块 | 核心能力 |
|---|---|
| **独立表格工作台** | 基于官方开源 **Univer Preset** 打造，与对话区独立挂载切换不丢状态；支持「只看自己」视图筛选、最近打开记录与外部改表自动热刷新 |
| **毫秒查表 & 安全改表** | 增量跨表索引秒查 ID / 外键引用；AI 改表经三重防冲突锁（编辑器未保存脏锁拦截 + 乐观基线 + 写前备份原子落盘），对话内直接渲染字段级 Diff 卡并支持一键撤回 |
| **四大引擎 & 分支工作区** | 自动识别 **Unreal 5.8/5.9 · Unity · Godot 4 · Cocos Creator 3.8+** 并预置 `on-demand` MCP 连接器；多分支环境自动置顶左侧工作区，顶栏支持无边框下拉切换 |
| **热插拔技能与长期记忆** | 内置 9 个策划与引擎专属技能，支持 `.zip` 安全导入、在线编辑与零重启 `/` 唤起；分层 Markdown 长期记忆配合每日 **AutoDream** 自动整理 |
| **策划协同画布与网络** | 右侧原生 **React Flow** 通用流程图画布（AI 一键生成与自动排版、导出 Mermaid / PNG）、双端内置浏览器（含本机 Chrome/Edge Playwright MCP）与零配置免费聚合搜索 |
| **开箱即用桌面体验** | Windows 安装包内置独立 Node 24 与精简运行时，零环境依赖；冷启动 ~6 秒、关闭收起托盘秒开、支持 GitHub Releases 自动检查与下载更新 |

---

## 界面一览

### 1. 独立表格工作台与防冲突改表
双击右侧策划表格树即可在独立 Univer 工作台打开 `.xlsx / .xlsm / .csv / .tsv`；支持按策划署名一键「只看自己」，AI 改表若检测到手头有未保存改动会自动拦截提醒，绝不静默覆盖。

<div align="center">
  <img src="docs/images/tables-workbench.png" alt="独立 Univer 表格工作台" width="90%" />
</div>

### 2. 多分支项目环境与四大游戏引擎 MCP
配置项目目录后自动识别引擎版本与配置状态，预置按需加载（`on-demand`）MCP 模板避免 Token 膨胀，并在左侧边栏自动同步受管分支工作区。

<div align="center">
  <img src="docs/images/settings-engine.png" alt="游戏项目与引擎 MCP 设置" width="90%" />
</div>

### 3. 原生技能工坊（零重启热生效）
统一管理内置技能与用户自定义技能，支持一键启停、「仅 `/` 手动」开关、`.zip` 校验导入与在线编辑，改动即时同步到聊天框 `/` 补全。

<div align="center">
  <img src="docs/images/skills-manager.png" alt="原生技能管理" width="90%" />
</div>

---

## 整体架构

基于 **DeepSeek Harness (`dsh` / Cordis 微内核)** 构建，严守**上游零魔改**原则，所有能力均以独立插件声明式挂载：

```mermaid
flowchart LR
  Shell["Electron 桌面壳<br/>顶栏 / 分支切换 / 托盘秒开"] --> DSH["DeepSeek Harness 微内核<br/>会话 / 插件 / 定时任务 / Office"]
  Shell --> Univer["独立 Univer 表格工作台<br/>只看自己 / 最近打开 / 脏锁协同"]
  DSH --> P1["表格全栈插件<br/>跨表索引 / 安全改表 / Diff 撤回"]
  DSH --> P2["引擎与项目环境<br/>UE·Unity·Godot·Cocos MCP / 分支同步"]
  DSH --> P3["策划扩展生态<br/>技能工坊 / 流程图 / 浏览器 / 聚合搜索"]
  DSH --> P4["记忆与更新<br/>Markdown 记忆 / AutoDream / Releases"]
  P1 & P2 & P3 & P4 --> Data["%APPDATA%/XiaHua/<br/>配置 · 技能 · 记忆 · 缓存（升级不丢）"]
```

更多目录结构与插件扩展规范请参阅 [Doc/ARCHITECTURE.md](Doc/ARCHITECTURE.md)。

---

## 快速开始

### 方式一：直接安装 Windows Release（推荐）

1. 前往 [**Releases 页面**](https://github.com/gumustudio/XiaHuaAgentForGameDesigner/releases/latest) 下载最新 Windows 安装包（如 `XiaHua-1.1.1-Setup-win-x64.exe`）；
2. 双击安装并启动（**无需预先安装 Node.js 或 Git**，内置全部运行时）；
3. 首次打开后，在左下角 **「设置 → 模型」** 填入任意兼容大模型 API Key，在 **「设置 → 游戏项目」** 绑定你的策划表格目录即可开用。

> 所有配置、自定义技能、长期记忆与历史会话均保存在 `%APPDATA%\XiaHua\`，后续通过「设置 → 关于」在线更新覆盖安装不会丢失数据。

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
