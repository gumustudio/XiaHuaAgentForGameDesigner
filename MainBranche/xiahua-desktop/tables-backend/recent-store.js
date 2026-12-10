/**
 * 虾滑 V2 最近打开表格持久化存储（保存于 $DSH_HOME/xiahua-recent-tables.json，不入 Git 库）。
 */
const fs = require('node:fs');
const path = require('node:path');

const MAX_RECENT_ITEMS = 30;
const FILENAME = 'xiahua-recent-tables.json';

function normalizeKey(filePath) {
  const resolved = path.resolve(String(filePath || '').trim());
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function createRecentStore(dshHome) {
  const storePath = path.join(dshHome, FILENAME);

  function readRaw() {
    try {
      if (!fs.existsSync(storePath)) return [];
      const parsed = JSON.parse(fs.readFileSync(storePath, 'utf8'));
      const list = Array.isArray(parsed?.items) ? parsed.items : Array.isArray(parsed) ? parsed : [];
      return list
        .filter((item) => item && typeof item.filePath === 'string' && item.filePath.trim())
        .slice(0, MAX_RECENT_ITEMS);
    } catch {
      return [];
    }
  }

  function writeRaw(items) {
    fs.mkdirSync(path.dirname(storePath), { recursive: true });
    const payload = JSON.stringify({ version: 1, items: items.slice(0, MAX_RECENT_ITEMS) }, null, 2);
    const tmp = `${storePath}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmp, payload, 'utf8');
    try {
      fs.renameSync(tmp, storePath);
    } catch {
      fs.copyFileSync(tmp, storePath);
      fs.rmSync(tmp, { force: true });
    }
  }

  function list() {
    return readRaw().map((item) => {
      const resolved = path.resolve(item.filePath);
      let exists = false;
      try {
        exists = fs.existsSync(resolved) && fs.statSync(resolved).isFile();
      } catch {
        exists = false;
      }
      return {
        filePath: resolved,
        fileName: item.fileName || path.basename(resolved),
        ext: item.ext || path.extname(resolved).replace(/^\./, '').toUpperCase() || 'TBL',
        projectName: item.projectName || '',
        lastOpenedAt: Number(item.lastOpenedAt || 0),
        exists,
      };
    });
  }

  function record({ filePath, projectName = '' }) {
    const resolved = path.resolve(String(filePath || '').trim());
    if (!resolved) return list();
    const key = normalizeKey(resolved);
    const existing = readRaw().filter((item) => normalizeKey(item.filePath) !== key);
    const entry = {
      filePath: resolved,
      fileName: path.basename(resolved),
      ext: path.extname(resolved).replace(/^\./, '').toUpperCase() || 'TBL',
      projectName: String(projectName || '').trim(),
      lastOpenedAt: Date.now(),
    };
    writeRaw([entry, ...existing].slice(0, MAX_RECENT_ITEMS));
    return list();
  }

  function remove(filePath) {
    const key = normalizeKey(filePath);
    const filtered = readRaw().filter((item) => normalizeKey(item.filePath) !== key);
    writeRaw(filtered);
    return list();
  }

  function pruneInvalid() {
    const valid = readRaw().filter((item) => {
      try {
        const resolved = path.resolve(item.filePath);
        return fs.existsSync(resolved) && fs.statSync(resolved).isFile();
      } catch {
        return false;
      }
    });
    writeRaw(valid);
    return list();
  }

  return { storePath, list, record, remove, pruneInvalid };
}

module.exports = { createRecentStore };
