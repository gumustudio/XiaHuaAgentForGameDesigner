# XiaHua Architecture Overview（虾滑架构说明）

> XiaHua (`XiaHuaAgentForGameDesigner`) is an independent, plugin-first AI Agent desktop workbench built for game designers on top of the **DeepSeek Harness (`dsh` / Cordis microkernel)** runtime and the open-source **Univer** spreadsheet engine.

---

## 1. Design Principles

1. **Zero Upstream Modification**
   - `MainBranche/deepseek-harness/` is kept strictly clean as a read-only Git submodule (MIT).
   - Every XiaHua capability—branding, settings, skills, table indexing, conflict-safe editing, flowchart canvas, browser bridge, long-term memory, free web search, game-engine MCP presets, and release updater—lives in `MainBranche/xiahua/plugins/` and mounts declaratively via `MainBranche/xiahua/cordis.patch.yml`.
2. **Thin Electron Shell + Decoupled Workbenches**
   - `MainBranche/xiahua-desktop/` provides the lightweight native desktop shell (frameless top bar, branch indicator/dropdown, tray instant reopen, and independent Univer spreadsheet workbench).
   - Chat sessions, sidebar navigation, plugins, skills, schedules, and settings run natively inside DeepSeek Harness.
3. **Standardized User Data Isolation**
   - All writable user data is stored under `%APPDATA%\XiaHua\` on Windows (overridable via `XIAHUA_USER_DATA_DIR`), cleanly separated from read-only install directories so installer upgrades never overwrite user settings, custom skills, or memories.
4. **Conflict-Safe Table Editing Gate**
   - All AI modifications to local `.xlsx / .xlsm / .csv / .tsv` design tables pass through `xiahua_table_edit` with three safety gates: live editor dirty-lock check, optimistic `mtimeMs` baseline validation, external Excel/WPS lock detection + automatic pre-write snapshot backup + atomic rename, rendered as interactive field-level diff cards with one-click rollback.

---

## 2. Repository Layout

```text
XiaHuaAgentForGameDesigner/
├── Doc/
│   └── ARCHITECTURE.md                     # Architecture & plugin guide
├── docs/images/                            # Visual screenshots for multilingual READMEs
├── MainBranche/
│   ├── deepseek-harness/                   # Read-only upstream DeepSeek Harness submodule (MIT)
│   ├── xiahua/
│   │   ├── cordis.patch.yml                # Portable plugin & preset overlay (__XIAHUA_PLUGINS__)
│   │   ├── scripts/
│   │   │   ├── xiahua-paths.cjs / .ts      # Standardized %APPDATA%\XiaHua path resolver
│   │   │   ├── runtime-patch.cjs           # Materializes portable runtime patch YAML
│   │   │   └── bootstrap-profile.cjs       # Idempotent first-boot bundle & market seeding
│   │   ├── skills/                         # Built-in read-only designer & engine skills (9 skills)
│   │   └── plugins/
│   │       ├── xiahua-about/               # About tab & GitHub Releases auto-updater
│   │       ├── xiahua-bootstrap/           # Runtime health-check tool (xiahua_status)
│   │       ├── xiahua-brand/               # Brand theming & minimal chrome overrides
│   │       ├── xiahua-browser/             # Right-sidebar browser bridge + local Chrome/Edge Playwright MCP
│   │       ├── xiahua-designer-context/    # Dynamic project/engine context injection
│   │       ├── xiahua-flowchart/           # React Flow + Dagre visual flowchart canvas & AI tool
│   │       ├── xiahua-game-engines/        # UE / Unity / Godot / Cocos auto-detection & MCP presets
│   │       ├── xiahua-memory/              # Layered Markdown long-term memory & AutoDream schedule
│   │       ├── xiahua-settings/            # Game Project & Design Tables settings + managed workspaces
│   │       ├── xiahua-skill-manager/       # Dual-tier skill manager, ZIP import & hot reload
│   │       ├── xiahua-tables/              # Project table tree, cross-table index, safe editor & diff cards
│   │       └── xiahua-web-search/          # Zero-config free multi-engine meta-search provider
│   └── xiahua-desktop/
│       ├── main.js / preload.js            # Electron shell, bundled runtime launcher & tray lifecycle
│       ├── renderer/                       # Top bar, branch switcher, quickstart guide & DSH webview
│       ├── tables-editor/                  # Standalone open-source Univer preset spreadsheet workbench
│       ├── tables-backend/                 # Node IPC gateway (ExcelJS I/O, watcher, dirty lock, recent list)
│       └── scripts/                        # Build & Windows installer packaging scripts
├── LICENSE                                 # Dual License (Non-Commercial Attribution + NO CLAUDE + Paid Commercial)
├── NOTICE                                  # Third-party open-source attributions
├── README.md                               # Chinese README (简体中文)
├── README.en.md                            # English README
└── README.ja.md                            # Japanese README (日本語)
```

---

## 3. User Data Layout (`%APPDATA%\XiaHua\`)

```text
%APPDATA%\XiaHua\
├── dsh-home/                   # DeepSeek Harness runtime state, sessions, installed plugins & schedules
├── xiahua-settings.json        # Multi-branch project environments & table view preferences
├── skills/                     # User custom skills (editable & ZIP-importable)
├── xiahua-skills-state.json    # Per-skill enable/disable and manual-only flags
├── memory/                     # MEMORY.md index + project / lessons / preferences / recent / archive
├── knowledge/                  # Reserved local knowledge base & cache directory
├── tables-cache/               # Cross-table index cache, recent tables, dirty locks & write backups
├── updates/                    # Downloaded GitHub Releases installers & SHA-256 verification metadata
└── compile-cache/              # V8 bytecode cache for fast cold startups
```

---

## 4. Extending XiaHua

- **Pure workflow or design SOP**: Create a `SKILL.md` package via the built-in **Skills** manager (or use `/skill-creator`), zero code required and hot-reloaded instantly.
- **Custom tools, HTTP/SSE routes, or native UI panels**: Follow the built-in `/xiahua-plugin-dev` skill and mount your plugin in `MainBranche/xiahua/cordis.patch.yml` using `__XIAHUA_PLUGINS__/<your-plugin>/index.ts`.
