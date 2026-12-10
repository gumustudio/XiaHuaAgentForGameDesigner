/* global window, document, fetch, navigator, EventSource */
/**
 * 虾滑 V2 通用策划流程图插件 — DeepSeek Harness 右侧边栏一等标签页客户端。
 *
 * 能力：
 * 1. 基于 @xyflow/react + @dagrejs/dagre，注册为 DSH 右侧边栏一等标签「流程图」（原生支持分屏/全屏）；
 * 2. 内置 5 类通用策划节点（开始/结束、行为/动作、状态/阶段、条件分支、分组/注释），
 *    支持拖拽连线、连线文字标注、双击编辑、Ctrl+S 保存、一键 dagre 自动排版（TB / LR）、复制 Mermaid 与导出高清 PNG；
 * 3. 通过 SSE `/xiahua/flowchart/events` 与 AI `xiahua_flowchart` 工具实时联动：
 *    AI 生成/修改流程图落盘后自动在右侧画布打开并居中展示。
 */
import React, { useState, useEffect, useCallback, useRef } from 'react'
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
} from '@xyflow/react'
import { computeDagreLayout, exportToMermaid, NODE_TYPE_META } from '../schema.ts'
import { flowNodeTypes } from './flow-nodes.jsx'
import { exportFlowchartPng } from './export-image.js'

const FLOW_ID = 'xiahua-flowchart'
const FLOW_KIND = 'xiahua-flowchart'
const SHORTCUT_ID = 'xiahua.flowchart'
const API_BASE = '/xiahua/flowchart'

export const name = 'xiahua-flowchart'
export const inject = ['slots', 'sidebarRightTabs', 'sidebarRight']

function selectSessionDirectory(sessions, sessionId) {
  if (!sessions || !sessionId) return undefined
  const proj = sessions.projectionsBySession?.[sessionId]?.values
  if (proj && typeof proj.workingDirectory === 'string') return proj.workingDirectory
  const row = sessions.byId?.[sessionId]
  if (row?.projectionValues && typeof row.projectionValues.workingDirectory === 'string') {
    return row.projectionValues.workingDirectory
  }
  return typeof row?.cwd === 'string' ? row.cwd : undefined
}

async function apiFetch(path, options = {}) {
  const res = await fetch(`${API_BASE}${path}`, {
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json', ...(options.headers || {}) },
    ...options,
  })
  const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }))
  if (!res.ok || data?.ok === false) {
    throw new Error(data?.error || `请求失败（HTTP ${res.status}）`)
  }
  return data
}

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
  )
}

function FlowchartGuideIcon({ size = 24, className }) {
  return <FlowchartSvgIcon size={size} className={className} />
}

function FlowchartTitle() {
  return (
    <>
      <FlowchartSvgIcon size={15} className="xhf-tab-icon" />
      流程图
    </>
  )
}

function docToRfNodes(doc) {
  const dir = doc?.direction || 'TB'
  return (doc?.nodes || []).map((n) => ({
    id: n.id,
    type: n.type || 'action',
    position: n.position || { x: 40, y: 40 },
    data: {
      label: n.label || n.id,
      description: n.description || '',
      direction: dir,
    },
  }))
}

function docToRfEdges(doc) {
  return (doc?.edges || []).map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    label: e.label || '',
    type: 'smoothstep',
    markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 },
  }))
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
  }
}

function FitViewTrigger({ fitToken }) {
  const rf = useReactFlow()
  useEffect(() => {
    if (!fitToken) return undefined
    const timer = setTimeout(() => {
      try {
        rf.fitView({ padding: 0.22, duration: 220 })
      } catch {
        // ignore
      }
    }, 60)
    return () => clearTimeout(timer)
  }, [fitToken, rf])
  return null
}

function FlowchartCanvasApp({ cwd, tab, subscribeEvents, onStateReport }) {
  const [files, setFiles] = useState([])
  const [activeFile, setActiveFile] = useState('')
  const [title, setTitle] = useState('')
  const [direction, setDirection] = useState('TB')
  const [nodes, setNodes] = useState([])
  const [edges, setEdges] = useState([])
  const [dirty, setDirty] = useState(false)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [fitToken, setFitToken] = useState(0)
  const [toast, setToast] = useState('')
  const [isDark, setIsDark] = useState(() => Boolean(document.body?.hasAttribute('data-ds-dark-theme')))

  // 弹窗态：节点编辑 / 连线编辑 / 新建 / 重命名
  const [editNode, setEditNode] = useState(null)
  const [editEdge, setEditEdge] = useState(null)
  const [fileModal, setFileModal] = useState(null) // { mode: 'create' | 'rename', value: '' }

  const toastTimerRef = useRef(null)
  const activeFileRef = useRef(activeFile)
  activeFileRef.current = activeFile

  const showToast = useCallback((msg) => {
    setToast(msg)
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    toastTimerRef.current = setTimeout(() => setToast(''), 2200)
  }, [])

  // 同步 DSH 深浅主题
  useEffect(() => {
    const syncTheme = () => setIsDark(Boolean(document.body?.hasAttribute('data-ds-dark-theme')))
    syncTheme()
    const obs = new MutationObserver(syncTheme)
    if (document.body) obs.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme'] })
    return () => obs.disconnect()
  }, [])

  // 上报实时状态供自动化验收与桥接查询
  useEffect(() => {
    onStateReport({
      cwd: cwd || '',
      activeFile,
      title,
      direction,
      fileCount: files.length,
      nodeCount: nodes.length,
      edgeCount: edges.length,
      dirty,
    })
  }, [cwd, activeFile, title, direction, files.length, nodes.length, edges.length, dirty, onStateReport])

  const loadFile = useCallback(async (fileName, targetCwd) => {
    const useCwd = targetCwd || cwd
    if (!useCwd || !fileName) return
    setLoading(true)
    try {
      const res = await apiFetch(`/read?cwd=${encodeURIComponent(useCwd)}&file=${encodeURIComponent(fileName)}`)
      const doc = res.doc
      setActiveFile(res.file)
      setTitle(doc.title || res.file.replace(/\.flow\.json$/i, ''))
      setDirection(doc.direction || 'TB')
      setNodes(docToRfNodes(doc))
      setEdges(docToRfEdges(doc))
      setDirty(false)
      setFitToken((n) => n + 1)
    } catch (err) {
      showToast(err instanceof Error ? err.message : '加载流程图失败')
    } finally {
      setLoading(false)
    }
  }, [cwd, showToast])

  const refreshList = useCallback(async (preferredFile) => {
    if (!cwd) {
      setFiles([])
      setActiveFile('')
      setNodes([])
      setEdges([])
      return
    }
    try {
      const res = await apiFetch(`/list?cwd=${encodeURIComponent(cwd)}`)
      const list = Array.isArray(res.files) ? res.files : []
      setFiles(list)
      const pick = preferredFile && list.some((f) => f.file === preferredFile)
        ? preferredFile
        : activeFileRef.current && list.some((f) => f.file === activeFileRef.current)
          ? activeFileRef.current
          : list[0]?.file || ''
      if (pick) {
        await loadFile(pick, cwd)
      } else {
        setActiveFile('')
        setNodes([])
        setEdges([])
        setDirty(false)
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '获取流程图列表失败')
    }
  }, [cwd, loadFile, showToast])

  // 初始加载 & 响应导航参数指定文件
  const navFile = tab?.navigation?.params?.file
  const navRev = tab?.navigation?.revision
  useEffect(() => {
    void refreshList(typeof navFile === 'string' && navFile ? navFile : undefined)
  }, [cwd, navFile, navRev, refreshList])

  // 响应宿主 SSE 实时变更（AI 调用 xiahua_flowchart save 后即时刷新渲染）
  useEffect(() => subscribeEvents((evt) => {
    if (!cwd || !evt) return
    if (evt.type === 'saved' || evt.type === 'created' || evt.type === 'renamed') {
      void refreshList(evt.file)
      if (evt.source === 'ai') {
        showToast(`AI 已生成并更新流程图：${evt.file}`)
      }
    } else if (evt.type === 'deleted') {
      void refreshList(undefined)
    }
  }), [cwd, subscribeEvents, refreshList, showToast])

  const handleSave = useCallback(async () => {
    if (!cwd || !activeFile || saving) return
    setSaving(true)
    try {
      const doc = rfToDoc(title, direction, nodes, edges)
      await apiFetch('/save', {
        method: 'POST',
        body: JSON.stringify({ cwd, file: activeFile, doc, autoLayout: false }),
      })
      setDirty(false)
      showToast(`已保存 ${activeFile}`)
    } catch (err) {
      showToast(err instanceof Error ? err.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }, [cwd, activeFile, saving, title, direction, nodes, edges, showToast])

  // Ctrl+S 快捷键保存
  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 's') {
        if (!activeFile) return
        e.preventDefault()
        void handleSave()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [activeFile, handleSave])

  const onNodesChange = useCallback((changes) => {
    setNodes((nds) => applyNodeChanges(changes, nds))
    if (changes.some((c) => c.type !== 'select' && c.type !== 'dimensions')) {
      setDirty(true)
    }
  }, [])

  const onEdgesChange = useCallback((changes) => {
    setEdges((eds) => applyEdgeChanges(changes, eds))
    if (changes.some((c) => c.type !== 'select')) {
      setDirty(true)
    }
  }, [])

  const onConnect = useCallback((params) => {
    const newEdge = {
      ...params,
      id: `e_${params.source}_${params.target}_${Date.now().toString(36)}`,
      label: '',
      type: 'smoothstep',
      markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 },
    }
    setEdges((eds) => addEdge(newEdge, eds))
    setDirty(true)
  }, [])

  const addQuickNode = useCallback((nodeType) => {
    if (!activeFile) {
      showToast('请先新建或选择一个流程图')
      return
    }
    const meta = NODE_TYPE_META[nodeType] || NODE_TYPE_META.action
    const id = `${nodeType}_${Date.now().toString(36).slice(-4)}`
    const offset = (nodes.length % 5) * 32
    const nextNode = {
      id,
      type: nodeType,
      position: { x: 120 + offset, y: 100 + offset },
      data: {
        label: `新${meta.label}`,
        description: '',
        direction,
      },
    }
    setNodes((prev) => [...prev, nextNode])
    setDirty(true)
  }, [activeFile, direction, nodes.length, showToast])

  const runAutoLayout = useCallback((nextDir) => {
    const targetDir = nextDir || direction
    const doc = rfToDoc(title, targetDir, nodes, edges)
    const laidOut = computeDagreLayout(doc.nodes, doc.edges, targetDir)
    setDirection(targetDir)
    setNodes(docToRfNodes({ ...doc, direction: targetDir, nodes: laidOut }))
    setDirty(true)
    setFitToken((n) => n + 1)
    showToast(`已完成 ${targetDir === 'LR' ? '横排 (LR)' : '竖排 (TB)'} 自动排版`)
  }, [direction, title, nodes, edges, showToast])

  const handleCopyMermaid = useCallback(() => {
    const doc = rfToDoc(title, direction, nodes, edges)
    const code = exportToMermaid(doc)
    try {
      navigator.clipboard?.writeText(code)
      showToast('已复制 Mermaid 代码到剪贴板')
    } catch {
      showToast('复制失败')
    }
  }, [title, direction, nodes, edges, showToast])

  const handleExportPng = useCallback(async () => {
    try {
      const doc = rfToDoc(title, direction, nodes, edges)
      await exportFlowchartPng(doc, isDark)
      showToast('已导出 PNG 图片')
    } catch (err) {
      showToast(err instanceof Error ? err.message : '导出图片失败')
    }
  }, [title, direction, nodes, edges, isDark, showToast])

  const handleSubmitFileModal = async (e) => {
    e.preventDefault()
    if (!cwd || !fileModal) return
    const val = fileModal.value.trim()
    if (!val) {
      showToast('请输入流程图名称')
      return
    }
    try {
      if (fileModal.mode === 'create') {
        const res = await apiFetch('/create', {
          method: 'POST',
          body: JSON.stringify({ cwd, name: val, title: val }),
        })
        setFileModal(null)
        await refreshList(res.file)
        showToast(`已新建流程图：${res.file}`)
      } else if (fileModal.mode === 'rename' && activeFile) {
        const res = await apiFetch('/rename', {
          method: 'POST',
          body: JSON.stringify({ cwd, file: activeFile, newName: val }),
        })
        setFileModal(null)
        await refreshList(res.file)
        showToast(`已重命名为：${res.file}`)
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '操作失败')
    }
  }

  const handleDeleteActive = async () => {
    if (!cwd || !activeFile) return
    if (!window.confirm(`确定删除流程图「${activeFile}」吗？此操作不可撤销。`)) return
    try {
      await apiFetch('/delete', { method: 'POST', body: JSON.stringify({ cwd, file: activeFile }) })
      showToast(`已删除 ${activeFile}`)
      await refreshList(undefined)
    } catch (err) {
      showToast(err instanceof Error ? err.message : '删除失败')
    }
  }

  const saveEditNode = (e) => {
    e.preventDefault()
    if (!editNode) return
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
    )
    setDirty(true)
    setEditNode(null)
  }

  const deleteEditNode = () => {
    if (!editNode) return
    const targetId = editNode.id
    setNodes((prev) => prev.filter((n) => n.id !== targetId))
    setEdges((prev) => prev.filter((ed) => ed.source !== targetId && ed.target !== targetId))
    setDirty(true)
    setEditNode(null)
  }

  const saveEditEdge = (e) => {
    e.preventDefault()
    if (!editEdge) return
    setEdges((prev) =>
      prev.map((ed) => (ed.id === editEdge.id ? { ...ed, label: editEdge.label.trim() } : ed)),
    )
    setDirty(true)
    setEditEdge(null)
  }

  const deleteEditEdge = () => {
    if (!editEdge) return
    setEdges((prev) => prev.filter((ed) => ed.id !== editEdge.id))
    setDirty(true)
    setEditEdge(null)
  }

  if (!cwd) {
    return (
      <div className="xhf-root">
        <div className="xhf-empty">
          <FlowchartSvgIcon size={28} />
          <div className="xhf-empty-title">当前会话未绑定工作区</div>
          <div className="xhf-empty-sub">选择工作区后，流程图将自动读写当前工作区 flowcharts/ 目录下的 .flow.json 文件。</div>
        </div>
      </div>
    )
  }

  return (
    <div className="xhf-root" data-xiahua-flowchart="ready">
      {/* 第一行：文件切换、新建/重命名/删除、保存 */}
      <div className="xhf-bar">
        <div className="xhf-bar-group">
          <select
            className="xhf-select"
            value={activeFile}
            onChange={(e) => { if (e.target.value) void loadFile(e.target.value) }}
            title="切换当前工作区 flowcharts/ 下的流程图"
          >
            {files.length === 0 ? <option value="">暂无流程图文件</option> : null}
            {files.map((f) => (
              <option key={f.file} value={f.file}>
                {f.title || f.file}（{f.nodeCount} 节点）
              </option>
            ))}
          </select>
          <button
            type="button"
            className="xhf-btn"
            onClick={() => setFileModal({ mode: 'create', value: '' })}
            title="新建通用流程图"
          >
            + 新建
          </button>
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
                onClick={() => void handleDeleteActive()}
                title="删除当前流程图"
              >
                删除
              </button>
            </>
          ) : null}
        </div>
        <div className="xhf-bar-group">
          <button
            type="button"
            className={dirty ? 'xhf-btn xhf-btn-primary' : 'xhf-btn'}
            disabled={!activeFile || saving}
            onClick={() => void handleSave()}
            title="保存当前流程图 (Ctrl+S)"
          >
            {dirty ? <span className="xhf-dirty-dot" /> : null}
            {saving ? '保存中...' : '保存'}
          </button>
        </div>
      </div>

      {/* 第二行：5 类通用节点添加 + dagre 自动排版 + Mermaid / PNG 导出 */}
      {activeFile ? (
        <div className="xhf-bar xhf-bar-secondary">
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
              title="使用 dagre 一键自动排版"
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
              title="导出高清 PNG 图片"
            >
              导出 PNG
            </button>
          </div>
        </div>
      ) : null}

      {/* 画布主区 */}
      <div className="xhf-canvas-wrap">
        {!activeFile ? (
          <div className="xhf-empty">
            <FlowchartSvgIcon size={32} />
            <div className="xhf-empty-title">还没有策划流程图</div>
            <div className="xhf-empty-sub">
              点击下方按钮新建流程图，或直接在左侧对话里对虾滑说「帮我生成一张 Boss 三阶段状态机流程图」，AI 将自动排版并实时渲染到此画布。
            </div>
            <button
              type="button"
              className="xhf-btn xhf-btn-primary"
              onClick={() => setFileModal({ mode: 'create', value: '新玩法流程图' })}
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
                })
              }}
              onEdgeDoubleClick={(_e, edge) => {
                setEditEdge({ id: edge.id, label: String(edge.label || '') })
              }}
              deleteKeyCode={['Backspace', 'Delete']}
              colorMode={isDark ? 'dark' : 'light'}
              fitView
              fitViewOptions={{ padding: 0.22 }}
              proOptions={{ hideAttribution: true }}
            >
              <Background gap={18} size={1} color={isDark ? '#2c2d32' : '#e5e7eb'} />
              <Controls showInteractive={false} />
              <MiniMap pannable zoomable nodeStrokeWidth={2} style={{ width: 112, height: 78 }} />
              <FitViewTrigger fitToken={fitToken} />
            </ReactFlow>
          </ReactFlowProvider>
        )}

        {/* 双击节点编辑弹窗 */}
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

        {/* 双击连线编辑弹窗 */}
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

        {/* 新建 / 重命名弹窗 */}
        {fileModal ? (
          <div className="xhf-dialog-backdrop" onClick={() => setFileModal(null)}>
            <form className="xhf-dialog" onClick={(e) => e.stopPropagation()} onSubmit={handleSubmitFileModal}>
              <div className="xhf-dialog-title">{fileModal.mode === 'create' ? '新建流程图' : '重命名流程图'}</div>
              <div className="xhf-field">
                <label>名称（自动保存为 .flow.json）</label>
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
  )
}

export function apply(ctx) {
  const eventListeners = new Set()
  let lastCanvasState = {
    cwd: '',
    activeFile: '',
    title: '',
    direction: 'TB',
    fileCount: 0,
    nodeCount: 0,
    edgeCount: 0,
    dirty: false,
  }

  const subscribeEvents = (fn) => {
    eventListeners.add(fn)
    return () => { eventListeners.delete(fn) }
  }

  const emitEvent = (evt) => {
    for (const fn of eventListeners) {
      try { fn(evt) } catch { /* ignore */ }
    }
  }

  const ensureConversationVisible = () => {
    try {
      const layout = ctx.get('layout')
      if (layout?.panelInfo?.getSnapshot?.()?.activePanelId !== null) {
        layout?.selectPanel?.(null)
      }
    } catch { /* ignore */ }
  }

  const openFlowchartTab = (file) => {
    ensureConversationVisible()
    const mounted = ctx.sidebarRight.mounted.getSnapshot()
    if (!mounted) return { ok: false, reason: 'no-session' }
    try {
      ctx.sidebarRight.openTab(
        FLOW_KIND,
        typeof file === 'string' && file ? { params: { file } } : undefined,
      )
      return { ok: true, expanded: true }
    } catch (err) {
      return { ok: false, reason: err instanceof Error ? err.message : String(err) }
    }
  }

  function FlowchartBody(props) {
    const { useTabInfo, sessionId, useSessions } = props
    const { tab } = useTabInfo()
    const cwd = useSessions((sessions) => selectSessionDirectory(sessions, sessionId))
    const report = useCallback((st) => { lastCanvasState = st }, [])
    return <FlowchartCanvasApp cwd={cwd} tab={tab} subscribeEvents={subscribeEvents} onStateReport={report} />
  }

  // 1. 注册快捷键（可选，不阻塞主注册）
  ctx.inject(['shortcuts'], (sCtx) => {
    sCtx.effect(() => sCtx.shortcuts.register({
      id: SHORTCUT_ID,
      label: () => '流程图',
      aliases: ['flowchart', 'state machine', 'xiahua flowchart', '流程图', '状态机'],
      defaults: {
        'desktop:macos': { code: 'KeyF', modifiers: ['primary', 'shift'] },
        'desktop:windows': { code: 'KeyF', modifiers: ['primary', 'shift'] },
        'desktop:linux': { code: 'KeyF', modifiers: ['primary', 'shift'] },
        'web:macos': { code: 'KeyF', modifiers: ['primary', 'alt'] },
        'web:windows': { code: 'KeyF', modifiers: ['primary', 'alt'] },
      },
      regions: ['page', 'editable', 'terminal'],
      modals: [],
      resolve: ({ target: element }) => {
        const target = sCtx.sidebarRight.commandTarget(element)
        if (target === undefined) return { status: 'blocked', reason: '请先打开一个会话' }
        return {
          status: 'handled',
          run: () => { sCtx.sidebarRight.openTabFromTarget(FLOW_KIND, target) },
        }
      },
    }), 'xiahua-flowchart: shortcut')
  })

  // 2. 注册为 DSH 右侧边栏一等标签页（Guide 入口）
  ctx.effect(() => ctx.sidebarRightTabs.register({
    id: FLOW_ID,
    kind: FLOW_KIND,
    priority: 'extension',
    title: () => '流程图',
    guide: [{
      id: 'flowchart',
      commandId: SHORTCUT_ID,
      order: 6,
      title: () => '流程图',
      description: () => '通用玩法循环、Boss 状态机与任务分支设计画布',
      icon: FlowchartGuideIcon,
    }],
  }), 'xiahua-flowchart: tab type')

  // 3. 注册标签主体与标题芯片插槽
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
    { name: 'sidebar.right.pane.tab', key: FLOW_ID },
    FlowchartBody,
  )), 'xiahua-flowchart: tab body')

  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register(
    { name: 'sidebar.right.pane.tab.title', key: FLOW_ID },
    FlowchartTitle,
  )), 'xiahua-flowchart: tab title')

  // 4. 订阅 SSE：AI 通过 xiahua_flowchart 生成或保存时自动展开右侧画布并刷新
  ctx.effect(() => {
    if (typeof EventSource === 'undefined') return undefined
    let es = null
    let closed = false
    let timer = null

    const connect = () => {
      if (closed) return
      try {
        es = new EventSource(`${API_BASE}/events`)
        es.onmessage = (event) => {
          try {
            const payload = JSON.parse(event.data)
            if (!payload || payload.type === 'ready') return
            if (payload.openInSidebar && payload.file) {
              openFlowchartTab(payload.file)
            }
            emitEvent(payload)
          } catch { /* ignore */ }
        }
        es.onerror = () => {
          try { es?.close() } catch { /* ignore */ }
          es = null
          if (!closed) timer = setTimeout(connect, 3000)
        }
      } catch { /* ignore */ }
    }

    connect()
    return () => {
      closed = true
      if (timer) clearTimeout(timer)
      try { es?.close() } catch { /* ignore */ }
    }
  }, 'xiahua-flowchart: sse sync')

  // 5. 暴露给外层 Electron 顶栏「流程图」按钮的桥接
  ctx.effect(() => {
    const bridge = {
      openFlowchart: openFlowchartTab,
      toggleFlowchart() {
        ensureConversationVisible()
        const mounted = ctx.sidebarRight.mounted.getSnapshot()
        if (!mounted) return { ok: false, reason: 'no-session' }
        try {
          const expanded = ctx.sidebarRight.isExpanded()
          const active = ctx.sidebarRight.active()
          if (expanded && active?.kind === FLOW_KIND) {
            ctx.sidebarRight.toggleExpanded()
            return { ok: true, expanded: false }
          }
          ctx.sidebarRight.openTab(FLOW_KIND)
          return { ok: true, expanded: true }
        } catch (err) {
          return { ok: false, reason: err instanceof Error ? err.message : String(err) }
        }
      },
      getState() {
        try {
          const mounted = Boolean(ctx.sidebarRight.mounted.getSnapshot())
          const expanded = Boolean(mounted && ctx.sidebarRight.isExpanded())
          const activeKind = mounted ? ctx.sidebarRight.active()?.kind : undefined
          return { mounted, expanded, activeKind, canvas: lastCanvasState }
        } catch {
          return { mounted: false, expanded: false, activeKind: undefined, canvas: lastCanvasState }
        }
      },
    }
    window.__XIAHUA_FLOWCHART_BRIDGE__ = bridge
    return () => {
      if (window.__XIAHUA_FLOWCHART_BRIDGE__ === bridge) {
        delete window.__XIAHUA_FLOWCHART_BRIDGE__
      }
    }
  }, 'xiahua-flowchart: window bridge')

  // 6. 注入打包内联的 @xyflow/react + 虾滑流程图样式
  ctx.effect(() => {
    const cssText = typeof __XIAHUA_FLOWCHART_CSS__ === 'string' ? __XIAHUA_FLOWCHART_CSS__ : ''
    if (!cssText) return undefined
    const style = document.createElement('style')
    style.dataset.xiahuaFlowchartStyle = 'v1'
    style.textContent = cssText
    document.head.appendChild(style)
    return () => { style.remove() }
  }, 'xiahua-flowchart: styles')
}
