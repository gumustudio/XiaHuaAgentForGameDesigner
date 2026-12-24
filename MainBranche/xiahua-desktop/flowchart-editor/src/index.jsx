/* global window, document, navigator, localStorage */
/**
 * 虾滑 V2 独立流程图工作台（与 Univer 独立表格工作台、独立浏览器同级挂载）。
 *
 * 1:1 对齐 DeepSeek Harness 极简视觉规范：
 * 1. 无打开页签时隐藏顶栏，展示 920px 居中极简主页（标题 + ⓘ 说明 + 新建按钮 + 无框流程图文件列表）；
 * 2. 页签与磁盘文件解耦：每个打开的流程图以无框胶囊页签呈现，支持点击 × / 中键 / Ctrl+W 仅关闭页签（绝不误删磁盘文件）；
 * 3. 双通道实时热刷新（宿主 SSE AI 事件 + Node fs.watch 磁盘监听）：AI 生成或修改流程图时自动打开/热刷新，
 *    在后台时点亮顶栏小绿点提醒；存在未保存修改时自动弹出冲突保护条。
 */
import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  Controls,
  MiniMap,
  MarkerType,
  addEdge,
  applyNodeChanges,
  applyEdgeChanges,
  useReactFlow,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import '../../../xiahua/plugins/xiahua-flowchart/src/flowchart.css';
import './standalone-overrides.css';
import { computeDagreLayout, exportToMermaid, NODE_TYPE_META } from '../../../xiahua/plugins/xiahua-flowchart/schema.ts';
import { flowNodeTypes } from '../../../xiahua/plugins/xiahua-flowchart/src/flow-nodes.jsx';
import { exportFlowchartPng } from '../../../xiahua/plugins/xiahua-flowchart/src/export-image.js';

const OPEN_TABS_STORAGE_PREFIX = 'xiahua.flowchart.openTabs.v1.';

function storageKeyForCwd(cwd) {
  return `${OPEN_TABS_STORAGE_PREFIX}${String(cwd || '').trim().replace(/\//g, '\\').toLowerCase()}`;
}

function readStoredOpenTabs(cwd) {
  if (!cwd) return [];
  try {
    const raw = localStorage.getItem(storageKeyForCwd(cwd));
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string' && x.trim()) : [];
  } catch {
    return [];
  }
}

function writeStoredOpenTabs(cwd, list) {
  if (!cwd) return;
  try {
    localStorage.setItem(storageKeyForCwd(cwd), JSON.stringify(list));
  } catch {
    // ignore storage quota errors
  }
}

function formatRelativeTime(isoOrMs) {
  const ts = typeof isoOrMs === 'number' ? isoOrMs : Date.parse(String(isoOrMs || ''));
  if (!Number.isFinite(ts) || ts <= 0) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return '刚刚';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`;
  if (diffSec < 86400 * 7) return `${Math.floor(diffSec / 86400)} 天前`;
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

/* ─── 1:1 DSH 原生 1px non-scaling-stroke 图标集 ─────────────────────────── */

function FlowchartSvgIcon({ size = 15, className }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.05" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <rect vectorEffect="non-scaling-stroke" x="5.75" y="1.75" width="4.5" height="3.2" rx="0.9" />
      <rect vectorEffect="non-scaling-stroke" x="1.75" y="10.8" width="4.5" height="3.2" rx="0.9" />
      <rect vectorEffect="non-scaling-stroke" x="9.75" y="10.8" width="4.5" height="3.2" rx="0.9" />
      <path vectorEffect="non-scaling-stroke" d="M8 4.95V7.9M4 10.8V9.05A1.15 1.15 0 0 1 5.15 7.9h5.7A1.15 1.15 0 0 1 12 9.05V10.8" />
    </svg>
  );
}

function PlusIcon({ size = 14 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" strokeWidth="1.2" aria-hidden="true">
      <path vectorEffect="non-scaling-stroke" d="M8 2.5V13.5M2.5 8H13.5" stroke="currentColor" strokeLinecap="round" />
    </svg>
  );
}

function CloseIcon({ size = 11 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" strokeWidth="1.2" aria-hidden="true">
      <path vectorEffect="non-scaling-stroke" d="M3.5 3.5L12.5 12.5M12.5 3.5L3.5 12.5" stroke="currentColor" strokeLinecap="round" />
    </svg>
  );
}

function InfoIcon({ size = 14 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" strokeWidth="1" aria-hidden="true">
      <circle vectorEffect="non-scaling-stroke" cx="8" cy="8" r="6.5" stroke="currentColor" />
      <path vectorEffect="non-scaling-stroke" d="M8 7V11M8 4.5V5.5" stroke="currentColor" strokeLinecap="round" />
    </svg>
  );
}

function FolderIcon({ size = 15 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" strokeWidth="1" aria-hidden="true">
      <path vectorEffect="non-scaling-stroke" d="M12.4 13.6H2.05A1 1 0 0 1 1.05 12.6V3.4A1 1 0 0 1 2.05 2.4H4.77c.24 0 .48.09.66.25l1.51 1.34c.18.16.42.25.66.25H12.4a1 1 0 0 1 1 1v1.93" stroke="currentColor" />
      <path vectorEffect="non-scaling-stroke" d="M2.56 7.94c.12-.44.51-.75.97-.75h10.12a1 1 0 0 1 .97 1.26l-1.18 4.4a1 1 0 0 1-.97.75H2.35a1 1 0 0 1-.97-1.26l1.18-4.4Z" stroke="currentColor" />
    </svg>
  );
}

function SaveIcon({ size = 14 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.05" strokeLinejoin="round" aria-hidden="true">
      <path vectorEffect="non-scaling-stroke" d="M2.5 1.5h8l3 3v9a1 1 0 0 1-1 1h-10a1 1 0 0 1-1-1v-11a1 1 0 0 1 1-1Z" />
      <path vectorEffect="non-scaling-stroke" d="M4.5 1.5v4h6v-4M4.5 14.5v-5.5h7v5.5" />
    </svg>
  );
}

function ChevronDownIcon({ size = 12 }) {
  return (
    <svg width={size} height={size} viewBox="1 1 14 14" fill="none" strokeWidth="1" aria-hidden="true">
      <path vectorEffect="non-scaling-stroke" d="M4 6L7.29 9.29a1 1 0 0 0 1.42 0L12 6" stroke="currentColor" strokeLinecap="round" />
    </svg>
  );
}

function MoreIcon({ size = 15 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <circle cx="3.2" cy="8" r="1.15" />
      <circle cx="8" cy="8" r="1.15" />
      <circle cx="12.8" cy="8" r="1.15" />
    </svg>
  );
}

function RenameIcon({ size = 13.5 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.05" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path vectorEffect="non-scaling-stroke" d="M11.2 2.4l2.4 2.4-7.9 7.9H3.3v-2.4l7.9-7.9Z" />
    </svg>
  );
}

function TrashIcon({ size = 13.5 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.05" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path vectorEffect="non-scaling-stroke" d="M2.5 4.2h11M6 4.2V2.6a.6.6 0 0 1 .6-.6h2.8a.6.6 0 0 1 .6.6v1.6M4 4.2l.6 8.8a1 1 0 0 0 1 .9h4.8a1 1 0 0 0 1-.9l.6-8.8" />
    </svg>
  );
}

function FilesListIcon({ size = 14 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.05" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path vectorEffect="non-scaling-stroke" d="M2.5 4h11M2.5 8h11M2.5 12h7.5" />
    </svg>
  );
}

function docToRfNodes(doc) {
  const dir = doc?.direction || 'TB';
  return (doc?.nodes || []).map((n) => ({
    id: n.id,
    type: n.type || 'action',
    position: n.position || { x: 40, y: 40 },
    data: {
      label: n.label || n.id,
      description: n.description || '',
      direction: dir,
    },
  }));
}

function docToRfEdges(doc) {
  return (doc?.edges || []).map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    label: e.label || '',
    type: 'smoothstep',
    markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 },
  }));
}

function rfToDoc(title, direction, rfNodes, rfEdges) {
  return {
    version: 1,
    title: title || '未命名流程图',
    direction: direction === 'LR' ? 'LR' : 'TB',
    updatedAt: new Date().toISOString(),
    nodes: rfNodes.map((n) => ({
      id: n.id,
      type: n.type || 'action',
      label: n.data?.label || n.id,
      ...(n.data?.description ? { description: n.data.description } : {}),
      position: {
        x: Math.round(n.position?.x || 0),
        y: Math.round(n.position?.y || 0),
      },
    })),
    edges: rfEdges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      ...(e.label ? { label: String(e.label) } : {}),
    })),
  };
}

function FitViewTrigger({ fitToken }) {
  const rf = useReactFlow();
  useEffect(() => {
    if (!fitToken) return undefined;
    const timer = setTimeout(() => {
      try {
        rf.fitView({ padding: 0.2, duration: 200 });
      } catch {
        // ignore
      }
    }, 65);
    return () => clearTimeout(timer);
  }, [fitToken, rf]);
  return null;
}

function StandaloneFlowchartApp({ api, controllerRef, isVisibleFn, isDarkInit, onUnreadUpdateChange, showHostToast }) {
  const [workspace, setWorkspace] = useState({ cwd: '', profileName: '默认环境' });
  const [files, setFiles] = useState([]);
  const [openTabs, setOpenTabs] = useState([]); // 当前打开的页签文件名列表（与磁盘全部文件解耦）
  const [activeFile, setActiveFile] = useState('');
  const [title, setTitle] = useState('');
  const [direction, setDirection] = useState('TB');
  const [nodes, setNodes] = useState([]);
  const [edges, setEdges] = useState([]);
  const [dirty, setDirty] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [fitToken, setFitToken] = useState(0);
  const [toast, setToast] = useState('');
  const [isDark, setIsDark] = useState(Boolean(isDarkInit));
  const [unreadFiles, setUnreadFiles] = useState(() => new Set());
  const [pendingConflict, setPendingConflict] = useState(null); // { file, cwd }

  const [filesMenuOpen, setFilesMenuOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [editNode, setEditNode] = useState(null);
  const [editEdge, setEditEdge] = useState(null);
  const [fileModal, setFileModal] = useState(null); // { mode: 'create' | 'rename', value, targetFile? }

  const toastTimerRef = useRef(null);
  const filesMenuWrapRef = useRef(null);
  const moreMenuWrapRef = useRef(null);
  const cwdRef = useRef('');
  const profileNameRef = useRef('默认环境');
  const activeFileRef = useRef('');
  const openTabsRef = useRef([]);
  const dirtyRef = useRef(false);
  const filesRef = useRef([]);
  const nodesRef = useRef([]);
  const edgesRef = useRef([]);
  const unreadFilesRef = useRef(unreadFiles);
  const lastHandledSigRef = useRef('');
  const documentRef = useRef(null);
  const loadId = useRef(0);
  const editEpoch = useRef(0);
  const savingRef = useRef(false);
  const [pendingWorkspace, setPendingWorkspace] = useState(null);
  const markDirty = useCallback(() => {
    editEpoch.current++;
    dirtyRef.current = true;
    setDirty(true);
  }, []);

  cwdRef.current = workspace.cwd;
  profileNameRef.current = workspace.profileName;
  activeFileRef.current = activeFile;
  openTabsRef.current = openTabs;
  dirtyRef.current = dirty;
  filesRef.current = files;
  nodesRef.current = nodes;
  edgesRef.current = edges;
  unreadFilesRef.current = unreadFiles;

  const filesByName = useMemo(() => {
    const map = new Map();
    for (const f of files) map.set(f.file, f);
    return map;
  }, [files]);

  const openTabsSet = useMemo(() => new Set(openTabs), [openTabs]);

  const showToast = useCallback((msg) => {
    setToast(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(''), 2200);
  }, []);

  const updateOpenTabs = useCallback((nextTabs, targetCwd) => {
    const useCwd = targetCwd || cwdRef.current;
    const dedup = [];
    const seen = new Set();
    for (const name of nextTabs) {
      if (typeof name === 'string' && name.trim() && !seen.has(name)) {
        seen.add(name);
        dedup.push(name);
      }
    }
    openTabsRef.current = dedup;
    setOpenTabs(dedup);
    if (useCwd) writeStoredOpenTabs(useCwd, dedup);
    return dedup;
  }, []);

  const clearCanvasState = useCallback(() => {
    ++loadId.current;
    documentRef.current = null;
    activeFileRef.current = '';
    dirtyRef.current = false;
    setActiveFile('');
    setTitle('');
    setNodes([]);
    setEdges([]);
    setDirty(false);
    setPendingConflict(null);
    setMoreMenuOpen(false);
  }, []);

  // 点击空白处自动收起下拉菜单
  useEffect(() => {
    if (!filesMenuOpen && !moreMenuOpen) return undefined;
    const onPointerDown = (e) => {
      if (filesMenuOpen && filesMenuWrapRef.current && !filesMenuWrapRef.current.contains(e.target)) {
        setFilesMenuOpen(false);
      }
      if (moreMenuOpen && moreMenuWrapRef.current && !moreMenuWrapRef.current.contains(e.target)) {
        setMoreMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [filesMenuOpen, moreMenuOpen]);

  const loadFile = useCallback(async (fileName, targetCwd, opts = {}) => {
    const useCwd = targetCwd || cwdRef.current;
    if (!useCwd || !fileName || savingRef.current) return false;
    const request = ++loadId.current;
    const epoch = editEpoch.current;
    if (!opts.silent) setLoading(true);
    try {
      const res = await api.flowchart.read({ cwd: useCwd, file: fileName });
      if (!res?.ok) throw new Error(res?.error || '读取流程图失败');
      if (request !== loadId.current || epoch !== editEpoch.current || cwdRef.current !== useCwd || savingRef.current) return false;
      documentRef.current = { file: res.file, cwd: res.cwd, revision: res.revision };
      const doc = res.doc;
      if (!openTabsRef.current.includes(res.file)) {
        updateOpenTabs([...openTabsRef.current, res.file], useCwd);
      }
      activeFileRef.current = res.file;
      dirtyRef.current = false;
      setActiveFile(res.file);
      setTitle(doc.title || res.file.replace(/\.flow\.json$/i, ''));
      setDirection(doc.direction || 'TB');
      setNodes(docToRfNodes(doc));
      setEdges(docToRfEdges(doc));
      setDirty(false);
      setPendingConflict(null);
      setFitToken((n) => n + 1);
      if (isVisibleFn()) {
        setUnreadFiles((prev) => {
          if (!prev.has(res.file)) return prev;
          const next = new Set(prev);
          next.delete(res.file);
          onUnreadUpdateChange?.(next.size, '');
          return next;
        });
      }
      return true;
    } catch (err) {
      showToast(err instanceof Error ? err.message : '加载流程图失败');
      return false;
    } finally {
      if (!opts.silent) setLoading(false);
    }
  }, [api, isVisibleFn, onUnreadUpdateChange, showToast, updateOpenTabs]);

  const refreshList = useCallback(async (preferredFile, overrideCwd, opts = {}) => {
    const useCwd = overrideCwd || cwdRef.current;
    if (!useCwd) return;
    const isWorkspaceSwitch = Boolean(opts.workspaceSwitch);
    const epoch = editEpoch.current;
    try {
      const res = await api.flowchart.list({ cwd: useCwd });
      if (!res?.ok) throw new Error(res?.error || '读取流程图列表失败');
      if (useCwd !== cwdRef.current || epoch !== editEpoch.current) return;
      const list = Array.isArray(res.files) ? res.files : [];
      const validSet = new Set(list.map((f) => f.file));
      filesRef.current = list;
      setFiles(list);

      const baseOpen = isWorkspaceSwitch ? readStoredOpenTabs(useCwd) : openTabsRef.current;
      let nextTabs = baseOpen.filter((name) => validSet.has(name));

      // 若指定打开某个文件（如新建 / AI 更新 / 点击打开），自动加入页签并激活
      if (preferredFile && validSet.has(preferredFile) && !nextTabs.includes(preferredFile)) {
        nextTabs = [...nextTabs, preferredFile];
      }
      nextTabs = updateOpenTabs(nextTabs, useCwd);

      let pick = '';
      if (preferredFile && nextTabs.includes(preferredFile)) {
        pick = preferredFile;
      } else if (!isWorkspaceSwitch && activeFileRef.current && nextTabs.includes(activeFileRef.current)) {
        pick = activeFileRef.current;
      } else if (nextTabs.length > 0) {
        pick = nextTabs[0];
      }

      if (pick) {
        if (!opts.skipLoadActive || pick !== activeFileRef.current) {
          await loadFile(pick, useCwd, { silent: Boolean(opts.silent) });
        }
      } else {
        clearCanvasState();
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '刷新流程图列表失败');
    }
  }, [api, clearCanvasState, loadFile, showToast, updateOpenTabs]);

  // 初始化当前分支工作区与流程图列表（恢复上次未关闭的页签；若无则展示极简主页列表）
  useEffect(() => {
    let alive = true;
    (async () => {
      const ws = await api.flowchart.getWorkspace();
      if (!alive || !ws?.ok) return;
      setWorkspace({ cwd: ws.cwd, profileName: ws.profileName || '默认环境' });
      cwdRef.current = ws.cwd;
      await refreshList(undefined, ws.cwd, { workspaceSwitch: true });
    })();
    return () => { alive = false; };
  }, [api, refreshList]);

  // 在旧工作区保存或明确放弃草稿之前，不能把活跃文件重新绑定到新分支。
  useEffect(() => {
    if (!api?.flowchart?.onWorkspaceUpdated) return undefined;
    return api.flowchart.onWorkspaceUpdated((info) => {
      if (!info?.cwd) return;
      if (info.cwd === cwdRef.current) {
        setPendingWorkspace(null);
        setWorkspace(prev => ({ ...prev, profileName: info.profileName || '默认环境' }));
        return;
      }
      setPendingWorkspace(info);
      if (dirtyRef.current || savingRef.current) showToast('请先保存或关闭当前草稿，再进入新工作区');
    });
  }, [api, showToast]);

  useEffect(() => {
    if (!pendingWorkspace || dirty || saving || dirtyRef.current) return;
    const { cwd, profileName } = pendingWorkspace;
    setPendingWorkspace(null);
    setWorkspace({ cwd, profileName });
    cwdRef.current = cwd;
    clearCanvasState();
    setFilesMenuOpen(false);
    setFileModal(null);
    void refreshList(undefined, cwd, { workspaceSwitch: true });
  }, [pendingWorkspace, dirty, saving, clearCanvasState, refreshList]);

  // 统一处理来自 AI 工具 SSE 或磁盘 fs.watch 的实时变更
  const handleExternalChange = useCallback(async (evt) => {
    if (!evt) return;
    const evtCwd = evt.cwd && typeof evt.cwd === 'string' ? evt.cwd : cwdRef.current;
    const evtFile = typeof evt.file === 'string' ? evt.file.trim() : '';
    const sig = `${evt.type || 'chg'}:${evtCwd}:${evtFile}:${evt.updatedAt || Math.floor((evt.at || Date.now()) / 400)}`;
    if (sig === lastHandledSigRef.current) return;
    lastHandledSigRef.current = sig;

    // 其他会话发来的事件不能改变当前编辑器的工作区、页签和监听目录。
    if (!cwdRef.current || evtCwd.toLowerCase() !== cwdRef.current.toLowerCase() || savingRef.current) return;
    if (evt.type === 'deleted') {
      if (dirtyRef.current) {
        showToast('磁盘文件有变动，保留当前草稿');
        return;
      }
      await refreshList(undefined, evtCwd, { silent: true, skipLoadActive: true });
      return;
    }

    const visibleNow = Boolean(isVisibleFn());
    let targetFile = evtFile;

    const listRes = await api.flowchart.list({ cwd: evtCwd });
    if (evtCwd !== cwdRef.current || savingRef.current) return;
    const list = listRes?.ok && Array.isArray(listRes.files) ? listRes.files : [];
    const validSet = new Set(list.map((f) => f.file));
    filesRef.current = list;
    setFiles(list);

    if (!targetFile && list.length > 0) {
      targetFile = list[0].file;
    }

    // 同步裁剪失效页签，并自动打开 AI 新生成/修改的目标流程图页签
    const baseOpen = openTabsRef.current;
    const nextTabs = baseOpen.filter((name) => validSet.has(name));
    if (targetFile && validSet.has(targetFile) && !nextTabs.includes(targetFile)) {
      nextTabs.push(targetFile);
    }
    updateOpenTabs(nextTabs, evtCwd);

    // 若用户当前不在流程图独立页面，点亮顶栏流程图图标的小绿点
    if (!visibleNow && targetFile) {
      setUnreadFiles((prev) => {
        const next = new Set(prev);
        next.add(targetFile);
        onUnreadUpdateChange?.(next.size, targetFile);
        return next;
      });
    }

    if (!targetFile || !validSet.has(targetFile)) return;

    // 若当前画布存在未保存的手工修改，绝不静默冲掉手头编辑，弹出冲突提示条由策划决定
    if (dirtyRef.current && activeFileRef.current) {
      setPendingConflict({ file: targetFile, cwd: evtCwd });
      if (visibleNow) {
        showToast(`AI 已更新流程图「${targetFile}」，请选择是否加载最新内容`);
      }
      return;
    }

    // 无未保存修改：后台或前台均立即热刷新渲染到最新流程图
    await loadFile(targetFile, evtCwd, { silent: true });
    if (visibleNow && evt.source === 'ai') {
      showToast(`已实时同步 AI 更新的流程图：${targetFile}`);
    }
  }, [api, isVisibleFn, loadFile, onUnreadUpdateChange, refreshList, showToast, updateOpenTabs]);

  useEffect(() => {
    if (!api?.flowchart?.onChanged) return undefined;
    return api.flowchart.onChanged((evt) => {
      void handleExternalChange(evt);
    });
  }, [api, handleExternalChange]);

  const handleSave = useCallback(async () => {
    const origin = documentRef.current;
    if (!origin || !activeFile || savingRef.current || origin.file !== activeFile || origin.cwd !== workspace.cwd) return;
    const epoch = editEpoch.current;
    savingRef.current = true;
    setSaving(true);
    try {
      const doc = rfToDoc(title, direction, nodes, edges);
      const res = await api.flowchart.save({
        cwd: origin.cwd,
        file: origin.file,
        expectedRevision: origin.revision,
        doc,
        autoLayout: false,
      });
      if (!res?.ok) throw new Error(res?.error || '保存失败');
      origin.revision = res.revision;
      if (epoch !== editEpoch.current) {
        showToast('后续修改尚未保存');
        return;
      }
      dirtyRef.current = false;
      setDirty(false);
      setPendingConflict(null);
      await refreshList(activeFile, workspace.cwd, { skipLoadActive: true, silent: true });
      showToast(`已保存 ${activeFile}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '保存失败');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [api, workspace.cwd, activeFile, saving, title, direction, nodes, edges, refreshList, showToast]);

  // 仅关闭页签（绝不删除磁盘上的 .flow.json 文件）
  const handleCloseTab = useCallback((targetFile, e) => {
    e?.stopPropagation?.();
    if (!targetFile || savingRef.current) return;
    const isClosingActive = targetFile === activeFileRef.current;
    if (isClosingActive && dirtyRef.current) {
      if (!window.confirm(`当前流程图「${targetFile}」有未保存的修改，确定关闭页签并放弃修改吗？`)) {
        return;
      }
    }
    const idx = openTabsRef.current.indexOf(targetFile);
    if (idx < 0) return;
    const nextTabs = openTabsRef.current.filter((f) => f !== targetFile);
    updateOpenTabs(nextTabs, cwdRef.current);
    setMoreMenuOpen(false);

    if (isClosingActive) {
      if (nextTabs.length > 0) {
        const nextPick = nextTabs[Math.min(idx, nextTabs.length - 1)];
        void loadFile(nextPick, cwdRef.current);
      } else {
        clearCanvasState();
      }
    }
  }, [clearCanvasState, loadFile, updateOpenTabs]);

  // 快捷键（仅在流程图页面激活可见时响应）：Ctrl+S 保存、Ctrl+W 关闭当前页签、Esc 关闭弹层
  useEffect(() => {
    const onKeyDown = (e) => {
      if (!isVisibleFn()) return;
      if (e.key === 'Escape') {
        setFilesMenuOpen(false);
        setMoreMenuOpen(false);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
        const k = String(e.key || '').toLowerCase();
        if (k === 's' && activeFileRef.current) {
          e.preventDefault();
          void handleSave();
        } else if (k === 'w' && activeFileRef.current) {
          e.preventDefault();
          handleCloseTab(activeFileRef.current);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleCloseTab, handleSave, isVisibleFn]);

  // 同步更新暴露给外层 Electron app.js 的控制句柄（全部通过最新 Ref 读取）
  controllerRef.current = {
    setDarkMode(dark) {
      setIsDark(Boolean(dark));
    },
    setVisible(vis) {
      if (vis) {
        setUnreadFiles(new Set());
        onUnreadUpdateChange?.(0, '');
        if (activeFileRef.current) {
          setFitToken((n) => n + 1);
        }
      } else {
        setFilesMenuOpen(false);
        setMoreMenuOpen(false);
      }
    },
    openFile(fileName, targetCwd) {
      if (dirtyRef.current || savingRef.current) return showToast('请先保存当前流程图');
      if (targetCwd && targetCwd !== cwdRef.current) return showToast('该流程图属于其他工作区，请先切换分支');
      const clean = typeof fileName === 'string' ? fileName.trim() : '';
      if (clean) {
        return refreshList(clean, targetCwd || cwdRef.current);
      }
      return refreshList(undefined, targetCwd || cwdRef.current);
    },
    closeTab(fileName) {
      handleCloseTab(fileName || activeFileRef.current);
    },
    handleExternalEvent(evt) {
      return handleExternalChange(evt);
    },
    getState() {
      return {
        cwd: cwdRef.current,
        profileName: profileNameRef.current,
        activeFile: activeFileRef.current,
        openTabCount: openTabsRef.current.length,
        openTabs: [...openTabsRef.current],
        fileCount: filesRef.current.length,
        nodeCount: nodesRef.current.length,
        edgeCount: edgesRef.current.length,
        dirty: dirtyRef.current,
        saving: savingRef.current,
        unreadCount: unreadFilesRef.current.size,
      };
    },
  };

  const onNodesChange = useCallback((changes) => {
    setNodes((nds) => applyNodeChanges(changes, nds));
    if (changes.some((c) => c.type !== 'select' && c.type !== 'dimensions')) {
      markDirty();
    }
  }, []);

  const onEdgesChange = useCallback((changes) => {
    setEdges((eds) => applyEdgeChanges(changes, eds));
    if (changes.some((c) => c.type !== 'select')) {
      markDirty();
    }
  }, []);

  const onConnect = useCallback((params) => {
    const newEdge = {
      ...params,
      id: `e_${params.source}_${params.target}_${Date.now().toString(36)}`,
      label: '',
      type: 'smoothstep',
      markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 },
    };
    setEdges((eds) => addEdge(newEdge, eds));
    markDirty();
  }, []);

  const addQuickNode = useCallback((nodeType) => {
    if (!activeFile) {
      showToast('请先新建或打开一张流程图');
      return;
    }
    const meta = NODE_TYPE_META[nodeType] || NODE_TYPE_META.action;
    const id = `${nodeType}_${Date.now().toString(36).slice(-4)}`;
    const offset = (nodes.length % 6) * 34;
    const nextNode = {
      id,
      type: nodeType,
      position: { x: 160 + offset, y: 110 + offset },
      data: {
        label: `新${meta.label}`,
        description: '',
        direction,
      },
    };
    setNodes((prev) => [...prev, nextNode]);
    markDirty();
  }, [activeFile, direction, nodes.length, showToast]);

  const runAutoLayout = useCallback((nextDir) => {
    const targetDir = nextDir || direction;
    const doc = rfToDoc(title, targetDir, nodes, edges);
    const laidOut = computeDagreLayout(doc.nodes, doc.edges, targetDir);
    setDirection(targetDir);
    setNodes(docToRfNodes({ ...doc, direction: targetDir, nodes: laidOut }));
    markDirty();
    setFitToken((n) => n + 1);
    showToast(`已完成 ${targetDir === 'LR' ? '横排 (LR)' : '竖排 (TB)'} 自动排版`);
  }, [direction, title, nodes, edges, showToast]);

  const handleCopyMermaid = useCallback(() => {
    const doc = rfToDoc(title, direction, nodes, edges);
    const code = exportToMermaid(doc);
    try {
      navigator.clipboard?.writeText(code);
      showToast('已复制 Mermaid 代码');
    } catch {
      showHostToast?.('复制失败');
    }
  }, [title, direction, nodes, edges, showHostToast, showToast]);

  const handleExportPng = useCallback(async () => {
    try {
      const doc = rfToDoc(title, direction, nodes, edges);
      await exportFlowchartPng(doc, isDark);
      showToast('已导出 PNG 图片');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '导出图片失败');
    }
  }, [title, direction, nodes, edges, isDark, showToast]);

  const handleOpenFlowFile = (targetFile) => {
    if (!targetFile) return;
    setFilesMenuOpen(false);
    if (targetFile === activeFileRef.current) return;
    if (dirtyRef.current && activeFileRef.current) {
      if (!window.confirm(`当前流程图「${activeFileRef.current}」有未保存的修改，确定放弃并切换吗？`)) {
        return;
      }
    }
    void loadFile(targetFile, workspace.cwd);
  };

  const handleSubmitFileModal = async (e) => {
    e.preventDefault();
    if (!workspace.cwd || !fileModal) return;
    if (dirtyRef.current || savingRef.current) return showToast('请先保存当前流程图');
    const val = fileModal.value.trim();
    if (!val) {
      showToast('请输入流程图名称');
      return;
    }
    try {
      if (fileModal.mode === 'create') {
        const res = await api.flowchart.create({ cwd: workspace.cwd, name: val, title: val });
        if (!res?.ok) throw new Error(res?.error || '新建失败');
        setFileModal(null);
        await refreshList(res.file, workspace.cwd);
        showToast(`已新建 ${res.file}`);
      } else if (fileModal.mode === 'rename') {
        const origFile = fileModal.targetFile || activeFile;
        if (!origFile) return;
        const res = await api.flowchart.rename({ cwd: workspace.cwd, file: origFile, newName: val });
        if (!res?.ok) throw new Error(res?.error || '重命名失败');
        setFileModal(null);
        // 保留原页签顺序替换名称
        if (openTabsRef.current.includes(origFile)) {
          updateOpenTabs(
            openTabsRef.current.map((f) => (f === origFile ? res.file : f)),
            workspace.cwd,
          );
        }
        const wasActive = origFile === activeFileRef.current;
        await refreshList(wasActive ? res.file : undefined, workspace.cwd, {
          skipLoadActive: !wasActive,
        });
        showToast(`已重命名为 ${res.file}`);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '操作失败');
    }
  };

  const handleDeleteFile = async (targetFile, e) => {
    e?.stopPropagation?.();
    const fileToDel = targetFile || activeFile;
    if (!workspace.cwd || !fileToDel) return;
    if (dirtyRef.current || savingRef.current) return showToast('请先保存当前流程图');
    const displayTitle = filesByName.get(fileToDel)?.title || fileToDel.replace(/\.flow\.json$/i, '');
    if (!window.confirm(`确定从磁盘永久删除流程图「${displayTitle}」吗？此操作不可撤销。\n（如果只是暂时不想看，请点击页签上的 × 关闭即可）`)) {
      return;
    }
    try {
      setMoreMenuOpen(false);
      setFilesMenuOpen(false);
      const res = await api.flowchart.delete({ cwd: workspace.cwd, file: fileToDel });
      if (!res?.ok) throw new Error(res?.error || '删除失败');
      if (openTabsRef.current.includes(fileToDel)) {
        updateOpenTabs(openTabsRef.current.filter((f) => f !== fileToDel), workspace.cwd);
      }
      if (activeFileRef.current === fileToDel) {
        clearCanvasState();
      }
      showToast(`已删除 ${displayTitle}`);
      await refreshList(undefined, workspace.cwd);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '删除失败');
    }
  };

  const saveEditNode = (e) => {
    e.preventDefault();
    if (!editNode) return;
    setNodes((prev) =>
      prev.map((n) =>
        n.id === editNode.id
          ? {
              ...n,
              type: editNode.type,
              data: {
                ...n.data,
                label: editNode.label.trim() || n.id,
                description: editNode.description.trim(),
              },
            }
          : n,
      ),
    );
    markDirty();
    setEditNode(null);
  };

  const deleteEditNode = () => {
    if (!editNode) return;
    const targetId = editNode.id;
    setNodes((prev) => prev.filter((n) => n.id !== targetId));
    setEdges((prev) => prev.filter((ed) => ed.source !== targetId && ed.target !== targetId));
    markDirty();
    setEditNode(null);
  };

  const saveEditEdge = (e) => {
    e.preventDefault();
    if (!editEdge) return;
    setEdges((prev) =>
      prev.map((ed) => (ed.id === editEdge.id ? { ...ed, label: editEdge.label.trim() } : ed)),
    );
    markDirty();
    setEditEdge(null);
  };

  const deleteEditEdge = () => {
    if (!editEdge) return;
    setEdges((prev) => prev.filter((ed) => ed.id !== editEdge.id));
    markDirty();
    setEditEdge(null);
  };

  const hasOpenTabs = openTabs.length > 0 && Boolean(activeFile);

  return (
    <div className="xhf-root xhf-standalone" data-xiahua-flowchart="ready">
      {/* AI 外部更新但当前画布有未保存改动时的防冲突提示条 */}
      {pendingConflict ? (
        <div className="xhf-conflict-banner" role="status">
          <span className="xhf-conflict-dot" />
          <span className="xhf-conflict-text">
            AI 已更新流程图「{pendingConflict.file}」，当前画布存在未保存修改：
          </span>
          <div className="xhf-bar-group">
            <button
              type="button"
              className="xhf-btn xhf-btn-primary"
              onClick={() => void loadFile(pendingConflict.file, pendingConflict.cwd)}
            >
              加载最新
            </button>
            <button
              type="button"
              className="xhf-btn"
              onClick={() => setPendingConflict(null)}
            >
              保留当前
            </button>
          </div>
        </div>
      ) : null}

      {/* 顶部已打开页签栏（仅在打开流程图后显示，1:1 对齐 Univer 表格工作台 tabbar） */}
      {hasOpenTabs ? (
        <div className="xhf-standalone-tabbar">
          <div className="xhf-standalone-tabs" role="tablist">
            {openTabs.map((tabFile) => {
              const meta = filesByName.get(tabFile);
              const isAct = tabFile === activeFile;
              const hasUnread = unreadFiles.has(tabFile);
              const showDirty = isAct && dirty;
              const tabTitle = meta?.title || tabFile.replace(/\.flow\.json$/i, '');
              return (
                <div
                  key={tabFile}
                  role="tab"
                  tabIndex={0}
                  aria-selected={isAct ? 'true' : 'false'}
                  className={`xhf-file-tab${isAct ? ' is-active' : ''}`}
                  onClick={() => handleOpenFlowFile(tabFile)}
                  onAuxClick={(e) => {
                    if (e.button === 1) {
                      e.preventDefault();
                      handleCloseTab(tabFile, e);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleOpenFlowFile(tabFile);
                    }
                  }}
                  title={meta ? `${tabTitle}（${meta.nodeCount} 节点 · ${meta.edgeCount} 连线）` : tabTitle}
                >
                  <FlowchartSvgIcon size={14} className="xhf-file-tab-icon" />
                  <span className="xhf-file-tab-label">{tabTitle}</span>
                  {showDirty ? <span className="xhf-dirty-dot" title="有未保存的修改" /> : null}
                  {!showDirty && hasUnread ? <span className="xhf-ai-green-dot" title="AI 已更新此流程图" /> : null}
                  <button
                    type="button"
                    className="xhf-tab-close"
                    data-xhf-tab-close={tabFile}
                    onClick={(e) => handleCloseTab(tabFile, e)}
                    title="关闭页签 (Ctrl+W，不删除文件)"
                    aria-label={`关闭页签 ${tabTitle}`}
                  >
                    <CloseIcon size={11} />
                  </button>
                </div>
              );
            })}
          </div>

          <div className="xhf-standalone-meta">
            <button
              type="button"
              className="xhf-ghost-action"
              onClick={() => setFileModal({ mode: 'create', value: '' })}
              title="新建流程图 (.flow.json)"
            >
              <PlusIcon size={13.5} />
              <span>新建</span>
            </button>

            <div className="xhf-popover-wrap" ref={filesMenuWrapRef}>
              <button
                type="button"
                className={`xhf-ghost-action${filesMenuOpen ? ' is-open' : ''}`}
                onClick={() => {
                  setMoreMenuOpen(false);
                  setFilesMenuOpen((v) => !v);
                }}
                title="查看并切换当前分支全部流程图"
              >
                <FilesListIcon size={13.5} />
                <span>全部</span>
                <ChevronDownIcon size={11.5} />
              </button>

              {filesMenuOpen ? (
                <div className="xhf-dropdown-menu" role="menu">
                  <div className="xhf-dropdown-header">
                    <span>全部流程图 ({files.length})</span>
                    <button
                      type="button"
                      className="xhf-text-action"
                      onClick={() => {
                        setFilesMenuOpen(false);
                        void api.flowchart.revealDir({ cwd: workspace.cwd });
                      }}
                    >
                      打开目录
                    </button>
                  </div>
                  <div className="xhf-dropdown-list">
                    {files.length === 0 ? (
                      <div className="xhf-dropdown-empty">暂无流程图文件</div>
                    ) : (
                      files.map((f) => {
                        const isOpen = openTabsSet.has(f.file);
                        const isAct = f.file === activeFile;
                        const label = f.title || f.file.replace(/\.flow\.json$/i, '');
                        return (
                          <div
                            key={f.file}
                            className={`xhf-dropdown-row${isAct ? ' is-active' : ''}`}
                            onClick={() => handleOpenFlowFile(f.file)}
                            title={`${label}（${f.nodeCount} 节点 · ${f.edgeCount} 连线）`}
                          >
                            <FlowchartSvgIcon size={14} className="xhf-dropdown-icon" />
                            <div className="xhf-dropdown-main">
                              <div className="xhf-dropdown-name">{label}</div>
                              <div className="xhf-dropdown-sub">
                                {f.nodeCount} 节点 · {f.edgeCount} 连线{isOpen ? ' · 已打开' : ''}
                              </div>
                            </div>
                            <div className="xhf-row-actions">
                              <button
                                type="button"
                                className="xhf-row-icon-btn"
                                title="重命名"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setFilesMenuOpen(false);
                                  setFileModal({ mode: 'rename', targetFile: f.file, value: f.file.replace(/\.flow\.json$/i, '') });
                                }}
                              >
                                <RenameIcon size={12.5} />
                              </button>
                              <button
                                type="button"
                                className="xhf-row-icon-btn is-danger"
                                title="永久删除文件"
                                onClick={(e) => void handleDeleteFile(f.file, e)}
                              >
                                <TrashIcon size={12.5} />
                              </button>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {/* 第二行：极简轻量化画布工具栏（仅打开页签后显示） */}
      {hasOpenTabs ? (
        <div className="xhf-standalone-toolbar">
          <div className="xhf-bar-group">
            <button
              type="button"
              className={`xhf-btn-save${dirty && !saving ? ' is-dirty' : ''}`}
              disabled={!dirty || saving}
              onClick={() => void handleSave()}
              title="保存到本地磁盘 (Ctrl+S)"
            >
              <SaveIcon size={13.5} />
              <span>{saving ? '保存中...' : '保存'}</span>
            </button>
            <span className={`xhf-save-status${dirty ? ' is-dirty' : ''}`}>
              {saving ? '正在写入...' : dirty ? '未保存 · Ctrl+S' : '已同步'}
            </span>
            <span className="xhf-divider" />
            {Object.entries(NODE_TYPE_META).map(([typeKey, meta]) => (
              <button
                key={typeKey}
                type="button"
                className="xhf-node-ghost-btn"
                onClick={() => addQuickNode(typeKey)}
                title={`添加「${meta.label}」节点`}
              >
                <span className={`xhf-dot xhf-dot-${typeKey}`} />
                <span>{meta.label}</span>
              </button>
            ))}
          </div>

          <div className="xhf-bar-group">
            <button
              type="button"
              className="xhf-ghost-action"
              onClick={() => runAutoLayout(direction)}
              title="使用 dagre 一键无重叠自动排版"
            >
              自动排版
            </button>
            <button
              type="button"
              className="xhf-ghost-action"
              onClick={() => runAutoLayout(direction === 'TB' ? 'LR' : 'TB')}
              title="切换竖排 (TB) / 横排 (LR) 并重排"
            >
              {direction === 'TB' ? '竖排 TB' : '横排 LR'}
            </button>
            <button
              type="button"
              className="xhf-ghost-action"
              onClick={handleCopyMermaid}
              title="复制标准 Mermaid 语法"
            >
              Mermaid
            </button>
            <button
              type="button"
              className="xhf-ghost-action"
              onClick={() => void handleExportPng()}
              title="导出高清 PNG 图片"
            >
              PNG
            </button>

            <div className="xhf-popover-wrap" ref={moreMenuWrapRef}>
              <button
                type="button"
                className={`xhf-icon-btn${moreMenuOpen ? ' is-open' : ''}`}
                onClick={() => {
                  setFilesMenuOpen(false);
                  setMoreMenuOpen((v) => !v);
                }}
                title="更多文件操作"
                aria-label="更多文件操作"
              >
                <MoreIcon size={14} />
              </button>

              {moreMenuOpen ? (
                <div className="xhf-action-menu" role="menu">
                  <button
                    type="button"
                    className="xhf-action-menu-item"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setFileModal({
                        mode: 'rename',
                        targetFile: activeFile,
                        value: activeFile.replace(/\.flow\.json$/i, ''),
                      });
                    }}
                  >
                    <RenameIcon size={13.5} />
                    <span>重命名流程图</span>
                  </button>
                  <button
                    type="button"
                    className="xhf-action-menu-item"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      void api.flowchart.revealDir({ cwd: workspace.cwd });
                    }}
                  >
                    <FolderIcon size={14} />
                    <span>在目录中打开</span>
                  </button>
                  <div className="xhf-action-menu-sep" />
                  <button
                    type="button"
                    className="xhf-action-menu-item is-danger"
                    onClick={(e) => void handleDeleteFile(activeFile, e)}
                  >
                    <TrashIcon size={13.5} />
                    <span>删除流程图文件</span>
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {/* 主区：无打开页签时展示 920px 居中极简主页；有打开页签时全幅呈现画布 */}
      <div className="xhf-canvas-wrap">
        {!hasOpenTabs ? (
          <div className="xhf-home-view">
            <div className="xhf-home-container">
              <div className="xhf-page-header">
                <div className="xhf-page-title-group">
                  <h1 className="xhf-page-title">流程图</h1>
                  <span
                    className="xhf-info-badge"
                    title="通用策划流程图与状态机（.flow.json）· 支持 AI 对话实时生成并同步到此处、自动排版与 Mermaid / PNG 导出"
                    aria-label="流程图工作台说明"
                  >
                    <InfoIcon size={14} />
                  </span>
                </div>
                <div className="xhf-page-actions">
                  <button
                    type="button"
                    className="xhf-icon-btn"
                    onClick={() => void api.flowchart.revealDir({ cwd: workspace.cwd })}
                    title="在资源管理器中打开 flowcharts 目录"
                    aria-label="打开流程图目录"
                  >
                    <FolderIcon size={15} />
                  </button>
                  <button
                    type="button"
                    className="xhf-primary-cta"
                    onClick={() => setFileModal({ mode: 'create', value: '' })}
                  >
                    <PlusIcon size={14} />
                    <span>新建流程图</span>
                  </button>
                </div>
              </div>

              <div className="xhf-section-bar">
                <div className="xhf-section-title-group">
                  <span className="xhf-section-title">全部流程图</span>
                  {files.length > 0 ? <span className="xhf-section-count">{files.length}</span> : null}
                </div>
                <span className="xhf-section-branch">{workspace.profileName}</span>
              </div>

              {files.length === 0 ? (
                <div className="xhf-home-empty">
                  <div className="xhf-home-empty-icon">
                    <FlowchartSvgIcon size={26} />
                  </div>
                  <div className="xhf-home-empty-title">暂无流程图</div>
                  <div className="xhf-home-empty-sub">点击右上角「新建流程图」，或在对话中让虾滑直接生成</div>
                </div>
              ) : (
                <div className="xhf-home-list">
                  {files.map((f) => {
                    const label = f.title || f.file.replace(/\.flow\.json$/i, '');
                    const hasUnread = unreadFiles.has(f.file);
                    const dirLabel = f.direction === 'LR' ? '横排 LR' : '竖排 TB';
                    return (
                      <div
                        key={f.file}
                        className="xhf-home-row"
                        onClick={() => handleOpenFlowFile(f.file)}
                        title={f.file}
                      >
                        <FlowchartSvgIcon size={17} className="xhf-home-row-icon" />
                        <div className="xhf-home-row-main">
                          <div className="xhf-home-row-name">
                            <span>{label}</span>
                            {hasUnread ? <span className="xhf-ai-green-dot" title="AI 已更新" /> : null}
                          </div>
                          <div className="xhf-home-row-sub">
                            {f.nodeCount} 节点 · {f.edgeCount} 连线 · {dirLabel}
                          </div>
                        </div>
                        <div className="xhf-home-row-right">
                          <span className="xhf-home-row-time">{formatRelativeTime(f.mtimeMs || f.updatedAt)}</span>
                          <div className="xhf-row-actions">
                            <button
                              type="button"
                              className="xhf-row-icon-btn"
                              title="重命名"
                              onClick={(e) => {
                                e.stopPropagation();
                                setFileModal({ mode: 'rename', targetFile: f.file, value: f.file.replace(/\.flow\.json$/i, '') });
                              }}
                            >
                              <RenameIcon size={13.5} />
                            </button>
                            <button
                              type="button"
                              className="xhf-row-icon-btn is-danger"
                              title="永久删除文件"
                              onClick={(e) => void handleDeleteFile(f.file, e)}
                            >
                              <TrashIcon size={13.5} />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        ) : (
          <ReactFlowProvider>
            <ReactFlow
              nodes={nodes}
              edges={edges}
              nodeTypes={flowNodeTypes}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={onConnect}
              onNodeDoubleClick={(_e, node) => {
                setEditNode({
                  id: node.id,
                  type: node.type || 'action',
                  label: node.data?.label || '',
                  description: node.data?.description || '',
                });
              }}
              onEdgeDoubleClick={(_e, edge) => {
                setEditEdge({ id: edge.id, label: String(edge.label || '') });
              }}
              deleteKeyCode={['Backspace', 'Delete']}
              colorMode={isDark ? 'dark' : 'light'}
              fitView
              fitViewOptions={{ padding: 0.2 }}
              proOptions={{ hideAttribution: true }}
            >
              <Background gap={20} size={1} color={isDark ? '#2c2d32' : '#e5e7eb'} />
              <Controls showInteractive={false} />
              <MiniMap pannable zoomable nodeStrokeWidth={2} style={{ width: 140, height: 96 }} />
              <FitViewTrigger fitToken={fitToken} />
            </ReactFlow>
          </ReactFlowProvider>
        )}

        {editNode ? (
          <div className="xhf-dialog-backdrop" onClick={() => setEditNode(null)}>
            <form className="xhf-dialog" onClick={(e) => e.stopPropagation()} onSubmit={saveEditNode}>
              <div className="xhf-dialog-title">编辑节点</div>
              <div className="xhf-field">
                <label>节点类型</label>
                <select
                  className="xhf-input"
                  value={editNode.type}
                  onChange={(e) => setEditNode({ ...editNode, type: e.target.value })}
                >
                  {Object.entries(NODE_TYPE_META).map(([k, m]) => (
                    <option key={k} value={k}>{m.label}</option>
                  ))}
                </select>
              </div>
              <div className="xhf-field">
                <label>标题</label>
                <input
                  className="xhf-input"
                  autoFocus
                  value={editNode.label}
                  onChange={(e) => setEditNode({ ...editNode, label: e.target.value })}
                />
              </div>
              <div className="xhf-field">
                <label>说明 / 规则（可选）</label>
                <textarea
                  className="xhf-textarea"
                  value={editNode.description}
                  onChange={(e) => setEditNode({ ...editNode, description: e.target.value })}
                />
              </div>
              <div className="xhf-dialog-actions">
                <button type="button" className="xhf-btn xhf-btn-danger" onClick={deleteEditNode}>删除节点</button>
                <div className="xhf-bar-group">
                  <button type="button" className="xhf-btn" onClick={() => setEditNode(null)}>取消</button>
                  <button type="submit" className="xhf-btn xhf-btn-primary">确定</button>
                </div>
              </div>
            </form>
          </div>
        ) : null}

        {editEdge ? (
          <div className="xhf-dialog-backdrop" onClick={() => setEditEdge(null)}>
            <form className="xhf-dialog" onClick={(e) => e.stopPropagation()} onSubmit={saveEditEdge}>
              <div className="xhf-dialog-title">编辑连线标注</div>
              <div className="xhf-field">
                <label>转换条件 / 文字说明</label>
                <input
                  className="xhf-input"
                  autoFocus
                  placeholder="例如：HP ≤ 50% / 点击确认"
                  value={editEdge.label}
                  onChange={(e) => setEditEdge({ ...editEdge, label: e.target.value })}
                />
              </div>
              <div className="xhf-dialog-actions">
                <button type="button" className="xhf-btn xhf-btn-danger" onClick={deleteEditEdge}>删除连线</button>
                <div className="xhf-bar-group">
                  <button type="button" className="xhf-btn" onClick={() => setEditEdge(null)}>取消</button>
                  <button type="submit" className="xhf-btn xhf-btn-primary">确定</button>
                </div>
              </div>
            </form>
          </div>
        ) : null}

        {fileModal ? (
          <div className="xhf-dialog-backdrop" onClick={() => setFileModal(null)}>
            <form className="xhf-dialog" onClick={(e) => e.stopPropagation()} onSubmit={handleSubmitFileModal}>
              <div className="xhf-dialog-title">{fileModal.mode === 'create' ? '新建流程图' : '重命名流程图'}</div>
              <div className="xhf-field">
                <label>流程图名称</label>
                <input
                  className="xhf-input"
                  autoFocus
                  placeholder="例如：核心玩法循环"
                  value={fileModal.value}
                  onChange={(e) => setFileModal({ ...fileModal, value: e.target.value })}
                />
              </div>
              <div className="xhf-dialog-actions">
                <span />
                <div className="xhf-bar-group">
                  <button type="button" className="xhf-btn" onClick={() => setFileModal(null)}>取消</button>
                  <button type="submit" className="xhf-btn xhf-btn-primary">确定</button>
                </div>
              </div>
            </form>
          </div>
        ) : null}

        {loading ? <div className="xhf-toast">正在加载...</div> : null}
        {!loading && toast ? <div className="xhf-toast">{toast}</div> : null}
      </div>
    </div>
  );
}

function create(containerEl, opts = {}) {
  const api = window.xiahuaAPI;
  const controllerRef = { current: null };
  const root = createRoot(containerEl);
  root.render(
    <StandaloneFlowchartApp
      api={api}
      controllerRef={controllerRef}
      isVisibleFn={() => (typeof opts.isVisible === 'function' ? opts.isVisible() : true)}
      isDarkInit={typeof opts.isDark === 'function' ? opts.isDark() : false}
      onUnreadUpdateChange={opts.onUnreadUpdateChange}
      showHostToast={opts.showToast}
    />,
  );

  return {
    setDarkMode: (dark) => controllerRef.current?.setDarkMode?.(dark),
    setVisible: (vis) => controllerRef.current?.setVisible?.(vis),
    openFile: (fileName, cwd) => controllerRef.current?.openFile?.(fileName, cwd),
    closeTab: (fileName) => controllerRef.current?.closeTab?.(fileName),
    handleExternalEvent: (evt) => controllerRef.current?.handleExternalEvent?.(evt),
    getState: () => controllerRef.current?.getState?.() || null,
    destroy: () => root.unmount(),
  };
}

window.XiaHuaFlowchartEditor = { create };
