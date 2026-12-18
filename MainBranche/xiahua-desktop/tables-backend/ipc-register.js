/**
 * 虾滑 V2 独立表格模块唯一 IPC 契约注册器。
 */
const fs = require('node:fs');
const path = require('node:path');
const { dialog, shell } = require('electron');
const { readTableFile, saveTableFile, SUPPORTED_EXTS } = require('./workbook-io');
const { createRecentStore } = require('./recent-store');
const { createTableFileWatcher } = require('./file-watcher');
const { createSettingsReader } = require('./settings-reader');
const { createOpenLockStore } = require('./open-lock-store');

function loadTableConcurrency() {
  const candidates = [
    process.resourcesPath ? path.join(process.resourcesPath, 'xiahua', 'scripts', 'table-concurrency.cjs') : '',
    path.resolve(__dirname, '..', '..', 'xiahua', 'scripts', 'table-concurrency.cjs'),
  ].filter(Boolean);
  for (const cand of candidates) {
    if (fs.existsSync(cand)) {
      return require(cand);
    }
  }
  throw new Error('未找到 table-concurrency.cjs 模块');
}

const { recordHumanTableEdit } = loadTableConcurrency();

const EXCLUDED_DIRS = new Set([
  '.git', '.hg', '.svn', '.dsh-home', 'node_modules', 'dist', 'build',
  'Library', 'Temp', 'Logs', 'Saved', 'Intermediate', 'Binaries',
]);

function scanProjectExcelFiles(folderPath, limit = 1500) {
  const clean = String(folderPath || '').trim();
  if (!clean || !fs.existsSync(clean)) return [];
  const root = path.resolve(clean);
  const files = [];

  const walk = (dir, depth) => {
    if (depth > 10 || files.length >= limit) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (files.length >= limit) return;
      if (!entry.name || entry.name.startsWith('~$')) continue;
      if (entry.isDirectory()) {
        if (entry.name.startsWith('.') || EXCLUDED_DIRS.has(entry.name)) continue;
        walk(path.join(dir, entry.name), depth + 1);
        continue;
      }
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!SUPPORTED_EXTS.has(ext)) continue;
      const absPath = path.join(dir, entry.name);
      files.push({
        fileName: entry.name,
        relPath: path.relative(root, absPath).replace(/\\/g, '/'),
        filePath: absPath,
        ext: ext.replace(/^\./, '').toUpperCase(),
      });
    }
  };

  walk(root, 0);
  files.sort((a, b) => a.relPath.localeCompare(b.relPath, 'zh-CN', { numeric: true }));
  return files;
}

function registerTablesIpc({ ipcMain, dataDir, tablesCacheDir, dshHome, getMainWindow }) {
  const settingsDir = dataDir || dshHome;
  const cacheDir = tablesCacheDir || dshHome;
  const backupsDir = path.join(cacheDir, 'backups');
  const recentStore = createRecentStore(cacheDir);
  const openLockStore = createOpenLockStore(cacheDir);

  const sendToRenderer = (channel, payload) => {
    const win = getMainWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send(channel, payload);
    }
  };

  const fileWatcher = createTableFileWatcher((evt) => {
    sendToRenderer('xiahua:tables:file-changed', evt);
  });

  // 实时监听 AI 改表历史（backups/history.json）：即使表格尚未在 Univer 打开，AI 修改或撤回表格时也能实时推送通知并点亮顶栏小绿点
  let backupsWatcher = null;
  let historyDebounce = null;
  let lastBroadcastHistoryKey = '';
  try {
    fs.mkdirSync(backupsDir, { recursive: true });
    const historyFile = path.join(backupsDir, 'history.json');
    if (fs.existsSync(historyFile)) {
      const initArr = JSON.parse(fs.readFileSync(historyFile, 'utf8'));
      const last = Array.isArray(initArr) && initArr.length > 0 ? initArr[initArr.length - 1] : null;
      if (last?.editId) {
        lastBroadcastHistoryKey = `${last.editId}:${Boolean(last.reverted)}`;
      }
    }
    backupsWatcher = fs.watch(backupsDir, { persistent: false }, (_evtType, fileName) => {
      if (fileName && !String(fileName).toLowerCase().startsWith('history.json')) return;
      if (historyDebounce) clearTimeout(historyDebounce);
      historyDebounce = setTimeout(() => {
        historyDebounce = null;
        try {
          if (!fs.existsSync(historyFile)) return;
          const arr = JSON.parse(fs.readFileSync(historyFile, 'utf8'));
          const last = Array.isArray(arr) && arr.length > 0 ? arr[arr.length - 1] : null;
          if (!last?.editId) return;
          const key = `${last.editId}:${Boolean(last.reverted)}`;
          if (key === lastBroadcastHistoryKey) return;
          lastBroadcastHistoryKey = key;
          sendToRenderer('xiahua:tables:ai-edited', {
            editId: last.editId,
            filePath: last.filePath || '',
            fileName: last.fileName || '',
            sheet: last.sheet || '',
            reverted: Boolean(last.reverted),
            createdAt: last.createdAt || '',
          });
        } catch {
          // ignore transient json read error
        }
      }, 150);
    });
    backupsWatcher.on('error', () => {});
  } catch {
    backupsWatcher = null;
  }

  const settingsReader = createSettingsReader(settingsDir, (snapshot) => {
    sendToRenderer('xiahua:tables:settings-updated', snapshot);
  });
  settingsReader.startWatch();

  ipcMain.handle('xiahua:tables:read', async (_event, payload) => {
    try {
      const targetPath = typeof payload === 'string' ? payload : payload?.filePath;
      const projectNameOverride = typeof payload === 'object' ? payload?.projectName : '';
      const result = await readTableFile(targetPath);
      const settings = settingsReader.read();
      const projectName = String(projectNameOverride || settings.activeProfile?.name || '').trim();
      const recent = recentStore.record({ filePath: result.filePath, projectName });
      fileWatcher.start(result.filePath);
      openLockStore.syncTab({
        filePath: result.filePath,
        fileName: result.fileName,
        isDirty: false,
        mtimeMs: result.mtimeMs,
      });
      return { ok: true, ...result, projectName, recent };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle('xiahua:tables:save', async (_event, payload) => {
    try {
      const {
        filePath,
        workbookData,
        expectedMtimeMs,
        baseWorkbookData,
        forceMode,
      } = payload || {};
      fileWatcher.markSelfWrite(filePath);
      const saved = await saveTableFile(filePath, workbookData, {
        backupsDir,
        tablesCacheDir: cacheDir,
        dshHome,
        expectedMtimeMs,
        baseWorkbookData,
        forceMode,
      });
      if (saved && saved.ok === false) {
        return saved;
      }
      fileWatcher.markSelfWrite(saved.filePath, saved.mtimeMs, saved.size);
      openLockStore.syncTab({
        filePath: saved.filePath,
        fileName: path.basename(saved.filePath),
        isDirty: false,
        isEditing: false,
        mtimeMs: saved.mtimeMs,
      });
      // 记录策划在 Univer 手动保存的变更摘要，供 AI 下一轮对话动态感知
      if (Number(saved.changedCells || 0) > 0 || saved.mode === 'full-structural-fallback' || saved.mode === 'csv-write') {
        recordHumanTableEdit(cacheDir, {
          filePath: saved.filePath,
          fileName: saved.fileName,
          savedAt: saved.savedAt,
          mtimeMs: saved.mtimeMs,
          changedCells: Number(saved.changedCells || 0),
          changedSheets: saved.changedSheets || [],
          sampleRefs: saved.sampleRefs || [],
          mergedWithExternal: Boolean(saved.mergedWithExternal),
        });
      }
      return { ok: true, ...saved };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle('xiahua:tables:recent-list', () => ({
    ok: true,
    items: recentStore.list(),
  }));

  ipcMain.handle('xiahua:tables:recent-remove', (_event, filePath) => ({
    ok: true,
    items: recentStore.remove(filePath),
  }));

  ipcMain.handle('xiahua:tables:recent-prune', () => ({
    ok: true,
    items: recentStore.pruneInvalid(),
  }));

  ipcMain.handle('xiahua:tables:watch-stop', (_event, filePath) => {
    fileWatcher.stop(filePath);
    openLockStore.removeTab(filePath);
    return { ok: true };
  });

  ipcMain.handle('xiahua:tables:sync-lock', (_event, payload) => {
    try {
      const { filePath, fileName, isDirty, isEditing, editingCellRef, mtimeMs, closed } = payload || {};
      if (!filePath) return { ok: false, error: 'missing filePath' };
      if (closed) {
        openLockStore.removeTab(filePath);
      } else {
        openLockStore.syncTab({
          filePath,
          fileName,
          isDirty: Boolean(isDirty),
          isEditing: Boolean(isEditing),
          editingCellRef: String(editingCellRef || ''),
          mtimeMs: Number(mtimeMs || 0),
        });
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle('xiahua:tables:get-settings', () => ({
    ok: true,
    ...settingsReader.read(),
  }));

  ipcMain.handle('xiahua:tables:list-project-files', () => {
    const settings = settingsReader.read();
    const excelFolder = settings.activeProfile?.excelFolder || '';
    return {
      ok: true,
      profileName: settings.activeProfile?.name || '',
      excelFolder,
      files: scanProjectExcelFiles(excelFolder),
    };
  });

  ipcMain.handle('xiahua:tables:pick-file', async () => {
    const win = getMainWindow();
    const settings = settingsReader.read();
    const defaultPath = settings.activeProfile?.excelFolder && fs.existsSync(settings.activeProfile.excelFolder)
      ? settings.activeProfile.excelFolder
      : undefined;
    const res = await dialog.showOpenDialog(win || undefined, {
      title: '选择要打开的策划表格',
      defaultPath,
      properties: ['openFile'],
      filters: [
        { name: '策划表格 (*.xlsx, *.xlsm, *.csv, *.tsv)', extensions: ['xlsx', 'xlsm', 'csv', 'tsv'] },
      ],
    });
    if (res.canceled || !res.filePaths || res.filePaths.length === 0) {
      return { ok: true, canceled: true, filePath: '' };
    }
    return { ok: true, canceled: false, filePath: res.filePaths[0] };
  });

  ipcMain.handle('xiahua:tables:reveal-in-explorer', (_event, filePath) => {
    try {
      const resolved = path.resolve(String(filePath || '').trim());
      if (!resolved || !fs.existsSync(resolved)) {
        return { ok: false, error: '文件不存在' };
      }
      shell.showItemInFolder(resolved);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  return {
    dispose() {
      if (historyDebounce) clearTimeout(historyDebounce);
      try { backupsWatcher?.close(); } catch {}
      openLockStore.dispose();
      fileWatcher.disposeAll();
      settingsReader.dispose();
    },
  };
}

module.exports = { registerTablesIpc };
