/**
 * 虾滑 V2 已打开表格文件的磁盘变更监听器。
 *
 * 监听目标文件所在目录（比直接 watch 单文件更能稳定捕获原子 rename 替换，例如 AI 工具或 Excel 的写回），
 * 带 280ms 防抖与自写抑制窗口（避免自身 Ctrl+S 保存误触发“外部变更”提示）。
 */
const fs = require('node:fs');
const path = require('node:path');

function normalizeKey(filePath) {
  const resolved = path.resolve(String(filePath || '').trim());
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function createTableFileWatcher(onEvent) {
  /** @type {Map<string, { filePath: string, dirPath: string, baseLower: string, watcher: fs.FSWatcher, timer: NodeJS.Timeout | null, lastMtimeMs: number, lastSize: number, ignoreUntil: number }>} */
  const entries = new Map();

  function statSafe(filePath) {
    try {
      const st = fs.statSync(filePath);
      if (st.isFile()) return { exists: true, mtimeMs: st.mtimeMs, size: st.size };
      return { exists: false, mtimeMs: 0, size: 0 };
    } catch {
      return { exists: false, mtimeMs: 0, size: 0 };
    }
  }

  function start(targetPath) {
    const resolved = path.resolve(String(targetPath || '').trim());
    if (!resolved) return false;
    const key = normalizeKey(resolved);
    if (entries.has(key)) return true;

    const dirPath = path.dirname(resolved);
    const baseName = path.basename(resolved);
    const baseLower = process.platform === 'win32' ? baseName.toLowerCase() : baseName;
    if (!fs.existsSync(dirPath)) return false;

    const initial = statSafe(resolved);
    const entry = {
      filePath: resolved,
      dirPath,
      baseLower,
      watcher: null,
      timer: null,
      lastMtimeMs: initial.mtimeMs,
      lastSize: initial.size,
      ignoreUntil: 0,
    };

    try {
      entry.watcher = fs.watch(dirPath, { persistent: false }, (_eventType, changedName) => {
        if (changedName) {
          const changedStr = process.platform === 'win32' ? String(changedName).toLowerCase() : String(changedName);
          if (changedStr !== entry.baseLower) return;
        }
        if (entry.timer) clearTimeout(entry.timer);
        entry.timer = setTimeout(() => {
          entry.timer = null;
          if (!entries.has(key)) return;
          if (Date.now() < entry.ignoreUntil) {
            const snap = statSafe(resolved);
            entry.lastMtimeMs = snap.mtimeMs;
            entry.lastSize = snap.size;
            return;
          }
          const snap = statSafe(resolved);
          if (!snap.exists) {
            entry.lastMtimeMs = 0;
            entry.lastSize = 0;
            onEvent({ filePath: resolved, event: 'deleted', mtimeMs: 0, size: 0 });
            return;
          }
          if (snap.mtimeMs === entry.lastMtimeMs && snap.size === entry.lastSize) {
            return;
          }
          entry.lastMtimeMs = snap.mtimeMs;
          entry.lastSize = snap.size;
          onEvent({ filePath: resolved, event: 'changed', mtimeMs: snap.mtimeMs, size: snap.size });
        }, 280);
      });
      entry.watcher.on('error', () => {
        // 忽略目录被移除等瞬态 watch 异常
      });
    } catch {
      return false;
    }

    entries.set(key, entry);
    return true;
  }

  function markSelfWrite(targetPath, mtimeMs = 0, size = 0) {
    const key = normalizeKey(targetPath);
    const entry = entries.get(key);
    if (!entry) return;
    entry.ignoreUntil = Date.now() + 1200;
    if (mtimeMs) entry.lastMtimeMs = mtimeMs;
    if (size) entry.lastSize = size;
  }

  function stop(targetPath) {
    const key = normalizeKey(targetPath);
    const entry = entries.get(key);
    if (!entry) return;
    if (entry.timer) clearTimeout(entry.timer);
    try {
      entry.watcher?.close();
    } catch {
      // ignore
    }
    entries.delete(key);
  }

  function disposeAll() {
    for (const key of [...entries.keys()]) {
      const entry = entries.get(key);
      if (entry?.timer) clearTimeout(entry.timer);
      try {
        entry?.watcher?.close();
      } catch {
        // ignore
      }
      entries.delete(key);
    }
  }

  return { start, stop, markSelfWrite, disposeAll };
}

module.exports = { createTableFileWatcher };
