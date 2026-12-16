/**
 * 虾滑 V2 Univer 表格编辑器协同锁（写入 `$DSH_HOME/xiahua-open-tables-lock.json`）。
 *
 * 职责：
 * 1. 实时同步桌面端已打开表格的脏状态（`isDirty: true / false`）与最近加载基准 `mtimeMs`；
 * 2. 内建 5 秒进程心跳与 PID 记录，供 AI 改表工具检测人机冲突，同时在异常崩溃时防止永久死锁；
 * 3. 标签页关闭或桌面端退出时及时清理锁项，并全程采用临时文件原子替换写入。
 */
const fs = require('node:fs');
const path = require('node:path');

const LOCK_FILENAME = 'xiahua-open-tables-lock.json';
const HEARTBEAT_INTERVAL_MS = 5000;

function normalizeKey(filePath) {
  const resolved = path.resolve(String(filePath || '').trim());
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function createOpenLockStore(dshHome) {
  const lockFilePath = path.join(dshHome, LOCK_FILENAME);
  /** @type {Map<string, { filePath: string, fileName: string, isDirty: boolean, openedAt: number, updatedAt: number, lastLoadedMtimeMs: number }>} */
  const openTabs = new Map();
  let heartbeatTimer = null;

  function flushToDisk() {
    try {
      fs.mkdirSync(dshHome, { recursive: true });
      const payload = {
        version: 1,
        pid: process.pid,
        heartbeatAt: Date.now(),
        tables: Object.fromEntries(openTabs.entries()),
      };
      const tmp = `${lockFilePath}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
      fs.renameSync(tmp, lockFilePath);
    } catch {
      // 忽略瞬态写盘竞争，下一次同步/心跳会补齐
    }
  }

  function ensureHeartbeat() {
    if (openTabs.size === 0) {
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
      return;
    }
    if (!heartbeatTimer) {
      heartbeatTimer = setInterval(() => {
        if (openTabs.size > 0) flushToDisk();
      }, HEARTBEAT_INTERVAL_MS);
      heartbeatTimer.unref?.();
    }
  }

  function syncTab({ filePath, fileName, isDirty = false, isEditing = false, editingCellRef = '', mtimeMs = 0 }) {
    const clean = String(filePath || '').trim();
    if (!clean) return;
    const resolved = path.resolve(clean);
    const key = normalizeKey(resolved);
    const now = Date.now();
    const prev = openTabs.get(key);
    openTabs.set(key, {
      filePath: resolved,
      fileName: String(fileName || prev?.fileName || path.basename(resolved)),
      isDirty: Boolean(isDirty),
      isEditing: Boolean(isEditing),
      editingCellRef: isEditing ? String(editingCellRef || '') : '',
      openedAt: prev?.openedAt || now,
      updatedAt: now,
      lastLoadedMtimeMs: Number(mtimeMs || prev?.lastLoadedMtimeMs || 0),
    });
    flushToDisk();
    ensureHeartbeat();
  }

  function removeTab(filePath) {
    const clean = String(filePath || '').trim();
    if (!clean) return;
    const key = normalizeKey(clean);
    if (openTabs.delete(key)) {
      flushToDisk();
      ensureHeartbeat();
    }
  }

  function dispose() {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    openTabs.clear();
    flushToDisk();
  }

  // 启动时写入一份干净空表，立即清理上一次意外崩溃可能残留的旧锁
  flushToDisk();

  return {
    lockFilePath,
    syncTab,
    removeTab,
    dispose,
  };
}

module.exports = { createOpenLockStore, LOCK_FILENAME };
