/* global window, document, fetch, navigator, localStorage */
/**
 * 虾滑 V2 独立策划表格面板插件 — DeepSeek Harness 客户端模块（./client）。
 *
 * 架构与交互说明：
 * 1. 完全解耦于 DeepSeek Harness 原生右侧边栏（不依赖 ui-sidebar-right / ui-session），
 *    无论当前是否打开会话、是否展开 DSH 原生右侧栏，均可独立使用；
 * 2. 在右上角操作图标区（与 DSH 分屏 / 全屏 / 右侧边栏按钮同排对齐）提供独立切换按钮，
 *    点击后在视口最右侧展开独立停靠面板，并通过收缩 #root 宽度让 DSH 原生三栏布局自动重排，零遮挡；
 * 3. 数据源直接调用受鉴权的 GET /xiahua/tables（实时读取「设置 → 游戏项目」中当前环境的表格目录），
 *    并监听 xiahua:settings-changed 事件在切换环境或修改目录后自动刷新；
 * 4. 暴露 window.__XIAHUA_TABLES_BRIDGE__ 供外层 Electron 壳顶栏按钮与搜索框联动。
 */
window.__ModuleLoader__.load({
  id: 'xiahua-tables',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    const React = require('react')
    let createPortal = null
    try {
      const ReactDOM = require('react-dom')
      if (ReactDOM && typeof ReactDOM.createPortal === 'function') {
        createPortal = ReactDOM.createPortal
      }
    } catch {
      createPortal = null
    }

    const h = React.createElement
    const { useState, useEffect, useCallback, useMemo, useRef } = React

    const API_BASE = '/xiahua/tables'
    const SHORTCUT_ID = 'xiahua.tables.panel'
    const STORAGE_OPEN_KEY = 'xiahua:tables:open:v2'
    const STORAGE_WIDTH_KEY = 'xiahua:tables:width:v2'
    const DEFAULT_PANEL_WIDTH = 316
    const MIN_PANEL_WIDTH = 240
    const MAX_PANEL_WIDTH = 520

    const inject = ['slots']

    function readSavedOpen() {
      try {
        return localStorage.getItem(STORAGE_OPEN_KEY) === '1'
      } catch {
        return false
      }
    }

    function saveOpen(open) {
      try {
        localStorage.setItem(STORAGE_OPEN_KEY, open ? '1' : '0')
      } catch {
        // ignore storage errors
      }
    }

    function clampWidth(val) {
      const num = Number(val)
      if (!Number.isFinite(num)) return DEFAULT_PANEL_WIDTH
      return Math.max(MIN_PANEL_WIDTH, Math.min(MAX_PANEL_WIDTH, Math.round(num)))
    }

    function readSavedWidth() {
      try {
        const raw = localStorage.getItem(STORAGE_WIDTH_KEY)
        if (!raw) return DEFAULT_PANEL_WIDTH
        return clampWidth(Number(raw))
      } catch {
        return DEFAULT_PANEL_WIDTH
      }
    }

    function saveWidth(w) {
      try {
        localStorage.setItem(STORAGE_WIDTH_KEY, String(clampWidth(w)))
      } catch {
        // ignore storage errors
      }
    }

    function formatSize(bytes) {
      if (!Number.isFinite(bytes) || bytes <= 0) return ''
      if (bytes < 1024) return `${bytes} B`
      if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
      return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    }

    function shortFolderLabel(fullPath) {
      const clean = String(fullPath || '').trim()
      if (clean.length <= 36) return clean
      const sepChar = clean.includes('\\') ? '\\' : '/'
      const parts = clean.split(/[/\\]+/).filter(Boolean)
      if (parts.length <= 2) return clean
      const head = clean.startsWith('/') ? `/${parts[0]}` : parts[0]
      const tail = parts.slice(-2).join(sepChar)
      return `${head}${sepChar}...${sepChar}${tail}`
    }

    async function apiFetch(path, options = {}) {
      const res = await fetch(`${API_BASE}${path}`, {
        credentials: 'same-origin',
        headers: {
          'content-type': 'application/json',
          ...(options.headers || {}),
        },
        ...options,
      })
      const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }))
      if (!res.ok || data?.ok === false) {
        throw new Error(data?.error || `请求失败（HTTP ${res.status}）`)
      }
      return data
    }

    /** 将扁平表格文件列表构造成按目录分层的树 */
    function buildTableTree(files, query) {
      const needle = String(query || '').trim().toLowerCase()
      const filtered = needle
        ? files.filter((f) =>
            String(f.relPath || '').toLowerCase().includes(needle)
            || String(f.name || '').toLowerCase().includes(needle),
          )
        : files

      const root = { kind: 'dir', path: '', name: '', dirs: new Map(), files: [], count: 0 }
      for (const file of filtered) {
        const parts = String(file.relPath || file.name).split('/')
        let node = root
        node.count += 1
        for (let i = 0; i < parts.length - 1; i += 1) {
          const seg = parts[i]
          const dirPath = parts.slice(0, i + 1).join('/')
          let child = node.dirs.get(seg)
          if (!child) {
            child = { kind: 'dir', path: dirPath, name: seg, dirs: new Map(), files: [], count: 0 }
            node.dirs.set(seg, child)
          }
          child.count += 1
          node = child
        }
        node.files.push(file)
      }

      const allDirPaths = []
      const firstLevelDirPaths = []
      const toSorted = (node, depth) => {
        const dirs = [...node.dirs.values()]
          .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }))
          .map((d) => {
            allDirPaths.push(d.path)
            if (depth === 0) firstLevelDirPaths.push(d.path)
            return toSorted(d, depth + 1)
          })
        return { kind: 'dir', path: node.path, name: node.name, count: node.count, dirs, files: node.files }
      }

      return {
        tree: toSorted(root, 0),
        matchedCount: filtered.length,
        allDirPaths,
        firstLevelDirPaths,
      }
    }

    // ─── Icons (15px / 14px outline, matching DSH icon stroke weight) ────────

    function TableIcon({ size = 15, className }) {
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 16 16',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.15,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          className,
          'aria-hidden': 'true',
        },
        h('rect', { x: '2.1', y: '2.3', width: '11.8', height: '11.4', rx: '1.8' }),
        h('path', { d: 'M2.1 5.9h11.8M2.1 9.8h11.8M6.2 5.9v7.8M10.1 5.9v7.8' }),
      )
    }

    function SearchIcon() {
      return h(
        'svg',
        {
          width: 13, height: 13, viewBox: '0 0 16 16', fill: 'none',
          stroke: 'currentColor', strokeWidth: 1.45, strokeLinecap: 'round', strokeLinejoin: 'round',
          'aria-hidden': 'true',
        },
        h('circle', { cx: '7.2', cy: '7.2', r: '4.5' }),
        h('path', { d: 'm10.7 10.7 3 3' }),
      )
    }

    function RefreshIcon({ spinning }) {
      return h(
        'svg',
        {
          width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none',
          stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round',
          className: spinning ? 'xht-spin' : undefined,
          'aria-hidden': 'true',
        },
        h('path', { d: 'M13 8a5 5 0 1 1-1.3-3.36' }),
        h('path', { d: 'M13 3.2v2.7h-2.7' }),
      )
    }

    function FolderIcon({ size = 14 }) {
      return h(
        'svg',
        {
          width: size, height: size, viewBox: '0 0 16 16', fill: 'none',
          stroke: 'currentColor', strokeWidth: 1.35, strokeLinecap: 'round', strokeLinejoin: 'round',
          'aria-hidden': 'true',
        },
        h('path', { d: 'M2 4.2A1.4 1.4 0 0 1 3.4 2.8h2.9l1.3 1.5h5a1.4 1.4 0 0 1 1.4 1.4v6.1a1.4 1.4 0 0 1-1.4 1.4H3.4A1.4 1.4 0 0 1 2 11.8V4.2Z' }),
      )
    }

    function FolderOpenIcon() {
      return h(
        'svg',
        {
          width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none',
          stroke: 'currentColor', strokeWidth: 1.35, strokeLinecap: 'round', strokeLinejoin: 'round',
          'aria-hidden': 'true',
        },
        h('path', { d: 'M2 4.2A1.3 1.3 0 0 1 3.3 2.9h2.7l1.3 1.4h4.9a1.2 1.2 0 0 1 1.2 1.2V6.6H3.8l-1.5 5.4A1.2 1.2 0 0 1 2 11.3V4.2Z' }),
        h('path', { d: 'M2.3 12.1 3.9 6.6h10.2l-1.5 5.2a1.2 1.2 0 0 1-1.15.9H3.1a.85.85 0 0 1-.8-.6Z' }),
      )
    }

    function SettingsIcon() {
      return h(
        'svg',
        {
          width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none',
          stroke: 'currentColor', strokeWidth: 1.35, strokeLinecap: 'round', strokeLinejoin: 'round',
          'aria-hidden': 'true',
        },
        h('circle', { cx: '8', cy: '8', r: '2.2' }),
        h('path', { d: 'M13.1 9.6a1.1 1.1 0 0 0 .22 1.22l.04.04a1.33 1.33 0 1 1-1.88 1.88l-.04-.04a1.1 1.1 0 0 0-1.22-.22 1.1 1.1 0 0 0-.67 1.01v.11a1.33 1.33 0 1 1-2.66 0v-.06a1.1 1.1 0 0 0-.72-1.01 1.1 1.1 0 0 0-1.22.22l-.04.04a1.33 1.33 0 1 1-1.88-1.88l.04-.04a1.1 1.1 0 0 0 .22-1.22 1.1 1.1 0 0 0-1.01-.67H2.1a1.33 1.33 0 1 1 0-2.66h.06a1.1 1.1 0 0 0 1.01-.72 1.1 1.1 0 0 0-.22-1.22l-.04-.04a1.33 1.33 0 1 1 1.88-1.88l.04.04a1.1 1.1 0 0 0 1.22.22h.05a1.1 1.1 0 0 0 .67-1.01V2.1a1.33 1.33 0 1 1 2.66 0v.06a1.1 1.1 0 0 0 .67 1.01 1.1 1.1 0 0 0 1.22-.22l.04-.04a1.33 1.33 0 1 1 1.88 1.88l-.04.04a1.1 1.1 0 0 0-.22 1.22v.05a1.1 1.1 0 0 0 1.01.67h.11a1.33 1.33 0 1 1 0 2.66h-.06a1.1 1.1 0 0 0-1.01.67Z' }),
      )
    }

    function ChevronIcon({ expanded }) {
      return h(
        'svg',
        {
          width: 12, height: 12, viewBox: '0 0 16 16', fill: 'none',
          stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round',
          className: expanded ? 'xht-chevron xht-chevron-open' : 'xht-chevron',
          'aria-hidden': 'true',
        },
        h('path', { d: 'M6 3.8 10.2 8 6 12.2' }),
      )
    }

    function CollapseAllIcon() {
      return h(
        'svg',
        {
          width: 13, height: 13, viewBox: '0 0 16 16', fill: 'none',
          stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round',
          'aria-hidden': 'true',
        },
        h('path', { d: 'M4.5 6.2 8 3l3.5 3.2M4.5 9.8 8 13l3.5-3.2' }),
      )
    }

    function CopyIcon() {
      return h(
        'svg',
        {
          width: 12, height: 12, viewBox: '0 0 16 16', fill: 'none',
          stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round',
          'aria-hidden': 'true',
        },
        h('rect', { x: '5.5', y: '5.5', width: '7.5', height: '7.5', rx: '1.2' }),
        h('path', { d: 'M10.5 5.5V4.2A1.2 1.2 0 0 0 9.3 3H4.2A1.2 1.2 0 0 0 3 4.2v5.1a1.2 1.2 0 0 0 1.2 1.2h1.3' }),
      )
    }

    function ExternalOpenIcon() {
      return h(
        'svg',
        {
          width: 12, height: 12, viewBox: '0 0 16 16', fill: 'none',
          stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round',
          'aria-hidden': 'true',
        },
        h('path', { d: 'M6.5 3.5H4a1.5 1.5 0 0 0-1.5 1.5v7A1.5 1.5 0 0 0 4 13.5h7a1.5 1.5 0 0 0 1.5-1.5V9.5' }),
        h('path', { d: 'M9.5 2.5h4v4M13.3 2.7 7.8 8.2' }),
      )
    }

    function LocateIcon() {
      return h(
        'svg',
        {
          width: 12, height: 12, viewBox: '0 0 16 16', fill: 'none',
          stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round',
          'aria-hidden': 'true',
        },
        h('path', { d: 'M2.2 4.4A1.2 1.2 0 0 1 3.4 3.2h2.8l1.2 1.3h5.2a1.2 1.2 0 0 1 1.2 1.2v6.1a1.2 1.2 0 0 1-1.2 1.2H3.4a1.2 1.2 0 0 1-1.2-1.2V4.4Z' }),
      )
    }

    // ─── Plugin Apply ────────────────────────────────────────────────────────

    function apply(ctx) {
      // 共享外部控制订阅器（供 Electron 顶栏、快捷键、Settings 联动调用）
      let controller = null
      let lastState = {
        mounted: false,
        expanded: readSavedOpen(),
        width: readSavedWidth(),
        profileId: '',
        profileName: '',
        excelFolder: '',
        exists: false,
        scan: { status: 'idle', count: 0, ms: 0, error: '' },
      }

      function IndependentTablesOverlay() {
        const [open, setOpen] = useState(() => readSavedOpen())
        const [width, setWidth] = useState(() => readSavedWidth())
        const [resizing, setResizing] = useState(false)

        const [loading, setLoading] = useState(false)
        const [errorText, setErrorText] = useState('')
        const [data, setData] = useState({
          profileId: '',
          profileName: '',
          excelFolder: '',
          exists: false,
          truncated: false,
          ms: 0,
          totalCount: 0,
          files: [],
        })
        const [query, setQuery] = useState('')
        const [expandedDirs, setExpandedDirs] = useState(() => new Set())
        const [selectedRelPath, setSelectedRelPath] = useState('')
        const [copiedPath, setCopiedPath] = useState('')
        const [toastMsg, setToastMsg] = useState('')

        const inputRef = useRef(null)
        const openRef = useRef(open)
        openRef.current = open
        const widthRef = useRef(width)
        widthRef.current = width
        const hasLoadedOnceRef = useRef(false)
        const scanVersionRef = useRef(0)
        const toastTimerRef = useRef(null)

        const flashToast = useCallback((msg) => {
          setToastMsg(msg)
          if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
          toastTimerRef.current = setTimeout(() => setToastMsg(''), 2000)
        }, [])

        // 同步 body 布局属性与 CSS 变量（让 #root 宽度与右侧独立面板无缝协同）
        useEffect(() => {
          document.documentElement.style.setProperty('--xiahua-tables-panel-width', `${width}px`)
          document.body.toggleAttribute('data-xiahua-tables-open', open)
          saveOpen(open)
          lastState = { ...lastState, mounted: true, expanded: open, width }
        }, [open, width])

        useEffect(() => {
          document.body.toggleAttribute('data-xiahua-tables-resizing', resizing)
        }, [resizing])

        useEffect(() => () => {
          document.body.removeAttribute('data-xiahua-tables-open')
          document.body.removeAttribute('data-xiahua-tables-resizing')
          if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
        }, [])

        // 拉取当前活跃环境（设置 → 游戏项目）的表格目录清单
        const fetchTables = useCallback(async (forceRefresh = false) => {
          const seq = ++scanVersionRef.current
          setLoading(true)
          setErrorText('')
          lastState = {
            ...lastState,
            mounted: true,
            scan: { ...lastState.scan, status: 'scanning', error: '' },
          }
          try {
            const res = await apiFetch(forceRefresh ? '?refresh=1' : '')
            if (seq !== scanVersionRef.current) return
            const files = Array.isArray(res.files) ? res.files : []
            setData({
              profileId: res.profileId || '',
              profileName: res.profileName || '默认环境',
              excelFolder: res.excelFolder || '',
              exists: Boolean(res.exists),
              truncated: Boolean(res.truncated),
              ms: Number(res.ms || 0),
              totalCount: files.length,
              files,
            })
            hasLoadedOnceRef.current = true
            lastState = {
              mounted: true,
              expanded: openRef.current,
              width: widthRef.current,
              profileId: res.profileId || '',
              profileName: res.profileName || '默认环境',
              excelFolder: res.excelFolder || '',
              exists: Boolean(res.exists),
              scan: {
                status: 'done',
                count: files.length,
                ms: Number(res.ms || 0),
                error: '',
              },
            }

            // 首次或切换目录时智能初始化展开状态：一级子目录 <= 6 个时自动展开，避免大目录刷屏
            setExpandedDirs((prev) => {
              const firstLevel = new Set()
              for (const f of files) {
                const idx = String(f.relPath || '').indexOf('/')
                if (idx > 0) firstLevel.add(f.relPath.slice(0, idx))
              }
              if (prev.size > 0 && !forceRefresh) {
                const kept = new Set()
                for (const p of prev) {
                  if (files.some((f) => f.dir === p || f.dir.startsWith(`${p}/`))) kept.add(p)
                }
                if (kept.size > 0) return kept
              }
              if (firstLevel.size > 0 && firstLevel.size <= 6) return firstLevel
              return new Set()
            })
            setLoading(false)
          } catch (err) {
            if (seq !== scanVersionRef.current) return
            const msg = err instanceof Error ? err.message : String(err)
            setErrorText(msg)
            lastState = {
              ...lastState,
              mounted: true,
              scan: { status: 'error', count: 0, ms: 0, error: msg },
            }
            setLoading(false)
          }
        }, [])

        // 面板打开时若尚未加载过则立即扫描；若关闭状态则延迟加载保持首屏零开销
        useEffect(() => {
          if (open && !hasLoadedOnceRef.current) {
            void fetchTables(false)
          }
        }, [open, fetchTables])

        // 监听「设置 → 游戏项目」环境切换或目录保存事件，立即强制刷新表格列表
        useEffect(() => {
          const onSettingsChanged = () => {
            if (openRef.current || hasLoadedOnceRef.current) {
              void fetchTables(true)
            }
          }
          window.addEventListener('xiahua:settings-changed', onSettingsChanged)
          return () => {
            window.removeEventListener('xiahua:settings-changed', onSettingsChanged)
          }
        }, [fetchTables])

        // 绑定外部控制器（供 Electron 顶栏与快捷键使用）
        useEffect(() => {
          controller = {
            openTables(nextQuery) {
              setOpen(true)
              if (typeof nextQuery === 'string') {
                setQuery(nextQuery)
              }
              if (!hasLoadedOnceRef.current) {
                void fetchTables(false)
              }
              setTimeout(() => {
                if (typeof nextQuery === 'string') inputRef.current?.focus()
              }, 60)
              return { ok: true, expanded: true }
            },
            closeTables() {
              setOpen(false)
              return { ok: true, expanded: false }
            },
            toggleTables() {
              const next = !openRef.current
              setOpen(next)
              if (next && !hasLoadedOnceRef.current) {
                void fetchTables(false)
              }
              return { ok: true, expanded: next }
            },
            refresh() {
              void fetchTables(true)
              return { ok: true }
            },
            getState() {
              return { ...lastState, expanded: openRef.current, width: widthRef.current }
            },
          }
          return () => {
            controller = null
          }
        }, [fetchTables])

        // 左侧边缘拖拽调宽
        const onResizePointerDown = useCallback((e) => {
          if (e.button !== 0) return
          e.preventDefault()
          const startX = e.clientX
          const startWidth = widthRef.current
          setResizing(true)

          const onMove = (ev) => {
            const dx = startX - ev.clientX
            const nextWidth = clampWidth(startWidth + dx)
            widthRef.current = nextWidth
            setWidth(nextWidth)
          }
          const onUp = () => {
            setResizing(false)
            saveWidth(widthRef.current)
            window.removeEventListener('pointermove', onMove)
            window.removeEventListener('pointerup', onUp)
            window.removeEventListener('pointercancel', onUp)
          }
          window.addEventListener('pointermove', onMove)
          window.addEventListener('pointerup', onUp)
          window.addEventListener('pointercancel', onUp)
        }, [])

        const { tree, matchedCount, allDirPaths } = useMemo(
          () => buildTableTree(data.files, query),
          [data.files, query],
        )

        const isSearching = query.trim().length > 0

        const toggleDir = useCallback((dirPath) => {
          setExpandedDirs((prev) => {
            const next = new Set(prev)
            if (next.has(dirPath)) next.delete(dirPath)
            else next.add(dirPath)
            return next
          })
        }, [])

        const toggleAllDirs = useCallback(() => {
          setExpandedDirs((prev) => (prev.size > 0 ? new Set() : new Set(allDirPaths)))
        }, [allDirPaths])

        const openProjectSettings = useCallback(() => {
          const sb = window.__XIAHUA_SETTINGS_BRIDGE__
          if (sb && typeof sb.openSettingsTab === 'function') {
            sb.openSettingsTab('xiahua-game-project')
          } else {
            flashToast('请点击左下角「设置 → 游戏项目」配置表格目录')
          }
        }, [flashToast])

        const openFolderInOS = useCallback(async () => {
          try {
            await apiFetch('/open', {
              method: 'POST',
              body: JSON.stringify({ scope: 'folder' }),
            })
          } catch (err) {
            flashToast(err instanceof Error ? err.message : '打开目录失败')
          }
        }, [flashToast])

        const openFileInOS = useCallback(async (file, scope = 'file') => {
          try {
            await apiFetch('/open', {
              method: 'POST',
              body: JSON.stringify({ scope, relPath: file.relPath }),
            })
            if (scope === 'file') flashToast(`正在打开 ${file.name}`)
          } catch (err) {
            flashToast(err instanceof Error ? err.message : '打开文件失败')
          }
        }, [flashToast])

        const openFileInEditorOrOS = useCallback((file) => {
          const hostIpc = window.__XIAHUA_HOST_IPC__
          if (hostIpc && typeof hostIpc.openTableInEditor === 'function' && file.absPath) {
            hostIpc.openTableInEditor({
              filePath: file.absPath,
              fileName: file.name,
              relPath: file.relPath,
              projectName: data.profileName || '',
            })
            return
          }
          void openFileInOS(file, 'file')
        }, [data.profileName, openFileInOS])

        const copyFilePath = useCallback((e, file) => {
          e.stopPropagation()
          const text = file.absPath || file.relPath
          try {
            navigator.clipboard?.writeText(text)
            setCopiedPath(file.relPath)
            flashToast('已复制表格完整路径')
            setTimeout(() => setCopiedPath((cur) => (cur === file.relPath ? '' : cur)), 1600)
          } catch {
            flashToast('复制失败')
          }
        }, [flashToast])

        const renderTreeNodes = (node, depth) => {
          const rows = []
          for (const dir of node.dirs) {
            const isOpen = isSearching || expandedDirs.has(dir.path)
            rows.push(
              h(
                'button',
                {
                  key: `d:${dir.path}`,
                  type: 'button',
                  className: 'xht-row xht-dir-row',
                  style: { paddingLeft: `${10 + depth * 14}px` },
                  onClick: () => toggleDir(dir.path),
                  title: dir.path,
                },
                h(ChevronIcon, { expanded: isOpen }),
                h('span', { className: 'xht-icon xht-folder-icon' }, h(FolderIcon, { size: 13 })),
                h('span', { className: 'xht-name' }, dir.name),
                h('span', { className: 'xht-dir-count' }, String(dir.count)),
              ),
            )
            if (isOpen) rows.push(...renderTreeNodes(dir, depth + 1))
          }

          for (const file of node.files) {
            const isCopied = copiedPath === file.relPath
            const isSelected = selectedRelPath === file.relPath
            const sizeLabel = formatSize(file.size)
            const hasEmbeddedEditor = Boolean(window.__XIAHUA_HOST_IPC__?.openTableInEditor)
            const actionHint = hasEmbeddedEditor ? '双击在虾滑表格编辑器中打开' : '双击使用默认程序打开'
            const tip = sizeLabel ? `${file.relPath}（${sizeLabel}）\n${actionHint}` : `${file.relPath}\n${actionHint}`
            rows.push(
              h(
                'div',
                {
                  key: `f:${file.relPath}`,
                  role: 'button',
                  tabIndex: 0,
                  className: isSelected ? 'xht-row xht-file-row xht-file-selected' : 'xht-row xht-file-row',
                  style: { paddingLeft: `${14 + depth * 14}px` },
                  onClick: () => setSelectedRelPath(file.relPath),
                  onDoubleClick: () => openFileInEditorOrOS(file),
                  onKeyDown: (e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      openFileInEditorOrOS(file)
                    }
                  },
                  title: tip,
                },
                h('span', { className: 'xht-icon xht-file-icon' }, h(TableIcon, { size: 13 })),
                h('span', { className: 'xht-name' }, file.name),
                h(
                  'span',
                  {
                    className: file.ext === 'CSV' || file.ext === 'TSV'
                      ? 'xht-ext xht-ext-csv'
                      : 'xht-ext xht-ext-xlsx',
                  },
                  isCopied ? '已复制' : file.ext,
                ),
                h(
                  'span',
                  { className: 'xht-file-actions' },
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'xht-mini-btn',
                      title: '复制完整路径',
                      onClick: (e) => copyFilePath(e, file),
                    },
                    h(CopyIcon),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'xht-mini-btn',
                      title: '在资源管理器中定位',
                      onClick: (e) => {
                        e.stopPropagation()
                        void openFileInOS(file, 'reveal')
                      },
                    },
                    h(LocateIcon),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'xht-mini-btn',
                      title: '用系统默认程序打开',
                      onClick: (e) => {
                        e.stopPropagation()
                        void openFileInOS(file, 'file')
                      },
                    },
                    h(ExternalOpenIcon),
                  ),
                ),
              ),
            )
          }
          return rows
        }

        const totalCount = data.files.length
        const hasValidFolder = Boolean(data.excelFolder && data.exists)

        const content = h(
          React.Fragment,
          null,
          // 1. 独立右上角开关按钮（始终固定在 top: 10px; right: 10px，与 DSH 顶部图标同排对齐）
          h(
            'button',
            {
              type: 'button',
              className: open ? 'xht-toggle-btn xht-toggle-btn-open' : 'xht-toggle-btn',
              'data-xiahua-tables-toggle': 'true',
              'aria-expanded': open,
              'aria-label': open ? '收起策划表格面板' : '展开策划表格面板',
              title: open ? '收起策划表格' : '展开策划表格（项目配置表目录）',
              onClick: () => {
                const next = !open
                setOpen(next)
                if (next && !hasLoadedOnceRef.current) {
                  void fetchTables(false)
                }
              },
            },
            h(TableIcon, { size: 15 }),
          ),

          // 2. 独立右侧停靠面板（完全独立于 DSH 原生右侧边栏）
          open
            ? h(
              'aside',
              {
                className: 'xht-panel',
                'data-xiahua-tables-panel': 'true',
                'aria-label': '策划表格目录面板',
              },
              // 左侧拖拽调宽把手
              h('div', {
                className: resizing ? 'xht-resize-handle xht-resize-active' : 'xht-resize-handle',
                onPointerDown: onResizePointerDown,
                title: '拖拽调整策划表格面板宽度',
              }),

              // 面板顶部栏（高度与 DSH 顶栏齐平，右侧留出固定开关按钮空间）
              h(
                'div',
                { className: 'xht-header' },
                h(
                  'div',
                  { className: 'xht-header-title-group' },
                  h('span', { className: 'xht-header-title' }, '策划表格'),
                  data.profileName
                    ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'xht-profile-chip',
                        title: `当前项目环境：${data.profileName}（点击前往「设置 → 游戏项目」切换或修改）`,
                        onClick: openProjectSettings,
                      },
                      data.profileName,
                    )
                    : null,
                ),
                h(
                  'div',
                  { className: 'xht-header-actions' },
                  hasValidFolder
                    ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'xht-icon-btn',
                        title: '在系统资源管理器中打开表格目录',
                        onClick: () => void openFolderInOS(),
                      },
                      h(FolderOpenIcon),
                    )
                    : null,
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'xht-icon-btn',
                      title: '配置项目表格目录（设置 → 游戏项目）',
                      onClick: openProjectSettings,
                    },
                    h(SettingsIcon),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'xht-icon-btn',
                      title: '重新扫描项目表格目录',
                      disabled: loading,
                      onClick: () => void fetchTables(true),
                    },
                    h(RefreshIcon, { spinning: loading }),
                  ),
                ),
              ),

              // 搜索与展开控制条
              hasValidFolder
                ? h(
                  'div',
                  { className: 'xht-toolbar' },
                  h(
                    'div',
                    { className: 'xht-search-box' },
                    h('span', { className: 'xht-search-icon' }, h(SearchIcon)),
                    h('input', {
                      ref: inputRef,
                      type: 'text',
                      className: 'xht-search-input',
                      placeholder: '搜索表格名或子目录...',
                      value: query,
                      onChange: (e) => setQuery(e.target.value),
                    }),
                    query
                      ? h(
                        'button',
                        {
                          type: 'button',
                          className: 'xht-clear-btn',
                          title: '清除搜索',
                          onClick: () => {
                            setQuery('')
                            inputRef.current?.focus()
                          },
                        },
                        '×',
                      )
                      : null,
                  ),
                  allDirPaths.length > 0
                    ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'xht-icon-btn xht-toolbar-btn',
                        title: expandedDirs.size > 0 ? '折叠全部目录' : '展开全部目录',
                        onClick: toggleAllDirs,
                      },
                      h(CollapseAllIcon),
                    )
                    : null,
                )
                : null,

              // 绑定目录与统计行
              hasValidFolder
                ? h(
                  'div',
                  { className: 'xht-meta-bar' },
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'xht-meta-path',
                      title: `项目表格目录：${data.excelFolder}\n点击在资源管理器中打开`,
                      onClick: () => void openFolderInOS(),
                    },
                    shortFolderLabel(data.excelFolder),
                  ),
                  h(
                    'span',
                    { className: 'xht-meta-count' },
                    loading
                      ? '扫描中...'
                      : isSearching
                        ? `${matchedCount} / ${totalCount} 张`
                        : `${totalCount} 张表`,
                  ),
                )
                : null,

              // 主体内容区
              h(
                'div',
                { className: 'xht-body' },
                errorText
                  ? h(
                    'div',
                    { className: 'xht-empty' },
                    h('div', { className: 'xht-empty-icon' }, h(TableIcon, { size: 18 })),
                    h('div', { className: 'xht-empty-title' }, '扫描表格目录失败'),
                    h('div', { className: 'xht-empty-desc' }, errorText),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'xht-primary-btn',
                        onClick: () => void fetchTables(true),
                      },
                      '重试扫描',
                    ),
                  )
                  : loading && !hasLoadedOnceRef.current
                    ? h(
                      'div',
                      { className: 'xht-empty' },
                      h('div', { className: 'xht-empty-desc' }, '正在扫描项目表格目录...'),
                    )
                    : !data.excelFolder
                      ? h(
                        'div',
                        { className: 'xht-empty' },
                        h('div', { className: 'xht-empty-icon' }, h(TableIcon, { size: 18 })),
                        h('div', { className: 'xht-empty-title' }, '尚未配置项目表格目录'),
                        h(
                          'div',
                          { className: 'xht-empty-desc' },
                          '请先在「设置 → 游戏项目」中指定当前环境的「表格文件夹」，面板将自动列出目录内的全部策划配置表。',
                        ),
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'xht-primary-btn',
                            onClick: openProjectSettings,
                          },
                          '前往「游戏项目」设置',
                        ),
                      )
                      : !data.exists
                        ? h(
                          'div',
                          { className: 'xht-empty' },
                          h('div', { className: 'xht-empty-icon' }, h(TableIcon, { size: 18 })),
                          h('div', { className: 'xht-empty-title' }, '配置的表格目录不存在'),
                          h('div', { className: 'xht-empty-path' }, data.excelFolder),
                          h(
                            'div',
                            { className: 'xht-empty-desc' },
                            '请检查本地盘符或前往「设置 → 游戏项目」重新选择有效目录。',
                          ),
                          h(
                            'button',
                            {
                              type: 'button',
                              className: 'xht-primary-btn',
                              onClick: openProjectSettings,
                            },
                            '修改表格目录',
                          ),
                        )
                        : matchedCount === 0
                          ? h(
                            'div',
                            { className: 'xht-empty' },
                            h('div', { className: 'xht-empty-icon' }, h(TableIcon, { size: 18 })),
                            h(
                              'div',
                              { className: 'xht-empty-title' },
                              isSearching ? `未找到包含“${query.trim()}”的表格` : '目录下暂无表格文件',
                            ),
                            h(
                              'div',
                              { className: 'xht-empty-desc' },
                              isSearching
                                ? '可尝试其他关键词或清空搜索框'
                                : '支持扫描 .xlsx / .xlsm / .xls / .xlsb / .csv / .tsv 策划配置表',
                            ),
                          )
                          : h(
                            'div',
                            { className: 'xht-tree' },
                            renderTreeNodes(tree, 0),
                            data.truncated
                              ? h('div', { className: 'xht-truncated' }, `已展示前 ${totalCount} 张表格（超出单次上限）`)
                              : null,
                          ),
              ),

              toastMsg
                ? h('div', { className: 'xht-toast', role: 'status' }, toastMsg)
                : null,
            )
            : null,
        )

        // 通过 createPortal 挂到 document.body（与 #root 同级），不受 .frame overflow:hidden 与 stacking context 约束
        if (createPortal && typeof document !== 'undefined' && document.body) {
          return createPortal(content, document.body)
        }
        return content
      }

      // 1. 注册到全局 shell.overlay 插槽（list 类型插槽需使用 id，独立于任何会话与原生右侧边栏）
      ctx.effect(
        () => ctx.slots.inject('shell.overlay', () => ctx.slots.register(
          { name: 'shell.overlay', id: 'xiahua-tables-independent' },
          IndependentTablesOverlay,
        )),
        'xiahua-tables: independent panel',
      )

      // 2. 注册全局快捷键（可选，非阻塞）
      ctx.inject(['shortcuts'], (sCtx) => {
        sCtx.effect(() => sCtx.shortcuts.register({
          id: SHORTCUT_ID,
          label: () => '展开/收起策划表格',
          aliases: ['tables', 'excel', 'xiahua tables', '策划表格', '表格目录'],
          defaults: {
            'desktop:macos': { code: 'KeyE', modifiers: ['primary', 'shift'] },
            'desktop:windows': { code: 'KeyE', modifiers: ['primary', 'shift'] },
            'desktop:linux': { code: 'KeyE', modifiers: ['primary', 'shift'] },
            'web:macos': { code: 'KeyT', modifiers: ['primary', 'alt'] },
            'web:windows': { code: 'KeyT', modifiers: ['primary', 'alt'] },
          },
          regions: ['page', 'editable', 'terminal'],
          modals: [],
          resolve: () => ({
            status: 'handled',
            run: () => { controller?.toggleTables() },
          }),
        }), 'xiahua-tables: shortcut')
      })

      // 3. 暴露给外层 Electron 壳顶栏与自动化验收的轻量桥接
      ctx.effect(() => {
        const bridge = {
          openTables(query) {
            if (!controller) return { ok: false, reason: 'not-mounted' }
            return controller.openTables(query)
          },
          closeTables() {
            if (!controller) return { ok: false, reason: 'not-mounted' }
            return controller.closeTables()
          },
          toggleTables() {
            if (!controller) return { ok: false, reason: 'not-mounted' }
            return controller.toggleTables()
          },
          refresh() {
            if (!controller) return { ok: false, reason: 'not-mounted' }
            return controller.refresh()
          },
          getState() {
            if (!controller) return { ...lastState, mounted: false }
            return controller.getState()
          },
        }
        window.__XIAHUA_TABLES_BRIDGE__ = bridge
        return () => {
          if (window.__XIAHUA_TABLES_BRIDGE__ === bridge) {
            delete window.__XIAHUA_TABLES_BRIDGE__
          }
        }
      }, 'xiahua-tables: window bridge')

      // 4. 注入与 DeepSeek Harness 100% 一致的主题样式 + 精准布局协同规则
      ctx.effect(() => {
        const style = document.createElement('style')
        style.dataset.xiahuaTablesStyle = 'v2-independent'
        style.textContent = `
          /* #root 宽度协同：独立策划表格面板展开时，DSH AppFrame 通过 ResizeObserver 自动平滑重排 */
          #root {
            width: 100%;
            transition: width 180ms var(--ds-ease-in-out, ease);
          }
          body[data-xiahua-tables-open] #root {
            width: calc(100% - var(--xiahua-tables-panel-width, 316px));
          }
          body[data-xiahua-tables-resizing] #root {
            transition: none;
          }

          /* 面板关闭时：在右上角图标条内为独立按钮让出精准 32px（28px 按钮 + 4px 间距），与 DSH 原生按钮齐平排成一行 */
          body:not([data-xiahua-tables-open]) [data-sidebar-right-expand] {
            margin-right: 30px;
          }
          body:not([data-xiahua-tables-open]) [data-sidebar-right-panel] [data-sidebar-right-toggle] {
            margin-right: 36px;
          }

          /* 独立右上角开关按钮（28×28，与 DSH 分屏 / 全屏 / 右侧边栏按钮完全同尺寸、同高度、同 hover） */
          .xht-toggle-btn {
            box-sizing: border-box;
            position: fixed;
            top: 10px;
            right: 10px;
            z-index: 46;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            width: 28px;
            height: 28px;
            padding: 0;
            border: none;
            border-radius: var(--dsw-radius-sm, 6px);
            corner-shape: superellipse(1.5);
            background: transparent;
            color: var(--dsw-alias-label-secondary);
            cursor: pointer;
            pointer-events: auto;
            transition: background 120ms ease, color 120ms ease;
          }
          .xht-toggle-btn:hover {
            background: var(--dsw-alias-interactive-bg-hover);
            color: var(--dsw-alias-label-primary);
          }
          .xht-toggle-btn-open {
            background: var(--dsw-alias-interactive-bg-hover);
            color: var(--dsw-alias-label-primary);
          }

          /* 独立右侧停靠面板 */
          .xht-panel,
          .xht-panel *,
          .xht-panel *::before,
          .xht-panel *::after {
            box-sizing: border-box;
          }
          .xht-panel {
            position: fixed;
            top: 0;
            right: 0;
            bottom: 0;
            width: var(--xiahua-tables-panel-width, 316px);
            z-index: 45;
            display: flex;
            flex-direction: column;
            min-width: 0;
            background: var(--dsw-specific-sidebar-fill, var(--dsw-alias-bg-base));
            border-left: 0.5px solid var(--dsw-alias-border-l3);
            color: var(--dsw-alias-label-primary);
            font-size: 13px;
            pointer-events: auto;
            overflow: hidden;
          }

          /* 左侧拖拽调宽条 */
          .xht-resize-handle {
            position: absolute;
            top: 0;
            bottom: 0;
            left: -3px;
            width: 7px;
            z-index: 5;
            cursor: col-resize;
            touch-action: none;
          }
          .xht-resize-handle::after {
            content: '';
            position: absolute;
            top: 0;
            bottom: 0;
            left: 3px;
            width: 1.5px;
            background: transparent;
            transition: background 120ms ease;
          }
          .xht-resize-handle:hover::after,
          .xht-resize-active::after {
            background: var(--dsw-alias-label-caption, var(--dsw-alias-border-l1));
          }

          /* 顶部栏：与 DSH tabStrip / header 对齐，右侧预留独立按钮位置 */
          .xht-header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 6px;
            height: 48px;
            padding: 10px 44px 10px 14px;
            border-bottom: 0.5px solid var(--dsw-alias-border-l3);
            flex: none;
          }
          .xht-header-title-group {
            display: flex;
            align-items: center;
            gap: 6px;
            min-width: 0;
          }
          .xht-header-title {
            font-size: 13.5px;
            font-weight: 600;
            color: var(--dsw-alias-label-primary);
            white-space: nowrap;
            flex: none;
          }
          .xht-profile-chip {
            max-width: 112px;
            height: 20px;
            padding: 0 7px;
            border: 0.5px solid var(--dsw-alias-border-l2);
            border-radius: 999px;
            background: var(--dsw-alias-bg-layer-1);
            color: var(--dsw-alias-label-secondary);
            font-size: 11px;
            line-height: 18px;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
            cursor: pointer;
            transition: background 120ms ease, color 120ms ease, border-color 120ms ease;
          }
          .xht-profile-chip:hover {
            background: var(--dsw-alias-interactive-bg-hover);
            color: var(--dsw-alias-label-primary);
            border-color: var(--dsw-alias-border-l1);
          }
          .xht-header-actions {
            display: flex;
            align-items: center;
            gap: 2px;
            flex: none;
          }
          .xht-icon-btn {
            width: 28px;
            height: 28px;
            padding: 0;
            border: none;
            border-radius: var(--dsw-radius-sm, 6px);
            corner-shape: superellipse(1.5);
            background: transparent;
            color: var(--dsw-alias-label-secondary);
            display: inline-flex;
            align-items: center;
            justify-content: center;
            cursor: pointer;
            flex: none;
            transition: background 120ms ease, color 120ms ease;
          }
          .xht-icon-btn:hover:not(:disabled) {
            background: var(--dsw-alias-interactive-bg-hover);
            color: var(--dsw-alias-label-primary);
          }
          .xht-icon-btn:disabled {
            opacity: 0.45;
            cursor: default;
          }

          /* 搜索工具栏 */
          .xht-toolbar {
            display: flex;
            align-items: center;
            gap: 6px;
            padding: 8px 10px 6px;
            flex: none;
          }
          .xht-search-box {
            flex: 1;
            min-width: 0;
            height: 30px;
            display: flex;
            align-items: center;
            gap: 6px;
            padding: 0 8px;
            border-radius: var(--dsw-radius-md, 8px);
            corner-shape: superellipse(1.5);
            border: 0.5px solid var(--dsw-alias-border-l2);
            background: var(--dsw-alias-bg-layer-1);
            transition: border-color 120ms ease, background 120ms ease;
          }
          .xht-search-box:focus-within {
            border-color: var(--dsw-alias-border-l1);
            background: var(--dsw-alias-bg-base);
          }
          .xht-search-icon {
            display: inline-flex;
            color: var(--dsw-alias-label-tertiary);
            flex: none;
          }
          .xht-search-input {
            flex: 1;
            min-width: 0;
            border: none;
            outline: none;
            background: transparent;
            color: var(--dsw-alias-label-primary);
            font-size: 12.5px;
          }
          .xht-search-input::placeholder {
            color: var(--dsw-alias-label-tertiary);
          }
          .xht-clear-btn {
            width: 18px;
            height: 18px;
            padding: 0;
            border: none;
            border-radius: 999px;
            background: transparent;
            color: var(--dsw-alias-label-tertiary);
            font-size: 14px;
            line-height: 1;
            cursor: pointer;
            flex: none;
          }
          .xht-clear-btn:hover {
            background: var(--dsw-alias-interactive-bg-hover);
            color: var(--dsw-alias-label-primary);
          }
          .xht-toolbar-btn {
            width: 30px;
            height: 30px;
          }

          /* 绑定目录元信息行 */
          .xht-meta-bar {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
            padding: 4px 12px 6px;
            border-bottom: 0.5px solid var(--dsw-alias-border-l3);
            font-size: 11px;
            color: var(--dsw-alias-label-tertiary);
            flex: none;
          }
          .xht-meta-path {
            flex: 1;
            min-width: 0;
            padding: 0;
            border: none;
            background: transparent;
            color: var(--dsw-alias-label-tertiary);
            font-size: 11px;
            text-align: left;
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
            cursor: pointer;
          }
          .xht-meta-path:hover {
            color: var(--dsw-alias-label-primary);
            text-decoration: underline;
          }
          .xht-meta-count {
            flex: none;
            font-variant-numeric: tabular-nums;
            color: var(--dsw-alias-label-secondary);
          }

          /* 列表主体 */
          .xht-body {
            flex: 1;
            min-height: 0;
            overflow-y: auto;
            padding: 6px;
          }
          .xht-tree {
            display: flex;
            flex-direction: column;
            gap: 1px;
          }
          .xht-row {
            width: 100%;
            min-height: 29px;
            padding: 4px 8px;
            border: none;
            border-radius: var(--dsw-radius-sm, 6px);
            corner-shape: superellipse(1.5);
            background: transparent;
            color: var(--dsw-alias-label-primary);
            display: flex;
            align-items: center;
            gap: 6px;
            text-align: left;
            cursor: pointer;
            font-size: 12.5px;
            line-height: 1.35;
            user-select: none;
            transition: background 100ms ease;
          }
          .xht-row:hover {
            background: var(--dsw-alias-interactive-bg-hover);
          }
          .xht-file-selected {
            background: var(--dsw-alias-interactive-bg-hover);
          }
          .xht-dir-row {
            font-weight: 500;
            color: var(--dsw-alias-label-primary);
          }
          .xht-chevron {
            flex: none;
            color: var(--dsw-alias-label-tertiary);
            transition: transform 140ms ease;
          }
          .xht-chevron-open {
            transform: rotate(90deg);
          }
          .xht-icon {
            display: inline-flex;
            align-items: center;
            flex: none;
          }
          .xht-folder-icon {
            color: var(--dsw-alias-label-secondary);
          }
          .xht-file-icon {
            color: #16a34a;
          }
          .xht-name {
            flex: 1;
            min-width: 0;
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
          }
          .xht-dir-count {
            flex: none;
            font-size: 11px;
            color: var(--dsw-alias-label-tertiary);
            font-variant-numeric: tabular-nums;
          }
          .xht-ext {
            flex: none;
            font-size: 10px;
            font-weight: 500;
            padding: 1px 5px;
            border-radius: 4px;
            letter-spacing: 0.02em;
          }
          .xht-ext-xlsx {
            background: rgba(22, 163, 74, 0.11);
            color: #15803d;
          }
          .xht-ext-csv {
            background: rgba(37, 99, 235, 0.11);
            color: #1d4ed8;
          }
          [data-ds-dark-theme] .xht-ext-xlsx {
            background: rgba(74, 222, 128, 0.14);
            color: #86efac;
          }
          [data-ds-dark-theme] .xht-ext-csv {
            background: rgba(96, 165, 250, 0.14);
            color: #93c5fd;
          }
          [data-ds-dark-theme] .xht-file-icon {
            color: #4ade80;
          }

          /* 文件行悬浮快捷操作（复制路径 / 资源管理器定位 / 默认程序打开） */
          .xht-file-actions {
            display: none;
            align-items: center;
            gap: 2px;
            flex: none;
          }
          .xht-file-row:hover .xht-file-actions,
          .xht-file-row:focus-within .xht-file-actions {
            display: inline-flex;
          }
          .xht-file-row:hover .xht-ext,
          .xht-file-row:focus-within .xht-ext {
            display: none;
          }
          .xht-mini-btn {
            width: 22px;
            height: 22px;
            padding: 0;
            border: none;
            border-radius: 5px;
            background: transparent;
            color: var(--dsw-alias-label-secondary);
            display: inline-flex;
            align-items: center;
            justify-content: center;
            cursor: pointer;
          }
          .xht-mini-btn:hover {
            background: var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-base));
            color: var(--dsw-alias-label-primary);
          }

          /* 空状态 / 未配置引导 */
          .xht-empty {
            height: 100%;
            min-height: 220px;
            padding: 28px 20px;
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            text-align: center;
            gap: 8px;
          }
          .xht-empty-icon {
            width: 40px;
            height: 40px;
            border-radius: var(--dsw-radius-md, 10px);
            corner-shape: superellipse(1.5);
            background: var(--dsw-alias-bg-layer-1);
            border: 0.5px solid var(--dsw-alias-border-l3);
            color: var(--dsw-alias-label-secondary);
            display: inline-flex;
            align-items: center;
            justify-content: center;
            margin-bottom: 4px;
          }
          .xht-empty-title {
            font-size: 13.5px;
            font-weight: 600;
            color: var(--dsw-alias-label-primary);
          }
          .xht-empty-path {
            max-width: 100%;
            padding: 4px 8px;
            border-radius: var(--dsw-radius-sm, 6px);
            background: var(--dsw-alias-bg-layer-1);
            border: 0.5px solid var(--dsw-alias-border-l3);
            font-size: 11px;
            color: var(--dsw-alias-label-secondary);
            word-break: break-all;
          }
          .xht-empty-desc {
            font-size: 12px;
            color: var(--dsw-alias-label-tertiary);
            line-height: 1.55;
            max-width: 248px;
          }
          .xht-primary-btn {
            margin-top: 6px;
            height: 32px;
            padding: 0 14px;
            border: none;
            border-radius: var(--dsw-radius-md, 8px);
            corner-shape: superellipse(1.5);
            background: var(--dsw-alias-brand-primary, #1f2329);
            color: var(--dsw-alias-bg-base, #ffffff);
            font-size: 12.5px;
            font-weight: 500;
            cursor: pointer;
            transition: opacity 120ms ease;
          }
          .xht-primary-btn:hover {
            opacity: 0.88;
          }
          .xht-truncated {
            padding: 10px 8px 6px;
            font-size: 11px;
            color: var(--dsw-alias-label-tertiary);
            text-align: center;
          }

          /* 面板底部轻量 Toast */
          .xht-toast {
            position: absolute;
            left: 12px;
            right: 12px;
            bottom: 12px;
            padding: 7px 12px;
            border-radius: var(--dsw-radius-md, 8px);
            corner-shape: superellipse(1.5);
            background: var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-base));
            border: 0.5px solid var(--dsw-alias-border-l2);
            color: var(--dsw-alias-label-primary);
            font-size: 12px;
            text-align: center;
            box-shadow: 0 6px 20px rgba(0, 0, 0, 0.12);
            pointer-events: none;
          }

          @keyframes xhtSpin {
            from { transform: rotate(0deg); }
            to { transform: rotate(360deg); }
          }
          .xht-spin {
            animation: xhtSpin 0.85s linear infinite;
          }
        `
        document.head.appendChild(style)
        return () => { style.remove() }
      }, 'xiahua-tables: styles')
    }

    exports.name = 'xiahua-tables'
    exports.inject = inject
    exports.apply = apply
    return module.exports
  },
})
