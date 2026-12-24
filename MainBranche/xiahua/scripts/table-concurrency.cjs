/**
 * 虾滑 V2 双端表格跨进程并发互斥锁 & 人机手动改表事件日志（零第三方依赖 CJS，Electron 主进程与 DSH 子进程共用）。
 *
 * 职责：
 * 1. `withTableWriteMutex`：基于 `fs.openSync(lockPath, 'wx')` 原子排他文件锁，串行化同一张表的「读基线 → 打补丁 → 原子替换」临界区，
 *    彻底消除 Electron 主进程（Univer 保存）与 DSH 子进程（AI xiahua_table_edit / 一键撤回）同毫秒写盘竞争；
 *    内置 PID 存活检测 + 超时自动驱逐 + 持有者 Token 校验，保证崩溃零死锁且绝不误删后继持有者的锁。
 * 2. `recordHumanTableEdit` / `readRecentHumanTableEdits`：当策划在 Univer 表格工作台手动修改并保存表格时，
 *    将保存事件原子写入 `<tablesCacheDir>/xiahua-human-table-edits.json`，供 AI 会话动态感知「策划刚刚手动改过哪张表」。
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const WRITE_LOCKS_SUBDIR = 'write-locks';
const HUMAN_EDITS_FILENAME = 'xiahua-human-table-edits.json';
const DEFAULT_LOCK_STALE_MS = 20_000;
const DEFAULT_LOCK_TIMEOUT_MS = 10_000;
const DEFAULT_RETRY_DELAY_MS = 30;
const MAX_HUMAN_EDIT_RECORDS = 30;

function normalizeTablePathKey(filePath) {
  const resolved = path.resolve(String(filePath || '').trim());
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

// mtime 可能被同步工具还原，不能单独当作文件版本。原子替换前必须再次核对内容。
function fileRevision(filePath) {
  if (!fs.existsSync(filePath)) return '';
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function assertFileRevision(filePath, expected) {
  if (fileRevision(filePath) !== expected) {
    throw new Error('文件在处理期间已变化，本次操作已停止，请重新读取。');
  }
}

// CSV、TSV 只接受 UTF-8。保留 BOM 供写回方判断，避免不支持的编码被不可逆替换。
function readTableText(filePath) {
  const bytes = fs.readFileSync(filePath);
  if (!require('node:buffer').isUtf8(bytes) || bytes.includes(0)) {
    throw new Error('表格不是有效的 UTF-8 文本，请先另存为 UTF-8 再编辑。');
  }
  return bytes.toString('utf8');
}

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err && err.code === 'EPERM';
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildWriteLockFilePath(tablesCacheDir, targetFilePath) {
  const normKey = normalizeTablePathKey(targetFilePath);
  const hash = crypto.createHash('sha1').update(normKey).digest('hex').slice(0, 20);
  const base = path.basename(normKey).replace(/[^\w\u4e00-\u9fa5.-]/g, '_').slice(0, 36);
  const locksDir = path.join(tablesCacheDir, WRITE_LOCKS_SUBDIR);
  fs.mkdirSync(locksDir, { recursive: true });
  return path.join(locksDir, `${base}-${hash}.write.lock`);
}

function tryEvictStaleWriteLock(lockPath, staleMs) {
  try {
    if (!fs.existsSync(lockPath)) return true;
    let payload = null;
    try {
      payload = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    } catch {
      payload = null;
    }

    const now = Date.now();
    if (payload && typeof payload === 'object') {
      const startedAt = Number(payload.startedAt || 0);
      const pid = Number(payload.pid || 0);
      const expired = startedAt > 0 && now - startedAt > staleMs;
      const deadOwner = pid > 0 && !isProcessAlive(pid);
      if (expired || deadOwner) {
        fs.rmSync(lockPath, { force: true });
        return true;
      }
      return false;
    }

    // 半写入或损坏锁文件：仅在文件存在超过 1.5s 后才清理，防止刚 openSync('wx') 还没 write 完的并发窗口误删
    const st = fs.statSync(lockPath);
    if (now - st.mtimeMs > 1500) {
      fs.rmSync(lockPath, { force: true });
      return true;
    }
  } catch {
    // 忽略瞬态竞态
  }
  return false;
}

/**
 * 在针对单张表格的跨进程排他写互斥锁内执行异步/同步临界区。
 */
async function withTableWriteMutex(tablesCacheDir, targetFilePath, owner, fn, options = {}) {
  const cleanDir = String(tablesCacheDir || '').trim();
  const cleanTarget = String(targetFilePath || '').trim();
  if (!cleanDir || !cleanTarget) {
    return await fn();
  }

  const staleMs = Number(options.staleMs || DEFAULT_LOCK_STALE_MS);
  const timeoutMs = Number(options.timeoutMs || DEFAULT_LOCK_TIMEOUT_MS);
  const retryDelayMs = Number(options.retryDelayMs || DEFAULT_RETRY_DELAY_MS);
  const lockPath = buildWriteLockFilePath(cleanDir, cleanTarget);
  const token = `${process.pid}-${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
  const deadline = Date.now() + timeoutMs;

  let acquired = false;
  let holderSummary = '';

  while (Date.now() <= deadline) {
    try {
      const fd = fs.openSync(lockPath, 'wx');
      try {
        const lockBody = JSON.stringify({
          pid: process.pid,
          token,
          owner: String(owner || 'unknown'),
          filePath: path.resolve(cleanTarget),
          startedAt: Date.now(),
        });
        fs.writeSync(fd, lockBody, 0, 'utf8');
      } finally {
        fs.closeSync(fd);
      }
      acquired = true;
      break;
    } catch (err) {
      if (!err || err.code !== 'EEXIST') {
        throw err;
      }
      try {
        const raw = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
        if (raw?.owner) holderSummary = `${raw.owner} (PID ${raw.pid})`;
      } catch {
        // ignore
      }
      if (tryEvictStaleWriteLock(lockPath, staleMs)) {
        continue;
      }
      await sleep(retryDelayMs);
    }
  }

  if (!acquired) {
    const holderNote = holderSummary ? `（当前持有者：${holderSummary}）` : '';
    const busyErr = new Error(`表格「${path.basename(cleanTarget)}」正在执行另一项并发写入操作${holderNote}，等待互斥锁超时，请稍后重试。`);
    busyErr.code = 'TABLE_WRITE_LOCK_TIMEOUT';
    throw busyErr;
  }

  try {
    return await fn();
  } finally {
    try {
      if (fs.existsSync(lockPath)) {
        let shouldRemove = true;
        try {
          const cur = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
          if (cur && cur.token && cur.token !== token) {
            shouldRemove = false;
          }
        } catch {
          shouldRemove = true;
        }
        if (shouldRemove) {
          fs.rmSync(lockPath, { force: true });
        }
      }
    } catch {
      // ignore unlock cleanup failure
    }
  }
}

/**
 * 记录策划在 Univer 工作台手动保存表格的事件，供 AI 下一步推理感知。
 */
function recordHumanTableEdit(tablesCacheDir, entry) {
  const cleanDir = String(tablesCacheDir || '').trim();
  const cleanPath = String(entry?.filePath || '').trim();
  if (!cleanDir || !cleanPath) return null;

  try {
    fs.mkdirSync(cleanDir, { recursive: true });
    const logPath = path.join(cleanDir, HUMAN_EDITS_FILENAME);
    let existing = [];
    if (fs.existsSync(logPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(logPath, 'utf8'));
        if (Array.isArray(parsed?.items)) existing = parsed.items;
      } catch {
        existing = [];
      }
    }

    const resolvedPath = path.resolve(cleanPath);
    const normPath = normalizeTablePathKey(resolvedPath);
    const now = Number(entry.savedAt || Date.now());
    const record = {
      id: `human-${now.toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
      filePath: resolvedPath,
      normPath,
      fileName: String(entry.fileName || path.basename(resolvedPath)),
      savedAt: now,
      mtimeMs: Number(entry.mtimeMs || 0),
      changedCells: Number(entry.changedCells || 0),
      changedSheets: Array.isArray(entry.changedSheets) ? entry.changedSheets.slice(0, 6) : [],
      sampleRefs: Array.isArray(entry.sampleRefs) ? entry.sampleRefs.slice(0, 8) : [],
      mergedWithExternal: Boolean(entry.mergedWithExternal),
    };

    // 同一张表保留最新一条摘要在最前，避免高频 Ctrl+S 刷屏
    const filtered = existing.filter((it) => it && it.normPath !== normPath);
    const nextItems = [record, ...filtered].slice(0, MAX_HUMAN_EDIT_RECORDS);

    const tmp = `${logPath}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify({ version: 1, updatedAt: now, items: nextItems }, null, 2)}\n`, 'utf8');
    fs.renameSync(tmp, logPath);
    return record;
  } catch {
    return null;
  }
}

/**
 * 读取近期策划在 Univer 手动保存过的表格事件清单。
 */
function readRecentHumanTableEdits(tablesCacheDir, options = {}) {
  const cleanDir = String(tablesCacheDir || '').trim();
  if (!cleanDir) return [];
  const logPath = path.join(cleanDir, HUMAN_EDITS_FILENAME);
  if (!fs.existsSync(logPath)) return [];

  try {
    const parsed = JSON.parse(fs.readFileSync(logPath, 'utf8'));
    const items = Array.isArray(parsed?.items) ? parsed.items : [];
    const maxAgeMs = Number(options.maxAgeMs ?? 2 * 60 * 60 * 1000);
    const cutoff = maxAgeMs > 0 ? Date.now() - maxAgeMs : 0;
    const excelFolderNorm = options.excelFolder ? normalizeTablePathKey(options.excelFolder) : '';
    const folderPrefix = excelFolderNorm
      ? (excelFolderNorm.endsWith(path.sep) ? excelFolderNorm : `${excelFolderNorm}${path.sep}`)
      : '';

    return items.filter((it) => {
      if (!it || !it.filePath || Number(it.savedAt || 0) < cutoff) return false;
      if (folderPrefix) {
        const p = it.normPath || normalizeTablePathKey(it.filePath);
        if (p !== excelFolderNorm && !p.startsWith(folderPrefix)) return false;
      }
      return true;
    });
  } catch {
    return [];
  }
}

module.exports = {
  fileRevision,
  assertFileRevision,
  readTableText,
  normalizeTablePathKey,
  withTableWriteMutex,
  recordHumanTableEdit,
  readRecentHumanTableEdits,
  HUMAN_EDITS_FILENAME,
};
