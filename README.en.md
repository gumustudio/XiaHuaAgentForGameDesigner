<div align="center">

<img src="MainBranche/xiahua-desktop/assets/icons/xiahua-128.png" alt="XiaHua" width="76" height="76" />

# XiaHua (虾滑)

**Native AI Agent Desktop Workbench Purpose-Built for Game Designers**

Say goodbye to generic AI Agents that **corrupt Excel metadata with raw scripts, blow up tokens reading whole sheets, or silently overwrite unsaved work**  
Unify fragmented game-design workflows across **Spreadsheets · System Design Docs · State-Machine Flowcharts · Web Wikis · Live Game Engines**

<p>
  <a href="README.md">简体中文</a> ·
  <strong>English</strong> ·
  <a href="README.ja.md">日本語</a>
</p>

<p>
  <a href="https://github.com/gumustudio/XiaHuaAgentForGameDesigner/releases"><img src="https://img.shields.io/badge/Release-v1.2.2-111827?style=flat-square" alt="Release v1.2.2" /></a>
  <img src="https://img.shields.io/badge/Platform-Windows%20x64-374151?style=flat-square" alt="Windows x64" />
  <a href="NOTICE"><img src="https://img.shields.io/badge/Runtime-DeepSeek%20Harness%20v0.3-2563EB?style=flat-square" alt="DeepSeek Harness v0.3" /></a>
  <img src="https://img.shields.io/badge/Tables-Univer%20v1.6%20%2B%20Lossless%20OOXML-059669?style=flat-square" alt="Univer v1.6 + Lossless OOXML" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Non--Commercial%20%2B%20Attribution-D97706?style=flat-square" alt="License" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/NO%20CLAUDE-MITNC--1.0%20Excluded-DC2626?style=flat-square" alt="NO CLAUDE / MITNC-1.0" /></a>
</p>

<p>
  <a href="https://github.com/gumustudio/XiaHuaAgentForGameDesigner/releases/latest"><strong>Download Windows Installer (~30s Fast Setup)</strong></a> ·
  <a href="#why-neither-plain-excel-nor-generic-ai-agents">Why XiaHua</a> ·
  <a href="#six-core-differentiators">Core Highlights</a> ·
  <a href="#unified-microkernel-architecture">Architecture</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="#license--commercial-licensing">License</a>
</p>

<br />

<img src="docs/images/hero-workspace.png" alt="XiaHua Game Designer Workbench: Cross-Table Lookup, Lossless Table Edit, and Field-Level Visual Diff" width="96%" />

<sub>Natural-language cross-table foreign-key lookup & lossless OOXML edit · inline visual field-level Diff card with surgical one-click rollback · live project tables tree</sub>

</div>

---

## Why Neither "Plain Excel" Nor "Generic AI Agents"?

In real game production, designers are stuck between two mismatched paradigms:

- **Traditional "Excel + Fragmented Apps" hits an efficiency ceiling**: Design specs live in Feishu/Notion/Word, state machines in Draw.io, numerical balance across dozens of 10,000-row Excel workbooks connected by manual `VLOOKUP`s, and verification inside the game engine—**cross-table edits easily miss foreign keys, shared mega-sheets bury your own rows, multi-branch folders cause wrong-branch edits, and post-save diffs are hard to audit**.
- **Generic Chat & Coding AI Agents (ChatGPT / Cursor / Claude Code) break game spreadsheets**: Built for source code and plain text, generic agents typically write ad-hoc Python scripts to overwrite `.xlsx` files—**instantly wiping cell comments, dropdown data validations, formulas, frozen panes, and custom export XML**, hallucinating IDs across multi-table foreign-key graphs (or blowing up context windows dumping whole sheets), and silently overwriting files on disk while a designer has unsaved edits open.

**XiaHua** re-architects perception, concurrency locks, and UI around real game-design production pipelines:

| High-Frequency Designer Pain Point | Plain Excel + Manual Multi-App Flow | Generic Chat / Coding AI Agents | XiaHua (Native Game Designer Workbench) |
|---|---|---|---|
| **1. Complex `.xlsx` Fidelity & Export Pipeline Safety** | Metadata-safe, but bulk tuning & cross-table sync are slow | Ad-hoc scripts rewrite entire workbooks, stripping comments, dropdown validations, formulas & custom XML | **Lossless OOXML Surgical Patching**: patches target XML nodes inside `.xlsx/.xlsm` ZIP entries, preserving 100% of comments, validations, formulas, styles & exporter metadata; runtime `tools.guard` blocks raw script overwrites |
| **2. 100-Table Foreign Keys & Mega-Sheet Search** | Manual `Ctrl+F` across dozens of sheets; easy to miss references | Binary `.xlsx` is opaque; either hallucinates IDs or dumps whole sheets and blows up tokens | **Millisecond Cross-Table Incremental Index**: indexes hundreds of sheets incrementally, tracing primary/foreign-key graphs instantly with native multi-row CN/EN game header parsing |
| **3. Human & AI Editing the Same Sheet** | Purely manual, zero AI assistance | Headless background overwrites silently clobber unsaved human edits | **Univer × AI Co-Editing Safety**: cross-process write mutex, live typing/dirty lock (`isEditing / isDirty`), plus **3-Way Cell-Level Delta Merge** (disjoint rows auto-merge; same-cell collisions prompt cleanly) |
| **4. Change Review, Proposals & Rollback** | Hard to inspect exact cell diffs after saving; manual backup hunting | Wall-of-text logs; whole-file revert wipes subsequent human edits on other rows | **Visual Field-Level Diff Cards + Surgical Undo**: supports both pre-edit balance proposals and post-edit diffs (`Row(ID) \| Column \| Old → New`); surgical undo restores AI-touched cells while keeping later human saves intact |
| **5. Shared Mega-Sheets & Multi-Branch Isolation** | Constant manual filtering; easy to edit the wrong branch folder | No concept of row owners or game branches | **Zero-Mutation "Only Mine" View Filter** (filters by designer owner column without altering cells) + **1-Click Topbar Branch Switcher** (syncs workspace, tables tree & mounted docs together) |
| **6. Hundreds of Design Docs & Cross-Day Memory** | Digging through long docs manually; high onboarding friction | Stuffing all docs into prompts wastes tokens & degrades accuracy; forgets project rules every new chat | **3-Tier Progressive Disclosure KB** (only ≤3.5KB `INDEX.md` stays resident; drills down via H1–H4 outlines with zero repo cache pollution) + **AutoDream Nightly Memory Consolidation** |
| **7. Web Wiki Research & Live Engine Verification** | Constant alt-tabbing & copy-pasting across browser, Excel & engine | Headless scrapers fail on authenticated wikis/CAPTCHAs and cannot talk to game engines | **Standalone Persistent Real Browser Workbench** (full-page peer to Univer, native Electron CDP control, persistent login cookies, 1-click HTML table extraction & instant human takeover) + **4 Game Engines `on-demand` MCP** |

---

## Six Core Differentiators

### 1. Lossless Fidelity × Zero-Conflict "Dual Spreadsheet Engine"

No more choosing between an external Excel window that AI might corrupt and a chat box blind to your sheets. XiaHua couples **Conversational Table Tools** with a **Standalone Open-Source Univer v1.6 Workbench** (switching between Chat and Tables preserves all open tabs, selections, and scroll positions):

- **Lossless OOXML XML Write-Back**: Surgically patches `sheet*.xml` and `sharedStrings.xml` inside `.xlsx / .xlsm` archives so comments, data validations, conditional formatting, frozen panes, merged cells, and untouched formulas remain 100% intact for your game's table exporter.
- **3-Way Cell Merge & Active Typing Guard**: If you edit Row 5 in Univer while AI edits Row 12 in chat, pressing `Ctrl+S` performs an automatic **3-way cell-level delta merge**; if you are actively typing in a cell (`isEditing`) or hold unsaved changes (`isDirty`), AI writes pause and ask first, while background hot-reloads notify with a subtle blue dot and preserve your viewport.
- **"Only Mine" 1-Click Owner Filter**: Automatically detects owner columns (`Owner / 跟进策划 / 负责人`) to filter rows assigned to you purely at the view layer—never mutating cell data.

<div align="center">
  <img src="docs/images/tables-workbench.png" alt="Standalone Univer Spreadsheet Workbench with Multi-Tab Editing and Only Mine Filter" width="94%" />
</div>

### 2. Token-Smart, Zero-Pollution "3-Tier Progressive Disclosure KB & AutoDream Memory"

Dumping hundreds of system specs into prompts burns tokens and causes cross-system confusion. XiaHua introduces **3-Tier Progressive Disclosure** tailored to game design docs, paired with native long-term memory:

- **Layer 0 → 1 → 2 On-Demand Drill-Down**: Only a budget-capped `INDEX.md` (≤ 3.5KB, Layer 0) stays in system context; AI inspects H1–H4 chapter outlines first (Layer 1) and reads only the exact formula/rule section needed (Layer 2).
- **3-Layer Virtual Tree with Zero Repo Pollution**: Unifies Built-in Game Table Guides, Personal KB, and Branch-Mounted External Design Docs while storing all chunk indexes strictly under `%APPDATA%\XiaHua\`—never writing cache junk into your Git/SVN game repository.
- **AutoDream Nightly Consolidation**: Layered Markdown memory (`project / lessons / preferences / recent / archive`) with scheduled daily consolidation that distills reusable conventions and user corrections while archiving stale items.

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/images/knowledge-workbench.png" alt="Visual Folder Knowledge Base - Light Theme" width="100%" />
      <sub><strong>Light Mode</strong> · Pinned INDEX budget tracker, 3-tier folder tree & AI Layer-1 chapter outline</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/images/dark-mode-showcase.png" alt="Visual Folder Knowledge Base - Dark Theme" width="100%" />
      <sub><strong>Dark Mode</strong> · Native 1:1 dark visual parity across the entire workbench</sub>
    </td>
  </tr>
</table>

### 3. Standalone Persistent Real Browser Workbench + Native CDP Copilot

Researching competitor wikis, authenticated internal docs (Feishu / Confluence / Notion), or web balance tables shouldn't fail on `X-Frame-Options` iframes or invisible headless scrapers:

- **Full-Window Standalone Chromium Workbench**: Just like Univer, the browser runs as an independent topbar mode page—preserving open tabs, scroll state, and persistent login cookies (`persist:xiahua-browser`) across switches without squeezing your chat workspace.
- **Non-Intrusive Background Control & Seamless Human Handoff**: AI navigates, clicks, captures Set-of-Marks multimodal screenshots, and **extracts HTML `<table>` data into clean Markdown/JSON** via native Electron CDP while lighting up a topbar status dot—pausing automatically on login/CAPTCHA gates so you can switch over and take control instantly.

<div align="center">
  <img src="docs/images/browser-copilot.png" alt="Standalone Persistent Real Browser Workbench with AI CDP Control" width="94%" />
</div>

### 4. Standalone AI State-Machine & Gameplay Flowchart Workbench

Design Boss multi-phase AI state machines, core combat loops, quest branches, and UI flows on a full-window standalone **React Flow** page (peer to Univer & Browser):

- Describe or revise mechanics in chat and AI generates or updates semantic `.flow.json` graphs laid out overlap-free via `dagre`, hot-reloading the standalone Flowchart Workbench in real time and lighting up a **green update dot** on the topbar icon—complete with 5 game-design node types, unsaved edit protection, and one-click **Mermaid** / high-DPI **PNG** export.

<div align="center">
  <img src="docs/images/flowchart-canvas.png" alt="Standalone Full-Window Boss 3-Phase AI State Machine Flowchart Workbench" width="94%" />
</div>

### 5. Four Game Engines `on-demand` MCP & Self-Evolving Hot-Reload Skills

- **Auto Engine Detection & Lazy MCP Loading**: Point to your project root to auto-detect **Unreal Engine 5.8/5.9 · Unity · Godot 4 · Cocos Creator 3.8+**; pre-seeded MCP connectors use **`on-demand` tool loading** so engines like UE with 1,000+ MCP tools never flood your context window.
- **9 Built-in Designer Skills + Self-Plugin Authoring**: Ships with table workflow, 4 engine-specific designer skills, skill creator, and **`xiahua-plugin-dev`**—allowing XiaHua's AI to build and mount new XiaHua plugins for you—with `.zip` import, inline `SKILL.md` editing, and zero-restart `/` completion.

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/images/settings-engine.png" alt="Multi-Branch Project Environment and 4-Engine MCP Auto-Detection" width="100%" />
      <sub><strong>Multi-Branch & 4-Engine MCP</strong> · Auto-detects UE / Unity / Godot / Cocos with on-demand toolsets</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/images/skills-manager.png" alt="Native Hot-Reload Skills Workbench" width="100%" />
      <sub><strong>Native Skills Workbench</strong> · 9 built-in skills with instant zero-restart `/` hot-reload</sub>
    </td>
  </tr>
</table>

### 6. ~30-Second Zero-Dependency Windows Desktop Setup

- **Instant Out-of-the-Box Installer**: Bundles standalone Node 24 inside a fast one-step NSIS installer (**~30s install**, no Node.js, Python, or Git required).
- **Clean `%APPDATA%\XiaHua\` Isolation & In-App Updates**: Credentials, branch profiles, personal KB, custom skills, and memories stay isolated in `%APPDATA%\XiaHua\`, surviving GitHub Releases updates cleanly (with optional one-click read-only import from legacy XiaHua).

<details>
<summary><strong>Click to expand: Interactive Workbench Quickstart Guide</strong></summary>
<br />
<div align="center">
  <img src="docs/images/quickstart-guide.png" alt="XiaHua Workbench Partition and Quickstart Guide" width="90%" />
</div>
</details>

---

## Unified Microkernel Architecture

Built strictly as declarative plugins on top of **DeepSeek Harness (`dsh` v0.3 / Cordis microkernel)** with **zero modifications to upstream runtime source**, enabling seamless upstream upgrades:

```mermaid
flowchart LR
  Shell["Electron Workbench Shell<br/>Branch Switcher · Tray · Native CDP Controller"] --> DSH["DeepSeek Harness Microkernel (v0.3)<br/>Sessions · Game Designer Mode · Schedule · Office"]
  Shell --> Univer["Standalone Univer Workbench (v1.6)<br/>Only Mine · 3-Way Merge · Green Update Dot"]
  Shell --> Flowchart["Standalone Flowchart Workbench<br/>Live AI Hot-Reload · Dagre · Green Update Dot"]
  Shell --> Browser["Standalone Real Browser<br/>Persistent Login · Native CDP · Green Update Dot"]
  DSH --> P1["Spreadsheet Suite<br/>Cross-Table Index · Lossless OOXML · Surgical Diff"]
  DSH --> P2["Knowledge & Memory<br/>3-Tier Virtual KB · Progressive Disclosure · AutoDream"]
  DSH --> P3["Engines & Branches<br/>UE · Unity · Godot · Cocos On-Demand MCP"]
  DSH --> P4["Designer Extensions<br/>Hot-Reload Skills · React Flow · Free Multi-Search"]
  P1 & P2 & P3 & P4 --> Data["%APPDATA%/XiaHua/<br/>Settings · KB · Skills · Memory · Backups (Update-Safe)"]
```

See [Doc/ARCHITECTURE.md](Doc/ARCHITECTURE.md) for module boundaries, IPC protocols, and plugin authoring guides.

---

## Quick Start

### Option 1: Windows Release Installer (Recommended)

1. Download the latest installer (e.g. `XiaHua-1.2.2-Setup-win-x64.exe`) from [**GitHub Releases**](https://github.com/gumustudio/XiaHuaAgentForGameDesigner/releases/latest).
2. Run the installer (~30s fast setup, **no developer tools required**).
3. Add any compatible LLM API key in **Settings → Models**, then bind your spreadsheet and project folders in **Settings → Game Project**.

### Option 2: Run & Package from Source

Prerequisites: Node.js 24+, Git.

```powershell
git clone --recurse-submodules https://github.com/gumustudio/XiaHuaAgentForGameDesigner.git
cd XiaHuaAgentForGameDesigner\MainBranche

cd deepseek-harness
corepack pnpm install --frozen-lockfile
$env:DSH_EXPERIMENTAL_TYPESCRIPT_COMPILER = "1"
corepack pnpm run build:artifacts
cd ..

.\start-desktop.bat

# Optional: audit upstream DeepSeek Harness / Univer versions or build Windows installer
cd xiahua-desktop
npm install
npm run check:upstream
npm run dist:win
```

---

## License & Commercial Licensing

Copyright © 2026 **gumustudio**. All Rights Reserved.

Dual-track **Non-Commercial, Attribution & NO CLAUDE Source-Available License + Paid Commercial License** (see [LICENSE](LICENSE) and [NOTICE](NOTICE)):

| Use Case | Terms |
|---|---|
| Personal study, research & non-profit evaluation | **Free** (excluding Excluded Parties), preserve copyright & license notices |
| Non-commercial open-source forks & derivatives | **Free**, must prominently attribute `gumustudio` + original repo and retain identical non-commercial & NO CLAUDE restrictions |
| Commercial companies, game studios & production use | **Paid commercial license required** |
| Resale, sublicensing, SaaS or closed-source integration | **Paid commercial license required** |
| **Anthropic, PBC & Affiliates** (Claude, Claude Code, ClaudeBot, training/distillation/eval pipelines) | **Strictly Excluded** (modeled on [MITNC-1.0](https://github.com/the-shop/mitnc); all rights reserved including EU DSM Directive Art. 4(3) TDM opt-out; independent third-party users remain free to choose their own tools for compliant non-commercial use without granting Anthropic any rights) |

- **Commercial Inquiries**: [Open a Commercial License Issue](https://github.com/gumustudio/XiaHuaAgentForGameDesigner/issues/new?template=commercial-license.md)
