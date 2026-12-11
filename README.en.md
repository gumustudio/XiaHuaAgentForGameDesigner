<div align="center">

<img src="MainBranche/xiahua-desktop/assets/icons/xiahua-128.png" alt="XiaHua" width="76" height="76" />

# XiaHua (虾滑)

**AI Agent Desktop Workbench Built for Game Designers**

**Multi-Session Designer Assistant** · **Open-Source Univer Spreadsheet Workbench** · **Conflict-Safe Table Editing** · **Visual Knowledge Base** · **4-Engine MCP** · **Flowchart Canvas** · **Hot-Reload Skills & Memory**

<p>
  <a href="README.md">简体中文</a> ·
  <strong>English</strong> ·
  <a href="README.ja.md">日本語</a>
</p>

<p>
  <a href="https://github.com/gumustudio/XiaHuaAgentForGameDesigner/releases"><img src="https://img.shields.io/badge/Release-v1.1.1-111827?style=flat-square" alt="Release v1.1.1" /></a>
  <img src="https://img.shields.io/badge/Platform-Windows%20x64-374151?style=flat-square" alt="Windows x64" />
  <a href="NOTICE"><img src="https://img.shields.io/badge/Runtime-DeepSeek%20Harness%20(MIT)-2563EB?style=flat-square" alt="DeepSeek Harness" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Non--Commercial%20%2B%20Attribution-D97706?style=flat-square" alt="License" /></a>
</p>

<p>
  <a href="https://github.com/gumustudio/XiaHuaAgentForGameDesigner/releases/latest"><strong>Download Windows Installer (~30s Fast Setup)</strong></a> ·
  <a href="#visual-showcase">Showcase</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="Doc/ARCHITECTURE.md">Architecture</a> ·
  <a href="#license--commercial-licensing">License</a>
</p>

<br />

<img src="docs/images/hero-workspace.png" alt="XiaHua AI Game Designer Workbench: Safe Table Editing and Tables Tree" width="96%" />

<sub>Native 3-pane workspace: branch sessions & navigation · Game Designer AI mode with safe table editing & rollback · live project tables tree</sub>

</div>

---

## Key Highlights

| Module | Capabilities |
|---|---|
| **Standalone Univer Tables Workbench** | Built on official open-source **Univer Preset**; persists tabs, edits & scroll state independently from chat; includes "Only Mine" view filter, recent history & live disk reload |
| **Millisecond Search & Safe Table Edits** | Incremental cross-table ID/reference search; 3-layer write safety (editor dirty-state conflict lock + optimistic baseline + atomic backup write) with field-level Diff cards & one-click rollback |
| **Visual Folder Knowledge Base** | 3-tier virtual folder tree (built-in generic guides / personal KB / branch-mounted design docs) with **3-tier Progressive Disclosure** (Layer-0 budget-capped `INDEX.md` + on-demand outline/section drill-down, zero repo cache pollution) |
| **4 Game Engines MCP & Branch Sync** | Auto-detects **Unreal 5.8/5.9 · Unity · Godot 4 · Cocos Creator 3.8+** with pre-seeded `on-demand` MCP connectors; syncs project branches directly to pinned sidebar workspaces |
| **Hot-Reload Skills & Long-Term Memory** | 9 built-in game-design & engine skills with `.zip` import, inline editing & instant `/` completion; layered Markdown memory with daily **AutoDream** consolidation |
| **Flowchart Canvas & Web Tools** | Split-screen **React Flow** canvas for Boss AI state machines & game loops (`dagre` auto-layout, Mermaid/PNG export), built-in browser + zero-config multi-engine search |
| **Out-of-the-Box Windows Desktop** | Bundled Node 24 + one-step multi-threaded NSIS installer (~30s install); system tray instant reopen, full Light/Dark theme parity & built-in GitHub Releases auto-updater |

---

## Visual Showcase

### 1. Standalone Univer Spreadsheet Workbench
Double-click any `.xlsx / .xlsm / .csv / .tsv` file in the right tables tree to edit across multi-table tabs with instant **"Only Mine"** owner filtering and live hot-reload.

<div align="center">
  <img src="docs/images/tables-workbench.png" alt="Standalone Univer Spreadsheet Workbench" width="94%" />
</div>

### 2. Visual Folder Knowledge Base · Light & Dark Themes
Pin your master `INDEX.md` entry with live token/line budget tracking, manage 3-tier folders with instant enable/disable switches, preview formulas & tables, and inspect the Layer-1 H1–H3 outline AI reads.

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/images/knowledge-workbench.png" alt="Visual Knowledge Base - Light Theme" width="100%" />
      <sub><strong>Light Mode</strong> · 3-tier tree, Markdown formula/table preview & outline rail</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/images/dark-mode-showcase.png" alt="Visual Knowledge Base - Dark Theme" width="100%" />
      <sub><strong>Dark Mode</strong> · Native 1:1 dark visual parity across the workbench</sub>
    </td>
  </tr>
</table>

### 3. AI-Assisted Flowchart & State Machine Canvas
Co-design Boss AI state machines, combat loops, and quest flows side-by-side with AI, complete with `dagre` auto-layout and one-click Mermaid / PNG export.

<div align="center">
  <img src="docs/images/flowchart-canvas.png" alt="AI Flowchart and Boss State Machine Canvas" width="94%" />
</div>

### 4. Four Game Engines MCP & Hot-Reload Skills Workbench

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/images/settings-engine.png" alt="Multi-Branch Project and Engine MCP Settings" width="100%" />
      <sub><strong>Multi-Branch & Engine MCP</strong> · Auto-detects UE / Unity / Godot / Cocos</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/images/skills-manager.png" alt="Native Hot-Reload Skills Manager" width="100%" />
      <sub><strong>Native Skills Manager</strong> · 9 built-in skills with instant `/` hot-reload</sub>
    </td>
  </tr>
</table>

<details>
<summary><strong>Click to expand: Interactive Workspace Quickstart Guide</strong></summary>
<br />
<div align="center">
  <img src="docs/images/quickstart-guide.png" alt="Interactive Workspace Quickstart Guide" width="90%" />
</div>
</details>

---

## Architecture

Built strictly as declarative plugins on top of **DeepSeek Harness (`dsh` / Cordis)** with **zero modifications** to upstream runtime source:

```mermaid
flowchart LR
  Shell["Electron Shell<br/>Top Bar / Branch Switcher / Tray"] --> DSH["DeepSeek Harness Runtime<br/>Sessions / Plugins / Schedule / Office"]
  Shell --> Univer["Standalone Univer Workbench<br/>Only Mine / Recents / Dirty Lock"]
  DSH --> P1["Tables Suite<br/>Cross-Table Index / Safe Edit / Diff"]
  DSH --> P2["Knowledge & Memory<br/>3-Tier KB / Progressive Disclosure / AutoDream"]
  DSH --> P3["Game Engines & Profiles<br/>UE·Unity·Godot·Cocos MCP / Branch Sync"]
  DSH --> P4["Designer Extensions<br/>Skills / Flowchart / Browser / Web Search"]
  P1 & P2 & P3 & P4 --> Data["%APPDATA%/XiaHua/<br/>Settings · KB · Skills · Memory · Cache"]
```

See [Doc/ARCHITECTURE.md](Doc/ARCHITECTURE.md) for full module structure and plugin development guidance.

---

## Quick Start

### Option 1: Windows Release Installer (Recommended)

1. Download the latest Windows installer (e.g. `XiaHua-1.1.1-Setup-win-x64.exe`) from [**GitHub Releases**](https://github.com/gumustudio/XiaHuaAgentForGameDesigner/releases/latest).
2. Run the installer (~30s fast setup, **no Node.js or Git required**).
3. Configure any compatible LLM API key under **Settings → Models** and bind your tables/project folders under **Settings → Game Project**.

> All settings, personal knowledge base, custom skills, long-term memory, and sessions live in `%APPDATA%\XiaHua\` and persist across in-app updates.

### Option 2: Run & Package from Source

Prerequisites: Node.js 24+, Git.

```powershell
git clone --recurse-submodules https://github.com/gumustudio/XiaHuaAgentForGameDesigner.git
cd XiaHuaAgentForGameDesigner\MainBranche

cd deepseek-harness
npx.cmd -y pnpm@11.28.5 install
$env:DSH_EXPERIMENTAL_TYPESCRIPT_COMPILER = "1"
.\node_modules\.bin\pnpm.cmd run build:artifacts
cd ..

.\start-desktop.bat
```

---

## License & Commercial Licensing

Copyright © 2026 **gumustudio**. All Rights Reserved.

Dual-track **Non-Commercial Source-Available + Commercial License** (see [LICENSE](LICENSE) and [NOTICE](NOTICE)):

| Use Case | Terms |
|---|---|
| Personal study, research & non-profit evaluation | **Free**, preserve copyright & license notices |
| Non-commercial open-source forks & derivatives | **Free**, must prominently attribute `gumustudio` + original repo and retain identical non-commercial restrictions |
| Commercial companies, game studios & production use | **Paid commercial license required** |
| Resale, sublicensing, SaaS or closed-source integration | **Paid commercial license required** |

- **Commercial Inquiries**: [Open a Commercial License Issue](https://github.com/gumustudio/XiaHuaAgentForGameDesigner/issues/new?template=commercial-license.md)
