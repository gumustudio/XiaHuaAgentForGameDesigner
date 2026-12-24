'use strict';

/**
 * 虾滑 V2 独立流程图工作台 Node 宿主 IPC 与磁盘实时监听模块。
 *
 * 职责：
 * 1. 自动跟随「设置 -> 游戏项目」当前活跃分支（projectFolder || excelFolder || <XIAHUA_DATA_DIR>/workspace）定位 `flowcharts/` 目录；
 * 2. 提供 `.flow.json` 列表、读取、保存（支持 dagre 自动排版）、新建、重命名、删除与资源管理器打开能力；
 * 3. 通过 `fs.watch` 实时监听当前 `flowcharts/` 目录的磁盘变更（当 AI 在对话中调用 `xiahua_flowchart` 生成或修改流程图时，
 *    毫秒级推送 `xiahua:flowchart:changed` 到独立流程图页面实时热刷新并点亮顶栏小绿点）。
 */

const fs = require('node:fs');
const path = require('node:path');
const { shell } = require('electron');
const { createSettingsReader } = require('../tables-backend/settings-reader');

const FLOW_DIR_NAME = 'flowcharts';
const FLOW_EXT = '.flow.json';

const NODE_TYPE_META = {
  terminal: { label: '开始/结束', width: 176, height: 54 },
  action: { label: '行为/动作', width: 210, height: 74 },
  state: { label: '状态/阶段', width: 210, height: 76 },
  condition: { label: '条件分支', width: 210, height: 76 },
  group: { label: '分组/注释', width: 240, height: 92 },
};

function loadDagre() {
  const candidates = [
    process.resourcesPath
      ? path.join(process.resourcesPath, 'xiahua', 'plugins', 'xiahua-flowchart', 'node_modules', '@dagrejs', 'dagre')
      : '',
    path.resolve(__dirname, '..', '..', 'xiahua', 'plugins', 'xiahua-flowchart', 'node_modules', '@dagrejs', 'dagre'),
  ].filter(Boolean);

  for (const cand of candidates) {
    if (fs.existsSync(cand)) {
      return require(cand);
    }
  }
  return null;
}

let cachedDagre = undefined;
function getDagre() {
  if (cachedDagre === undefined) {
    try {
      cachedDagre = loadDagre();
    } catch {
      cachedDagre = null;
    }
  }
  return cachedDagre;
}

function computeDagreLayout(nodes, edges, direction = 'TB') {
  const dagreMod = getDagre();
  const dagre = dagreMod?.default || dagreMod;
  if (!dagre?.graphlib?.Graph) {
    return nodes.map((n, idx) => ({
      ...n,
      position: n.position || {
        x: direction === 'LR' ? 80 + idx * 250 : 220,
        y: direction === 'LR' ? 160 : 60 + idx * 120,
      },
    }));
  }

  const g = new dagre.graphlib.Graph();
  g.setDefaultEdgeLabel(() => ({}));
  g.setGraph({
    rankdir: direction === 'LR' ? 'LR' : 'TB',
    nodesep: 54,
    ranksep: 76,
    marginx: 40,
    marginy: 40,
  });

  for (const node of nodes) {
    const meta = NODE_TYPE_META[node.type] || NODE_TYPE_META.action;
    const descBonus = node.description ? Math.min(36, Math.ceil(String(node.description).length / 20) * 14) : 0;
    g.setNode(node.id, { width: meta.width, height: meta.height + descBonus });
  }
  for (const edge of edges) {
    if (g.hasNode(edge.source) && g.hasNode(edge.target)) {
      g.setEdge(edge.source, edge.target);
    }
  }
  dagre.layout(g);

  return nodes.map((node, idx) => {
    const pos = g.node(node.id);
    if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) {
      return {
        ...node,
        position: node.position || { x: 100 + (idx % 3) * 240, y: 80 + Math.floor(idx / 3) * 130 },
      };
    }
    return {
      ...node,
      position: {
        x: Math.round(pos.x - pos.width / 2),
        y: Math.round(pos.y - pos.height / 2),
      },
    };
  });
}

function normalizeFlowDocument(raw, options = {}) {
  const direction = raw?.direction === 'LR' ? 'LR' : 'TB';
  const title = String(raw?.title || options.fallbackTitle || '未命名流程图').trim() || '未命名流程图';
  const rawNodes = Array.isArray(raw?.nodes) ? raw.nodes : [];
  const seenIds = new Set();
  const nodes = [];

  for (let i = 0; i < rawNodes.length; i++) {
    const item = rawNodes[i];
    if (!item || typeof item !== 'object') continue;
    let id = String(item.id || `n${i + 1}`).trim();
    if (!id) id = `n${i + 1}`;
    while (seenIds.has(id)) id = `${id}_${i + 1}`;
    seenIds.add(id);

    const rawType = String(item.type || 'action').trim();
    const type = Object.prototype.hasOwnProperty.call(NODE_TYPE_META, rawType) ? rawType : 'action';
    const label = String(item.label ?? item?.data?.label ?? id).trim() || id;
    const desc = String(item.description ?? item?.data?.description ?? '').trim();
    const hasCoords =
      item.position &&
      typeof item.position === 'object' &&
      Number.isFinite(Number(item.position.x)) &&
      Number.isFinite(Number(item.position.y));

    nodes.push({
      id,
      type,
      label,
      ...(desc ? { description: desc } : {}),
      ...(hasCoords ? { position: { x: Math.round(Number(item.position.x)), y: Math.round(Number(item.position.y)) } } : {}),
    });
  }

  const rawEdges = Array.isArray(raw?.edges) ? raw.edges : [];
  const edges = [];
  for (let i = 0; i < rawEdges.length; i++) {
    const item = rawEdges[i];
    if (!item || typeof item !== 'object') continue;
    const source = String(item.source || '').trim();
    const target = String(item.target || '').trim();
    if (!source || !target || !seenIds.has(source) || !seenIds.has(target)) continue;
    const id = String(item.id || `e_${source}_${target}_${i + 1}`).trim();
    const label = item.label !== undefined && item.label !== null ? String(item.label).trim() : '';
    edges.push({ id, source, target, ...(label ? { label } : {}) });
  }

  const missingAnyPosition = nodes.some((n) => !n.position);
  const finalNodes =
    options.autoLayout === true || (options.autoLayout !== false && missingAnyPosition)
      ? computeDagreLayout(nodes, edges, direction)
      : nodes.map((n, i) => ({
          ...n,
          position: n.position || { x: 100 + (i % 3) * 240, y: 80 + Math.floor(i / 3) * 130 },
        }));

  return {
    version: 1,
    title,
    direction,
    updatedAt: new Date().toISOString(),
    nodes: finalNodes,
    edges,
  };
}

function createStarterFlowDocument(title = '新玩法流程图') {
  return normalizeFlowDocument(
    {
      title,
      direction: 'TB',
      nodes: [
        { id: 'start', type: 'terminal', label: '流程开始' },
        { id: 'step1', type: 'action', label: '核心玩法阶段', description: '双击节点可编辑标题、类型与规则说明' },
        { id: 'check1', type: 'condition', label: '是否达成条件？' },
        { id: 'end', type: 'terminal', label: '结算完成' },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'step1' },
        { id: 'e2', source: 'step1', target: 'check1' },
        { id: 'e3', source: 'check1', target: 'end', label: '是' },
      ],
    },
    { autoLayout: true },
  );
}

function sanitizeFlowFileName(raw) {
  const input = String(raw || '').trim();
  const base = path
    .basename(input.replace(/\\/g, '/'))
    .replace(/\.flow\.json$/i, '')
    .replace(/\.json$/i, '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 80);
  if (!base) throw new Error('流程图名称不能为空');
  return `${base}${FLOW_EXT}`;
}

function resolveSafeFlowPath(cwd, rawFile) {
  const dir = path.join(path.resolve(cwd), FLOW_DIR_NAME);
  const fileName = sanitizeFlowFileName(rawFile);
  const filePath = path.resolve(dir, fileName);
  const dirPrefix = dir.endsWith(path.sep) ? dir : `${dir}${path.sep}`;
  if (!filePath.toLowerCase().startsWith(dirPrefix.toLowerCase())) {
    throw new Error('拒绝访问 flowcharts 目录之外的文件');
  }
  return { dir, fileName, filePath };
}

// 版本包含真实文件路径，两个工作区即使内容完全相同也不能互相替换。
function flowRevision(filePath, bytes = fs.readFileSync(filePath)) {
  return require('node:crypto').createHash('sha256').update(filePath).update('\0').update(bytes).digest('hex');
}

function atomicWriteJson(filePath, data, expectedRevision) {
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  const encoded = JSON.stringify(data, null, 2);
  try {
    fs.writeFileSync(tmp, encoded, { encoding: 'utf8', flag: 'wx' });
    if (expectedRevision && flowRevision(filePath) !== expectedRevision) {
      throw new Error('流程图在保存期间发生变化，已停止写入。');
    }
    fs.renameSync(tmp, filePath);
    return flowRevision(filePath, encoded);
  } finally {
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
  }
}

function dirExists(p) {
  if (!p) return false;
  try {
    return fs.existsSync(p) && fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function registerFlowchartIpc({ ipcMain, dataDir, getMainWindow }) {
  const fallbackWorkspace = path.join(dataDir, 'workspace');
  let uiSaveSuppressUntil = 0;
  let lastSelfSavedFile = '';

  const sendToRenderer = (channel, payload) => {
    const win = getMainWindow?.();
    if (win && !win.isDestroyed()) {
      win.webContents.send(channel, payload);
    }
  };

  function resolveActiveWorkspaceInfo(settingsSnap) {
    const snap = settingsSnap || settingsReader.read();
    const prof = snap?.activeProfile || {};
    const proj = String(prof.projectFolder || '').trim();
    const excel = String(prof.excelFolder || '').trim();
    if (dirExists(proj)) {
      return { cwd: path.resolve(proj), profileId: prof.id || 'default', profileName: prof.name || '默认环境', source: 'projectFolder' };
    }
    if (dirExists(excel)) {
      return { cwd: path.resolve(excel), profileId: prof.id || 'default', profileName: prof.name || '默认环境', source: 'excelFolder' };
    }
    fs.mkdirSync(fallbackWorkspace, { recursive: true });
    return { cwd: path.resolve(fallbackWorkspace), profileId: prof.id || 'default', profileName: prof.name || '默认环境', source: 'appDataWorkspace' };
  }

  let dirWatcher = null;
  let parentWatcher = null;
  let watchedWorkspaceCwd = '';
  let watchDebounceTimer = null;
  let latestChangedFile = '';

  function closeFlowWatchers() {
    if (watchDebounceTimer) {
      clearTimeout(watchDebounceTimer);
      watchDebounceTimer = null;
    }
    try { dirWatcher?.close(); } catch {}
    try { parentWatcher?.close(); } catch {}
    dirWatcher = null;
    parentWatcher = null;
  }

  function attachFlowDirWatcher(workspaceCwd) {
    const cleanCwd = path.resolve(workspaceCwd);
    const flowDir = path.join(cleanCwd, FLOW_DIR_NAME);
    if (watchedWorkspaceCwd.toLowerCase() === cleanCwd.toLowerCase() && (dirWatcher || parentWatcher)) {
      if (!dirWatcher && dirExists(flowDir)) {
        try { parentWatcher?.close(); } catch {}
        parentWatcher = null;
      } else {
        return;
      }
    }

    closeFlowWatchers();
    watchedWorkspaceCwd = cleanCwd;

    const scheduleEmit = (rawFileName) => {
      const f = String(rawFileName || '').trim();
      if (f && f.includes('.tmp-')) return;
      if (f && f.toLowerCase().endsWith(FLOW_EXT)) {
        latestChangedFile = f;
      }
      if (watchDebounceTimer) clearTimeout(watchDebounceTimer);
      watchDebounceTimer = setTimeout(() => {
        watchDebounceTimer = null;
        const targetFile = latestChangedFile;
        latestChangedFile = '';
        const isSelfUiSave =
          Date.now() < uiSaveSuppressUntil &&
          (!targetFile || targetFile.toLowerCase() === lastSelfSavedFile.toLowerCase());
        if (isSelfUiSave) return;
        sendToRenderer('xiahua:flowchart:changed', {
          type: 'disk-change',
          cwd: cleanCwd,
          file: targetFile || '',
          source: 'external',
          at: Date.now(),
        });
      }, 160);
    };

    if (dirExists(flowDir)) {
      try {
        dirWatcher = fs.watch(flowDir, { persistent: false }, (_evt, filename) => {
          scheduleEmit(filename);
        });
        dirWatcher.on('error', () => {});
      } catch {
        dirWatcher = null;
      }
    } else if (dirExists(cleanCwd)) {
      // 当 flowcharts 子目录尚未创建时，监听工作区根目录，一旦 AI 首次创建 flowcharts/ 立刻接管子目录监听并推送更新！
      try {
        parentWatcher = fs.watch(cleanCwd, { persistent: false }, () => {
          if (dirExists(flowDir)) {
            attachFlowDirWatcher(cleanCwd);
            setTimeout(() => {
              let newestFile = '';
              try {
                const list = listFlows(cleanCwd).files;
                newestFile = list[0]?.file || '';
              } catch {}
              if (newestFile) {
                sendToRenderer('xiahua:flowchart:changed', {
                  type: 'disk-change',
                  cwd: cleanCwd,
                  file: newestFile,
                  source: 'external',
                  at: Date.now(),
                });
              }
            }, 180);
          }
        });
        parentWatcher.on('error', () => {});
      } catch {
        parentWatcher = null;
      }
    }
  }

  // 表格偏好也写入同一个设置文件，只有工作区或分支标签确实变化才通知页面。
  let workspaceSignature;
  const settingsReader = createSettingsReader(dataDir, (nextSnap) => {
    const info = resolveActiveWorkspaceInfo(nextSnap);
    const signature = JSON.stringify(info);
    if (signature === workspaceSignature) return;
    workspaceSignature = signature;
    attachFlowDirWatcher(info.cwd);
    sendToRenderer('xiahua:flowchart:workspace-updated', info);
  });
  settingsReader.startWatch();
  const initialWorkspace = resolveActiveWorkspaceInfo();
  workspaceSignature = JSON.stringify(initialWorkspace);
  attachFlowDirWatcher(initialWorkspace.cwd);

  function requireWorkspace(cwd) {
    if (!cwd || !dirExists(cwd)) throw new Error('原工作区已不可用，请确认目录后再操作。');
    return path.resolve(cwd);
  }

  function listFlows(rawCwd) {
    const useCwd = rawCwd ? requireWorkspace(rawCwd) : resolveActiveWorkspaceInfo().cwd;
    attachFlowDirWatcher(useCwd);
    const dir = path.join(useCwd, FLOW_DIR_NAME);
    if (!dirExists(dir)) {
      return { cwd: useCwd, dir, files: [] };
    }
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    const files = [];
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith(FLOW_EXT)) continue;
      const full = path.join(dir, entry.name);
      try {
        const st = fs.statSync(full);
        const raw = JSON.parse(fs.readFileSync(full, 'utf8'));
        files.push({
          file: entry.name,
          title: String(raw?.title || entry.name.replace(/\.flow\.json$/i, '')),
          direction: raw?.direction === 'LR' ? 'LR' : 'TB',
          nodeCount: Array.isArray(raw?.nodes) ? raw.nodes.length : 0,
          edgeCount: Array.isArray(raw?.edges) ? raw.edges.length : 0,
          updatedAt: String(raw?.updatedAt || new Date(st.mtimeMs).toISOString()),
          mtimeMs: st.mtimeMs,
        });
      } catch {
        files.push({
          file: entry.name,
          title: entry.name.replace(/\.flow\.json$/i, ''),
          direction: 'TB',
          nodeCount: 0,
          edgeCount: 0,
          updatedAt: '',
          mtimeMs: 0,
        });
      }
    }
    files.sort((a, b) => b.mtimeMs - a.mtimeMs || a.file.localeCompare(b.file, 'zh-CN'));
    return { cwd: useCwd, dir, files };
  }

  ipcMain.handle('xiahua:flowchart:get-workspace', () => {
    const info = resolveActiveWorkspaceInfo();
    attachFlowDirWatcher(info.cwd);
    return { ok: true, ...info };
  });

  ipcMain.handle('xiahua:flowchart:list', (_e, payload) => {
    try {
      const res = listFlows(payload?.cwd);
      return { ok: true, ...res };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle('xiahua:flowchart:read', (_e, payload) => {
    try {
      const useCwd = requireWorkspace(payload?.cwd);
      const { fileName, filePath } = resolveSafeFlowPath(useCwd, payload?.file);
      if (!fs.existsSync(filePath)) {
        return { ok: false, error: `找不到流程图文件：${fileName}` };
      }
      const st = fs.statSync(filePath);
      const bytes = fs.readFileSync(filePath);
      const parsed = JSON.parse(bytes.toString('utf8'));
      const doc = normalizeFlowDocument(parsed, {
        fallbackTitle: fileName.replace(/\.flow\.json$/i, ''),
        autoLayout: false,
      });
      return { ok: true, cwd: useCwd, file: fileName, filePath, mtimeMs: st.mtimeMs, revision: flowRevision(filePath, bytes), doc };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle('xiahua:flowchart:save', (_e, payload) => {
    try {
      const useCwd = requireWorkspace(payload?.cwd);
      const { dir, fileName, filePath } = resolveSafeFlowPath(useCwd, payload?.file);
      if (!payload?.expectedRevision || !fs.existsSync(filePath)) {
        throw new Error('缺少原流程图或读取版本，无法安全保存。');
      }
      const doc = normalizeFlowDocument(payload?.doc, {
        fallbackTitle: fileName.replace(/\.flow\.json$/i, ''),
        autoLayout: payload?.autoLayout === true,
      });
      lastSelfSavedFile = fileName;
      uiSaveSuppressUntil = Date.now() + 900;
      const revision = atomicWriteJson(filePath, doc, payload.expectedRevision);
      attachFlowDirWatcher(useCwd);
      const st = fs.statSync(filePath);
      return { ok: true, cwd: useCwd, file: fileName, filePath, mtimeMs: st.mtimeMs, revision, doc };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle('xiahua:flowchart:create', (_e, payload) => {
    try {
      const useCwd = requireWorkspace(payload?.cwd);
      const { dir, fileName, filePath } = resolveSafeFlowPath(useCwd, payload?.name);
      fs.mkdirSync(dir, { recursive: true });
      if (fs.existsSync(filePath)) {
        return { ok: false, error: `已存在同名流程图：${fileName}` };
      }
      const doc = createStarterFlowDocument(payload?.title || fileName.replace(/\.flow\.json$/i, ''));
      lastSelfSavedFile = fileName;
      uiSaveSuppressUntil = Date.now() + 900;
      atomicWriteJson(filePath, doc);
      attachFlowDirWatcher(useCwd);
      const st = fs.statSync(filePath);
      return { ok: true, cwd: useCwd, file: fileName, filePath, mtimeMs: st.mtimeMs, doc };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle('xiahua:flowchart:rename', (_e, payload) => {
    try {
      const useCwd = requireWorkspace(payload?.cwd);
      const oldTarget = resolveSafeFlowPath(useCwd, payload?.file);
      const newTarget = resolveSafeFlowPath(useCwd, payload?.newName);
      if (!fs.existsSync(oldTarget.filePath)) {
        return { ok: false, error: `原流程图不存在：${oldTarget.fileName}` };
      }
      if (oldTarget.filePath.toLowerCase() !== newTarget.filePath.toLowerCase() && fs.existsSync(newTarget.filePath)) {
        return { ok: false, error: `目标名称已存在：${newTarget.fileName}` };
      }
      const parsed = JSON.parse(fs.readFileSync(oldTarget.filePath, 'utf8'));
      const doc = normalizeFlowDocument(
        { ...parsed, title: newTarget.fileName.replace(/\.flow\.json$/i, '') },
        { autoLayout: false },
      );
      lastSelfSavedFile = newTarget.fileName;
      uiSaveSuppressUntil = Date.now() + 900;
      atomicWriteJson(newTarget.filePath, doc);
      if (oldTarget.filePath.toLowerCase() !== newTarget.filePath.toLowerCase()) {
        fs.rmSync(oldTarget.filePath, { force: true });
      }
      return { ok: true, cwd: useCwd, file: newTarget.fileName, filePath: newTarget.filePath, doc };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle('xiahua:flowchart:delete', (_e, payload) => {
    try {
      const useCwd = requireWorkspace(payload?.cwd);
      const { fileName, filePath } = resolveSafeFlowPath(useCwd, payload?.file);
      lastSelfSavedFile = fileName;
      uiSaveSuppressUntil = Date.now() + 900;
      if (fs.existsSync(filePath)) {
        fs.rmSync(filePath, { force: true });
      }
      return { ok: true, cwd: useCwd, file: fileName };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle('xiahua:flowchart:reveal-dir', async (_e, payload) => {
    try {
      const useCwd = requireWorkspace(payload?.cwd);
      const dir = path.join(useCwd, FLOW_DIR_NAME);
      fs.mkdirSync(dir, { recursive: true });
      await shell.openPath(dir);
      return { ok: true, dir };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  return {
    dispose() {
      closeFlowWatchers();
      settingsReader.dispose();
    },
  };
}

module.exports = { registerFlowchartIpc };
