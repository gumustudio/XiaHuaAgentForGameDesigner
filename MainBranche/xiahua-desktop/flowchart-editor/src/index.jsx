/* global window, document, navigator */
/**
 * 虾滑 V2 独立流程图工作台（与 Univer 独立表格工作台、独立真浏览器同级挂载）。
 *
 * 核心特性：
 * 1. 基于 @xyflow/react + @dagrejs/dagre 全幅独立页面呈现，标签栏视觉对齐 Univer 极简无框胶囊规范；
 * 2. 切换回「对话 / 表格 / 浏览器」页面时保持挂载不销毁，保留当前选中流程图、画布缩放视口与未保存编辑；
 * 3. 双通道实时热刷新（宿主 SSE AI 事件 + Node fs.watch 磁盘监听）：
 *    - 当策划在「对话」页让 AI 生成或修改流程图时，后台即时刷新渲染并在顶栏「流程图」图标点亮小绿点；
 *    - 若画布存在未保存的手工修改（dirty=true），自动拦截静默覆盖并弹出「加载最新 / 保留当前修改」冲突提示条。
 */
import React, { useState, useEffect, useCallback, useRef } from 'react';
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

function FlowchartSvgIcon({ size = 16, className }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.35"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <rect x="5.8" y="1.8" width="4.4" height="3.2" rx="0.9" />
      <rect x="1.8" y="10.8" width="4.4" height="3.2" rx="0.9" />
      <rect x="9.8" y="10.8" width="4.4" height="3.2" rx="0.9" />
      <path d="M8 5v2.6M4 10.8V9a1.1 1.1 0 0 1 1.1-1.1h5.8A1.1 1.1 0 0 1 12 9v1.8" />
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

  const [editNode, setEditNode] = useState(null);
  const [editEdge, setEditEdge] = useState(null);
  const [fileModal, setFileModal] = useState(null);

  const toastTimerRef = useRef(null);
  const cwdRef = useRef('');
  const profileNameRef = useRef('默认环境');
  const activeFileRef = useRef('');
  const dirtyRef = useRef(false);
  const filesRef = useRef([]);
  const nodesRef = useRef([]);
  const edgesRef = useRef([]);
  const unreadFilesRef = useRef(unreadFiles);
  const lastHandledSigRef = useRef('');

  cwdRef.current = workspace.cwd;
  profileNameRef.current = workspace.profileName;
  activeFileRef.current = activeFile;
  dirtyRef.current = dirty;
  filesRef.current = files;
  nodesRef.current = nodes;
  edgesRef.current = edges;
  unreadFilesRef.current = unreadFiles;

  const showToast = useCallback((msg) => {
    setToast(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(''), 2200);
  }, []);

  const loadFile = useCallback(async (fileName, targetCwd, opts = {}) => {
    const useCwd = targetCwd || cwdRef.current;
    if (!useCwd || !fileName) return false;
    if (!opts.silent) setLoading(true);
    try {
      const res = await api.flowchart.read({ cwd: useCwd, file: fileName });
      if (!res?.ok) throw new Error(res?.error || '读取流程图失败');
      const doc = res.doc;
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
  }, [api, isVisibleFn, showToast]);

  const refreshList = useCallback(async (preferredFile, overrideCwd, opts = {}) => {
    const useCwd = overrideCwd || cwdRef.current;
    if (!useCwd) return;
    try {
      const res = await api.flowchart.list({ cwd: useCwd });
      if (!res?.ok) throw new Error(res?.error || '读取流程图列表失败');
      const list = Array.isArray(res.files) ? res.files : [];
      setFiles(list);

      const pick = preferredFile && list.some((f) => f.file === preferredFile)
        ? preferredFile
        : activeFileRef.current && list.some((f) => f.file === activeFileRef.current)
          ? activeFileRef.current
          : list[0]?.file || '';

      if (pick) {
        if (!opts.skipLoadActive) {
          await loadFile(pick, useCwd, { silent: Boolean(opts.silent) });
        }
      } else {
        setActiveFile('');
        setTitle('');
        setNodes([]);
        setEdges([]);
        setDirty(false);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '刷新流程图列表失败');
    }
  }, [api, loadFile, showToast]);

  // 初始化当前分支工作区与流程图列表
  useEffect(() => {
    let alive = true;
    (async () => {
      const ws = await api.flowchart.getWorkspace();
      if (!alive || !ws?.ok) return;
      setWorkspace({ cwd: ws.cwd, profileName: ws.profileName || '默认环境' });
      cwdRef.current = ws.cwd;
      await refreshList(undefined, ws.cwd);
    })();
    return () => { alive = false; };
  }, [api, refreshList]);

  // 响应项目分支切换
  useEffect(() => {
    if (!api?.flowchart?.onWorkspaceUpdated) return undefined;
    return api.flowchart.onWorkspaceUpdated((info) => {
      if (!info?.cwd) return;
      setWorkspace({ cwd: info.cwd, profileName: info.profileName || '默认环境' });
      cwdRef.current = info.cwd;
      setPendingConflict(null);
      void refreshList(undefined, info.cwd);
    });
  }, [api, refreshList]);

  // 统一处理来自 AI 工具 SSE 或磁盘 fs.watch 的实时变更
  const handleExternalChange = useCallback(async (evt) => {
    if (!evt) return;
    const evtCwd = evt.cwd && typeof evt.cwd === 'string' ? evt.cwd : cwdRef.current;
    const evtFile = typeof evt.file === 'string' ? evt.file.trim() : '';
    const sig = `${evt.type || 'chg'}:${evtCwd}:${evtFile}:${evt.updatedAt || Math.floor((evt.at || Date.now()) / 400)}`;
    if (sig === lastHandledSigRef.current) return;
    lastHandledSigRef.current = sig;

    if (evtCwd && evtCwd.toLowerCase() !== (cwdRef.current || '').toLowerCase()) {
      setWorkspace((prev) => ({ ...prev, cwd: evtCwd }));
      cwdRef.current = evtCwd;
    }

    if (evt.type === 'deleted') {
      await refreshList(undefined, evtCwd, { silent: true });
      return;
    }

    // 记录未读更新：若用户当前不在流程图独立页面，点亮顶栏流程图图标的小绿点！
    const visibleNow = Boolean(isVisibleFn());
    let targetFile = evtFile;

    const listRes = await api.flowchart.list({ cwd: evtCwd });
    const list = listRes?.ok && Array.isArray(listRes.files) ? listRes.files : [];
    setFiles(list);
    if (!targetFile && list.length > 0) {
      targetFile = list[0].file;
    }

    if (!visibleNow && targetFile) {
      setUnreadFiles((prev) => {
        const next = new Set(prev);
        next.add(targetFile);
        onUnreadUpdateChange?.(next.size, targetFile);
        return next;
      });
    }

    if (!targetFile) return;

    // 若当前画布存在未保存的手工修改，绝不静默冲掉手头编辑，弹出冲突提示条由策划决定
    if (dirtyRef.current && activeFileRef.current) {
      setPendingConflict({ file: targetFile, cwd: evtCwd });
      if (visibleNow) {
        showToast(`AI 已更新流程图「${targetFile}」，请选择是否加载最新内容`);
      }
      return;
    }

    // 无未保存修改：后台或前台均立即热刷新渲染到最新流程图！
    await loadFile(targetFile, evtCwd, { silent: true });
    if (visibleNow && evt.source === 'ai') {
      showToast(`已实时同步 AI 更新的流程图：${targetFile}`);
    }
  }, [api, isVisibleFn, loadFile, onUnreadUpdateChange, refreshList, showToast]);

  useEffect(() => {
    if (!api?.flowchart?.onChanged) return undefined;
    return api.flowchart.onChanged((evt) => {
      void handleExternalChange(evt);
    });
  }, [api, handleExternalChange]);

  const handleSave = useCallback(async () => {
    if (!workspace.cwd || !activeFile || saving) return;
    setSaving(true);
    try {
      const doc = rfToDoc(title, direction, nodes, edges);
      const res = await api.flowchart.save({
        cwd: workspace.cwd,
        file: activeFile,
        doc,
        autoLayout: false,
      });
      if (!res?.ok) throw new Error(res?.error || '保存失败');
      setDirty(false);
      setPendingConflict(null);
      await refreshList(activeFile, workspace.cwd, { skipLoadActive: true, silent: true });
      showToast(`已保存 ${activeFile}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  }, [api, workspace.cwd, activeFile, saving, title, direction, nodes, edges, refreshList, showToast]);

  // Ctrl+S 仅在流程图页面激活可见时响应，避免拦截对话页或表格页的快捷键
  useEffect(() => {
    const onKeyDown = (e) => {
      if (!isVisibleFn()) return;
      if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 's') {
        if (!activeFile) return;
        e.preventDefault();
        void handleSave();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeFile, handleSave, isVisibleFn]);

  // 同步更新暴露给外层 Electron app.js 的控制句柄（全部通过最新 Ref 读取，绝无后台隐藏层被动 Effect 延迟导致的陈旧闭包）
  controllerRef.current = {
    setDarkMode(dark) {
      setIsDark(Boolean(dark));
    },
    setVisible(vis) {
      if (vis) {
        setUnreadFiles(new Set());
        onUnreadUpdateChange?.(0, '');
        setFitToken((n) => n + 1);
      }
    },
    openFile(fileName, targetCwd) {
      const clean = typeof fileName === 'string' ? fileName.trim() : '';
      if (clean) {
        return refreshList(clean, targetCwd || cwdRef.current);
      }
      return refreshList(undefined, targetCwd || cwdRef.current);
    },
    handleExternalEvent(evt) {
      return handleExternalChange(evt);
    },
    getState() {
      return {
        cwd: cwdRef.current,
        profileName: profileNameRef.current,
        activeFile: activeFileRef.current,
        fileCount: filesRef.current.length,
        nodeCount: nodesRef.current.length,
        edgeCount: edgesRef.current.length,
        dirty: dirtyRef.current,
        unreadCount: unreadFilesRef.current.size,
      };
    },
  };

  const onNodesChange = useCallback((changes) => {
    setNodes((nds) => applyNodeChanges(changes, nds));
    if (changes.some((c) => c.type !== 'select' && c.type !== 'dimensions')) {
      setDirty(true);
    }
  }, []);

  const onEdgesChange = useCallback((changes) => {
    setEdges((eds) => applyEdgeChanges(changes, eds));
    if (changes.some((c) => c.type !== 'select')) {
      setDirty(true);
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
    setDirty(true);
  }, []);

  const addQuickNode = useCallback((nodeType) => {
    if (!activeFile) {
      showToast('请先新建或选择一张流程图');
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
    setDirty(true);
  }, [activeFile, direction, nodes.length, showToast]);

  const runAutoLayout = useCallback((nextDir) => {
    const targetDir = nextDir || direction;
    const doc = rfToDoc(title, targetDir, nodes, edges);
    const laidOut = computeDagreLayout(doc.nodes, doc.edges, targetDir);
    setDirection(targetDir);
    setNodes(docToRfNodes({ ...doc, direction: targetDir, nodes: laidOut }));
    setDirty(true);
    setFitToken((n) => n + 1);
    showToast(`已完成 ${targetDir === 'LR' ? '横排 (LR)' : '竖排 (TB)'} 自动排版`);
  }, [direction, title, nodes, edges, showToast]);

  const handleCopyMermaid = useCallback(() => {
    const doc = rfToDoc(title, direction, nodes, edges);
    const code = exportToMermaid(doc);
    try {
      navigator.clipboard?.writeText(code);
      showToast('已复制 Mermaid 代码到剪贴板');
    } catch {
      showHostToast?.('复制失败');
    }
  }, [title, direction, nodes, edges, showHostToast, showToast]);

  const handleExportPng = useCallback(async () => {
    try {
      const doc = rfToDoc(title, direction, nodes, edges);
      await exportFlowchartPng(doc, isDark);
      showToast('已导出高清 PNG 图片');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '导出图片失败');
    }
  }, [title, direction, nodes, edges, isDark, showToast]);

  const handleSubmitFileModal = async (e) => {
    e.preventDefault();
    if (!workspace.cwd || !fileModal) return;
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
        showToast(`已新建流程图：${res.file}`);
      } else if (fileModal.mode === 'rename' && activeFile) {
        const res = await api.flowchart.rename({ cwd: workspace.cwd, file: activeFile, newName: val });
        if (!res?.ok) throw new Error(res?.error || '重命名失败');
        setFileModal(null);
        await refreshList(res.file, workspace.cwd);
        showToast(`已重命名为：${res.file}`);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '操作失败');
    }
  };

  const handleDeleteFile = async (targetFile) => {
    const fileToDel = targetFile || activeFile;
    if (!workspace.cwd || !fileToDel) return;
    if (!window.confirm(`确定删除流程图「${fileToDel}」吗？此操作不可撤销。`)) return;
    try {
      const res = await api.flowchart.delete({ cwd: workspace.cwd, file: fileToDel });
      if (!res?.ok) throw new Error(res?.error || '删除失败');
      showToast(`已删除 ${fileToDel}`);
      await refreshList(undefined, workspace.cwd);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '删除失败');
    }
  };

  const handleSwitchTab = (targetFile) => {
    if (targetFile === activeFile) return;
    if (dirty && !window.confirm(`当前流程图「${activeFile}」有未保存的修改，确定放弃并切换吗？`)) {
      return;
    }
    void loadFile(targetFile, workspace.cwd);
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
    setDirty(true);
    setEditNode(null);
  };

  const deleteEditNode = () => {
    if (!editNode) return;
    const targetId = editNode.id;
    setNodes((prev) => prev.filter((n) => n.id !== targetId));
    setEdges((prev) => prev.filter((ed) => ed.source !== targetId && ed.target !== targetId));
    setDirty(true);
    setEditNode(null);
  };

  const saveEditEdge = (e) => {
    e.preventDefault();
    if (!editEdge) return;
    setEdges((prev) =>
      prev.map((ed) => (ed.id === editEdge.id ? { ...ed, label: editEdge.label.trim() } : ed)),
    );
    setDirty(true);
    setEditEdge(null);
  };

  const deleteEditEdge = () => {
    if (!editEdge) return;
    setEdges((prev) => prev.filter((ed) => ed.id !== editEdge.id));
    setDirty(true);
    setEditEdge(null);
  };

  return (
    <div className="xhf-root xhf-standalone" data-xiahua-flowchart="ready">
      {/* AI 外部更新但当前画布有未保存改动时的防冲突提示条 */}
      {pendingConflict ? (
        <div className="xhf-conflict-banner" role="status">
          <span className="xhf-conflict-dot" />
          <span className="xhf-conflict-text">
            AI 刚刚生成/更新了流程图「{pendingConflict.file}」，检测到当前画布有未保存修改：
          </span>
          <div className="xhf-bar-group">
            <button
              type="button"
              className="xhf-btn xhf-btn-primary"
              onClick={() => void loadFile(pendingConflict.file, pendingConflict.cwd)}
            >
              加载最新内容
            </button>
            <button
              type="button"
              className="xhf-btn"
              onClick={() => setPendingConflict(null)}
            >
              保留手头修改
            </button>
          </div>
        </div>
      ) : null}

      {/* 顶部无框胶囊文件标签栏（1:1 对齐 Univer 独立表格工作台 & 独立浏览器工作台） */}
      <div className="xhf-standalone-tabbar">
        <div className="xhf-standalone-tabs" role="tablist">
          {files.map((f) => {
            const isAct = f.file === activeFile;
            const hasUnread = unreadFiles.has(f.file);
            const showDirty = isAct && dirty;
            return (
              <button
                key={f.file}
                type="button"
                role="tab"
                aria-selected={isAct ? 'true' : 'false'}
                className={`xhf-file-tab${isAct ? ' is-active' : ''}`}
                onClick={() => handleSwitchTab(f.file)}
                title={`${f.title || f.file}（${f.nodeCount} 节点 · ${f.edgeCount} 连线）`}
              >
                <FlowchartSvgIcon size={13.5} className="xhf-file-tab-icon" />
                <span className="xhf-file-tab-label">{f.title || f.file.replace(/\.flow\.json$/i, '')}</span>
                <span className="xhf-file-tab-count">{f.nodeCount}</span>
                {showDirty ? <span className="xhf-dirty-dot" title="有未保存的修改" /> : null}
                {!showDirty && hasUnread ? <span className="xhf-ai-green-dot" title="AI 已更新此流程图" /> : null}
              </button>
            );
          })}
        </div>

        <div className="xhf-standalone-meta">
          {activeFile ? (
            <>
              <button
                type="button"
                className="xhf-btn xhf-btn-ghost"
                onClick={() => setFileModal({ mode: 'rename', value: activeFile.replace(/\.flow\.json$/i, '') })}
                title="重命名当前流程图"
              >
                重命名
              </button>
              <button
                type="button"
                className="xhf-btn xhf-btn-ghost xhf-btn-danger"
                onClick={() => void handleDeleteFile(activeFile)}
                title="删除当前流程图"
              >
                删除
              </button>
            </>
          ) : null}
          <button
            type="button"
            className="xhf-btn xhf-btn-ghost"
            onClick={() => void api.flowchart.revealDir({ cwd: workspace.cwd })}
            title={`在资源管理器中打开 ${workspace.cwd}\\flowcharts`}
          >
            打开目录
          </button>
          <button
            type="button"
            className="xhf-new-btn"
            onClick={() => setFileModal({ mode: 'create', value: '' })}
            title="新建流程图 (.flow.json)"
          >
            + 新建流程图
          </button>
        </div>
      </div>

      {/* 第二行：5 类通用策划节点添加 + dagre 自动排版 + Mermaid / PNG 导出 + 保存 */}
      {activeFile ? (
        <div className="xhf-standalone-toolbar">
          <div className="xhf-bar-group">
            {Object.entries(NODE_TYPE_META).map(([typeKey, meta]) => (
              <button
                key={typeKey}
                type="button"
                className="xhf-add-chip"
                onClick={() => addQuickNode(typeKey)}
                title={`添加「${meta.label}」节点`}
              >
                <span className={`xhf-dot xhf-dot-${typeKey}`} />
                +{meta.label}
              </button>
            ))}
          </div>
          <div className="xhf-bar-group">
            <button
              type="button"
              className="xhf-btn"
              onClick={() => runAutoLayout(direction)}
              title="使用 dagre 一键无重叠自动排版"
            >
              自动排版
            </button>
            <button
              type="button"
              className="xhf-btn xhf-btn-ghost"
              onClick={() => runAutoLayout(direction === 'TB' ? 'LR' : 'TB')}
              title="切换竖排 (TB) / 横排 (LR) 并重排"
            >
              {direction === 'TB' ? '竖排 TB' : '横排 LR'}
            </button>
            <button
              type="button"
              className="xhf-btn xhf-btn-ghost"
              onClick={handleCopyMermaid}
              title="复制标准 Mermaid flowchart 语法"
            >
              复制 Mermaid
            </button>
            <button
              type="button"
              className="xhf-btn xhf-btn-ghost"
              onClick={() => void handleExportPng()}
              title="导出高清 2x PNG 图片"
            >
              导出 PNG
            </button>
            <button
              type="button"
              className={dirty ? 'xhf-btn xhf-btn-primary' : 'xhf-btn'}
              disabled={!activeFile || saving}
              onClick={() => void handleSave()}
              title="保存当前流程图 (Ctrl+S)"
            >
              {dirty ? <span className="xhf-dirty-dot" /> : null}
              {saving ? '保存中...' : dirty ? '保存修改' : '已同步'}
            </button>
          </div>
        </div>
      ) : null}

      {/* 全幅画布主区 */}
      <div className="xhf-canvas-wrap">
        {!activeFile ? (
          <div className="xhf-empty xhf-standalone-empty">
            <div className="xhf-standalone-empty-icon">
              <FlowchartSvgIcon size={24} />
            </div>
            <div className="xhf-empty-title">独立流程图与状态机工作台</div>
            <div className="xhf-empty-sub">
              当前分支（{workspace.profileName}）暂无流程图。你可以点击下方按钮直接新建，或在对话页对虾滑说「帮我设计一张 Boss 三阶段状态机流程图」，AI 生成或修改后将实时更新到此页面并在顶栏亮起小绿点提醒。
            </div>
            <button
              type="button"
              className="xhf-btn xhf-btn-primary"
              onClick={() => setFileModal({ mode: 'create', value: '核心玩法循环' })}
            >
              + 新建第一张流程图
            </button>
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
                <label>名称（自动保存在当前分支 flowcharts/ 目录）</label>
                <input
                  className="xhf-input"
                  autoFocus
                  placeholder="例如：Boss三阶段状态机"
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

        {loading ? <div className="xhf-toast">正在加载流程图...</div> : null}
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
    handleExternalEvent: (evt) => controllerRef.current?.handleExternalEvent?.(evt),
    getState: () => controllerRef.current?.getState?.() || null,
    destroy: () => root.unmount(),
  };
}

window.XiaHuaFlowchartEditor = { create };
