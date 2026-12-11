<div align="center">

<img src="MainBranche/xiahua-desktop/assets/icons/xiahua-128.png" alt="XiaHua" width="76" height="76" />

# XiaHua（虾滑）

**An AI Agent Desktop Workbench Built for Game Designers**

Multi-session AI Assistant · Open-Source **Univer** Spreadsheet Workbench · Millisecond Cross-Table Search & Conflict-Safe Editing · 4 Game Engine MCP Presets · Visual Flowcharts · Hot-Reloadable Skills & Long-Term Memory

<p>
  <a href="README.md">简体中文</a> ·
  <strong>English</strong> ·
  <a href="README.ja.md">日本語</a>
</p>

<p>
  <a href="https://github.com/gumustudio/XiaHuaAgentForGameDesigner/releases"><img src="https://img.shields.io/badge/Release-v1.1.0-111827?style=flat-square" alt="Release v1.1.0" /></a>
  <img src="https://img.shields.io/badge/Platform-Windows%20x64-374151?style=flat-square" alt="Windows x64" />
  <a href="NOTICE"><img src="https://img.shields.io/badge/Runtime-DeepSeek%20Harness%20(MIT)-2563EB?style=flat-square" alt="DeepSeek Harness" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Non--Commercial%20%2B%20Attribution-D97706?style=flat-square" alt="License" /></a>
</p>

<p>
  <a href="https://github.com/gumustudio/XiaHuaAgentForGameDesigner/releases/latest"><strong>Download Windows Installer</strong></a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="Doc/ARCHITECTURE.md">Architecture</a> ·
  <a href="#license--commercial-use">License & Commercial Use</a>
</p>

<br />

<img src="docs/images/quickstart-guide.png" alt="XiaHua Workspace Overview & Quickstart Guide" width="92%" />

</div>

---

## Key Capabilities

| Area | Highlights |
|---|---|
| **Standalone Sheet Workbench** | Powered by pure open-source **Univer Preset**, completely decoupled from chat so switching preserves edits & scroll position. Includes one-click **"Only Mine"** owner filtering, recent files, and live disk-change reload. |
| **Millisecond Search & Safe Edits** | Incremental cross-table indexing finds IDs and foreign-key references in milliseconds. AI edits pass through a **3-gate conflict guard** (live editor dirty-lock check, optimistic `mtimeMs` baseline, pre-write snapshot backup + atomic rename) and render inline **field-level diff cards** with one-click undo. |
| **4 Game Engines & Branch Sync** | Auto-detects **Unreal Engine 5.8/5.9, Unity, Godot 4, and Cocos Creator 3.8+** with pre-configured `on-demand` MCP connectors. Multi-branch profiles automatically pin managed workspaces in the sidebar and offer a borderless top-bar branch dropdown. |
| **Hot-Reload Skills & AutoDream** | Ships with 9 built-in designer & engine skills. Supports safe `.zip` import, inline editing, and zero-restart `/` completion. Layered Markdown memory pairs with a built-in daily **AutoDream** consolidation schedule. |
| **Flowcharts, Browser & Search** | Native right-sidebar **React Flow** canvas (AI-generated layouts + Mermaid/PNG export), dual-side browser (in-app viewer + local Chrome/Edge Playwright MCP), and zero-config free multi-engine meta-search. |
| **Out-of-the-Box Windows App** | Bundles standalone Node 24 and a flattened runtime—zero Node.js or Git prerequisites. ~6s cold start, instant reopen from system tray, and built-in GitHub Releases auto-updater. |

---

## Visual Tour

### 1. Standalone Spreadsheet Workbench & Conflict-Safe Editing
Double-click any table in the right-hand project tree to open `.xlsx / .xlsm / .csv / .tsv` inside the standalone Univer workbench. If you have unsaved edits when the AI tries to modify the same table, XiaHua hard-blocks the write and prompts you before touching disk.

<div align="center">
  <img src="docs/images/tables-workbench.png" alt="Standalone Univer Spreadsheet Workbench" width="90%" />
</div>

### 2. Multi-Branch Project Environments & Game Engine MCP
Bind your project folders to auto-detect the game engine, toggle pre-seeded `on-demand` MCP connectors (preventing token bloat), and switch project branches effortlessly from the top bar.

<div align="center">
  <img src="docs/images/settings-engine.png" alt="Game Project & Engine MCP Settings" width="90%" />
</div>

### 3. Native Skill Workshop (Zero-Restart Hot Reload)
Manage built-in and custom `SKILL.md` workflows with instant enable/disable switches, manual-only `/` toggles, safe `.zip` validation/import, and live editing.

<div align="center">
  <img src="docs/images/skills-manager.png" alt="Native Skill Manager" width="90%" />
</div>

---

## Architecture

Built cleanly on **DeepSeek Harness (`dsh` / Cordis microkernel)** with **zero upstream modifications**—all XiaHua capabilities mount declaratively as independent plugins:

```mermaid
flowchart LR
  Shell["Electron Shell<br/>Top Bar / Branch Switcher / Tray"] --> DSH["DeepSeek Harness Runtime<br/>Sessions / Plugins / Schedules / Office"]
  Shell --> Univer["Standalone Univer Workbench<br/>Only-Mine / Recent / Dirty Lock"]
  DSH --> P1["Tables Suite<br/>Cross-Table Index / Safe Edit / Diff Undo"]
  DSH --> P2["Engines & Branches<br/>UE·Unity·Godot·Cocos MCP / Workspace Sync"]
  DSH --> P3["Designer Extensions<br/>Skill Manager / Flowchart / Browser / Web Search"]
  DSH --> P4["Memory & Updates<br/>Markdown Memory / AutoDream / Releases"]
  P1 & P2 & P3 & P4 --> Data["%APPDATA%/XiaHua/<br/>Settings · Skills · Memory · Cache"]
```

See [Doc/ARCHITECTURE.md](Doc/ARCHITECTURE.md) for the full module layout and plugin authoring conventions.

---

## Quick Start

### Option 1: Install Windows Release (Recommended)

1. Download the latest Windows installer (e.g. `XiaHua-1.1.0-Setup-win-x64.exe`) from [**GitHub Releases**](https://github.com/gumustudio/XiaHuaAgentForGameDesigner/releases/latest).
2. Run the installer and launch **XiaHua** (**no Node.js or Git installation required**).
3. Open **Settings → Models** to add your preferred LLM API key, then bind your design tables folder under **Settings → Game Project**.

> All user settings, custom skills, memories, and sessions live in `%APPDATA%\XiaHua\`, safely preserved across installer upgrades.

### Option 2: Run & Package from Source

Prerequisites: Node.js 24+, Git.

```powershell
# 1. Clone repository with upstream submodule
git clone --recurse-submodules https://github.com/gumustudio/XiaHuaAgentForGameDesigner.git
cd XiaHuaAgentForGameDesigner\MainBranche

# 2. Build DeepSeek Harness runtime artifacts
cd deepseek-harness
npx.cmd -y pnpm@11.28.5 install
$env:DSH_EXPERIMENTAL_TYPESCRIPT_COMPILER = "1"
.\node_modules\.bin\pnpm.cmd run build:artifacts
cd ..

# 3. Launch desktop app
.\start-desktop.bat

# Build standalone Windows NSIS installer:
cd xiahua-desktop
npm install
npm run dist:win
```

---

## License & Commercial Use

Copyright © 2026 **gumustudio**. All Rights Reserved.

XiaHua is dual-licensed under a **Non-Commercial Attribution Source-Available License** and a **Paid Commercial License** (see [LICENSE](LICENSE) for full legal terms and [NOTICE](NOTICE) for third-party open-source attributions):

| Scenario | Terms |
|---|---|
| Personal learning, research, evaluation, non-profit demos | **Free**, keep copyright and license files intact |
| Non-commercial derivative **open-source** projects | **Free**, must prominently attribute `gumustudio` + repo link and keep the same non-commercial terms (no relicensing to MIT/Apache) |
| Internal or external production use by commercial companies, game studios, or outsourcing teams | **Paid Commercial License required** |
| Selling, sublicensing, SaaS hosting, or bundling into closed-source commercial products | **Paid Commercial License required** |

- **Commercial Licensing Inquiries**: [Open a Commercial License Issue](https://github.com/gumustudio/XiaHuaAgentForGameDesigner/issues/new?template=commercial-license.md)
- **Required Attribution Notice (for non-commercial open-source derivatives)**:
  > Based on [gumustudio/XiaHuaAgentForGameDesigner (XiaHua)](https://github.com/gumustudio/XiaHuaAgentForGameDesigner), governed by its Non-Commercial & Attribution Source-Available License. Commercial use requires prior authorization from `gumustudio`.
