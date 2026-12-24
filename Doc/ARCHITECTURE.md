# XiaHua architecture · 虾滑架构

XiaHua is a desktop workbench for game designers. Electron hosts the UI. DeepSeek Harness (DSH) runs agents, tools and sessions.

## Startup and plugin boundaries

In [MainBranche/](../MainBranche/), keep the `deepseek-harness/` Git submodule read-only. [xiahua-desktop/](../MainBranche/xiahua-desktop/) contains the shell. [xiahua/](../MainBranche/xiahua/) holds plugins, built-in skills, knowledge and shared scripts.

1. [main.js](../MainBranche/xiahua-desktop/main.js) resolves the data directory and seeds the DSH web profile via [bootstrap-profile.cjs](../MainBranche/xiahua/scripts/bootstrap-profile.cjs).
2. [runtime-patch.cjs](../MainBranche/xiahua/scripts/runtime-patch.cjs) expands plugin paths in [cordis.patch.yml](../MainBranche/xiahua/cordis.patch.yml) and writes `runtime-cordis.patch.yml` under the data directory.
3. Electron passes that file to `dsh web --patch` and loads the local web app in the chat page. Packaged builds ship Node.js and `dsh-runtime/`.

Register [plugins](../MainBranche/xiahua/plugins/) in the patch’s top-level `insert` list for host services or under `preset-xiahua-designer` → `config.plugins` for designer tools and context. See the [plugin guide](../MainBranche/xiahua/skills/xiahua-plugin-dev/SKILL.md). For instruction-only workflows, use [skills](../MainBranche/xiahua/skills/).

## Desktop pages

[renderer/app.js](../MainBranche/xiahua-desktop/renderer/app.js) switches between four pages. A green dot marks background activity in Tables, Flowcharts or Browser. [preload.js](../MainBranche/xiahua-desktop/preload.js) exposes Electron IPC to the shell. [webview-preload.js](../MainBranche/xiahua-desktop/webview-preload.js) forwards open requests and flowchart events from chat.

| Page | UI in `xiahua-desktop/` | Data and control |
| --- | --- | --- |
| Chat | DSH webview | `xiahua-settings` maps branch profiles to DSH workspaces and selects the active table folder. `xiahua-designer-context` supplies project details and recent table edits to the agent. |
| Tables | `tables-editor/` (Univer) | `tables-backend/` handles file I/O, change notifications and editor locks. `xiahua-tables` provides the file tree, cross-table index, AI tools and diff cards. |
| Flowcharts | `flowchart-editor/` (React Flow and Dagre) | `xiahua-flowchart` sends AI updates over SSE. `flowchart-backend/` watches the workspace’s `flowcharts/*.flow.json` files. |
| Browser | `renderer/browser-dock.js` (tabbed webviews) | `xiahua-browser` calls an authenticated loopback HTTP service in `browser-backend/`. Electron uses the Chrome DevTools Protocol (CDP) to control tabs in the `persist:xiahua-browser` partition. |

## Shared services

- `xiahua-knowledge` combines built-in guides, personal notes and the active branch’s documents. Project mounts default to read-only. Saves check the original mount and document revision. `xiahua-memory` schedules AutoDream to organize long-term memory daily.
- `xiahua-skill-manager` manages built-in and custom skills. `xiahua-web-search` provides search. `xiahua-game-engines` detects Unreal, Unity, Godot and Cocos projects and configures on-demand MCP tools.
- `xiahua-bootstrap` exposes the `xiahua_status` health check. `xiahua-brand` customizes the UI. `xiahua-about` checks GitHub Releases and verifies the installer size and SHA-256 before launch.

## Table writes

The editor and AI share a per-file write lock via [table-concurrency.cjs](../MainBranche/xiahua/scripts/table-concurrency.cjs). Both support `.xlsx`, `.xlsm` and UTF-8 `.csv` / `.tsv`.

- **AI edits** go through `xiahua_table_edit`. It checks editor state, the last observed file revision and sheet and Excel/WPS locks before backing up and atomically replacing the file. Undo restores the backup if the file has not changed since the edit. After later saves, it checks row and column identity before restoring cells from the backup.
- **Editor saves** compare the original, edited and current disk versions when the file changes externally. Independent cell edits merge automatically. Same-cell conflicts require a decision. Ambiguous row moves and unsupported formatting changes block saving.
- **Excel cell edits** use the shared [OOXML patcher](../MainBranche/xiahua/scripts/ooxml-lossless-writer.cjs). Changes to sheet layout or merged ranges can require a full `.xlsx` rewrite. The editor rejects those structural changes for `.xlsm`.

## Data locations

[xiahua-paths.cjs](../MainBranche/xiahua/scripts/xiahua-paths.cjs) and its TypeScript wrapper resolve the Windows default `%APPDATA%\XiaHua\`. Set `XIAHUA_USER_DATA_DIR` or `XIAHUA_DATA_DIR` to isolate a test run.

| Under the data directory | Contents |
| --- | --- |
| `dsh-home/`, `compile-cache/` | Profiles, sessions, credentials, scheduled tasks and Node.js cache |
| `xiahua-settings.json`, `skills/`, `xiahua-skills-state.json` | Branch settings, custom skills and activation preferences |
| `knowledge/`, `memory/` | Personal documents, `INDEX.md` and `cache/` under `knowledge/`, long-term notes and `MEMORY.md` under `memory/` |
| `tables-cache/` | Indexes, recent files, locks, backups and undo history |
| `updates/`, `xiahua-update-state.json` | Downloaded installers and update state |

Project tables and mounted documents stay in their configured folders. The flowchart editor uses the project folder, then the table folder, then `workspace/` under the data directory. The AI tool first checks the session working directory.

See [development and packaging](../MainBranche/README.md) for build commands.
