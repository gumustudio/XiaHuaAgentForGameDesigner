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

    function renderHighlightedName(name, query) {
      const text = String(name || '')
      const needle = String(query || '').trim()
      if (!needle) return text
      const lower = text.toLowerCase()
      const lowerNeedle = needle.toLowerCase()
      const parts = []
      let at = 0
      let idx = lower.indexOf(lowerNeedle, at)
      while (idx >= 0) {
        if (idx > at) parts.push(text.slice(at, idx))
        parts.push(h('mark', { key: idx, className: 'xht-match' }, text.slice(idx, idx + needle.length)))
        at = idx + needle.length
        idx = lower.indexOf(lowerNeedle, at)
      }
      if (parts.length === 0) return text
      if (at < text.length) parts.push(text.slice(at))
      return parts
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

    // ─── Icons (1:1 aligned with DSH 1px non-scaling-stroke sprite & FileTypeIcon) ──

    function DshSpriteIcon({ symbolId, size = 15, className }) {
      return h(
        'svg',
        {
          width: size,
          height: size,
          className,
          'data-icon': symbolId,
          'aria-hidden': 'true',
        },
        h('use', { href: `#${symbolId}` }),
      )
    }

    /**
     * 独立表格面板开关图标：与相邻的 DSH 原生 `panel-left-outline-regular` 保持完全一致的
     * 外框尺寸（1.5..14.5）、圆角（rx=1）与 1px non-scaling-stroke 线宽及呼吸感。
     */
    function TableIcon({ size = 15, className }) {
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 16 16',
          fill: 'none',
          strokeWidth: 1,
          className,
          'aria-hidden': 'true',
        },
        h('path', {
          vectorEffect: 'non-scaling-stroke',
          d: 'M13.5 1.5H2.5C1.94772 1.5 1.5 1.94772 1.5 2.5V13.5C1.5 14.0523 1.94772 14.5 2.5 14.5H13.5C14.0523 14.5 14.5 14.0523 14.5 13.5V2.5C14.5 1.94772 14.0523 1.5 13.5 1.5Z',
          stroke: 'currentColor',
        }),
        h('path', {
          vectorEffect: 'non-scaling-stroke',
          d: 'M1.5 5.5H14.5',
          stroke: 'currentColor',
        }),
        h('path', {
          vectorEffect: 'non-scaling-stroke',
          d: 'M1.5 10H14.5',
          stroke: 'currentColor',
        }),
        h('path', {
          vectorEffect: 'non-scaling-stroke',
          d: 'M6 5.5V14.5',
          stroke: 'currentColor',
        }),
      )
    }

    /** 与 DSH 原生 `ui-sidebar-files` 的 FileTypeIcon(kind="excel") 像素级一致的表格文件图标 */
    function ExcelFileIcon({ size = 16, className }) {
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 28 28',
          fill: 'none',
          className: className ? `xht-file-type-icon ${className}` : 'xht-file-type-icon',
          'aria-hidden': 'true',
        },
        h('path', {
          d: 'M8.48924 28H19.5108C21.6479 28 22.7165 28 23.5594 27.6509C24.6833 27.1853 25.5762 26.2924 26.0417 25.1685C26.3909 24.3256 26.3909 23.257 26.3909 21.1199V8.79443C26.3909 8.32877 26.3909 8.09593 26.3471 7.87507C26.2887 7.58058 26.173 7.30042 26.0067 7.05048C25.882 6.86303 25.7177 6.69799 25.3893 6.36792L20.0611 1.01354C19.7304 0.681235 19.5651 0.515081 19.3769 0.38885C19.126 0.220541 18.8443 0.103463 18.5481 0.0443412C18.3259 0 18.0915 0 17.6226 0H8.48924C6.35209 0 5.28351 0 4.4406 0.349145C3.31672 0.814671 2.4238 1.70759 1.95828 2.83147C1.60913 3.67438 1.60913 4.74296 1.60913 6.88011V21.1199C1.60913 23.257 1.60913 24.3256 1.95828 25.1685C2.4238 26.2924 3.31672 27.1853 4.4406 27.6509C5.28351 28 6.35209 28 8.48924 28Z',
          fill: 'currentColor',
        }),
        h('path', {
          d: 'M26.3909 7.37445L19.0525 0V3.77445C19.0525 4.89271 19.0525 5.45184 19.2352 5.89289C19.4788 6.48096 19.946 6.94818 20.5341 7.19176C20.9751 7.37445 21.5342 7.37445 22.6525 7.37445H26.3909Z',
          fill: 'var(--dsw-static-neutral-00, #ffffff)',
          fillOpacity: 0.7,
        }),
        h(
          'g',
          { color: 'var(--dsw-static-neutral-00, #ffffff)' },
          h('path', {
            d: 'M14 11.5H11.4C10.5599 11.5 10.1399 11.5 9.81901 11.6635C9.53677 11.8073 9.3073 12.0368 9.16349 12.319C9 12.6399 9 13.0599 9 13.9V16.5M14 11.5H16.6C17.4401 11.5 17.8601 11.5 18.181 11.6635C18.4632 11.8073 18.6927 12.0368 18.8365 12.319C19 12.6399 19 13.0599 19 13.9V16.5M14 11.5V21.5M14 21.5H16.6C17.4401 21.5 17.8601 21.5 18.181 21.3365C18.4632 21.1927 18.6927 20.9632 18.8365 20.681C19 20.3601 19 19.9401 19 19.1V16.5M14 21.5H11.4C10.5599 21.5 10.1399 21.5 9.81901 21.3365C9.53677 21.1927 9.3073 20.9632 9.16349 20.681C9 20.3601 9 19.9401 9 19.1V16.5M19 16.5H9',
            stroke: 'currentColor',
            strokeWidth: 1.2,
          }),
        ),
      )
    }

    function SearchIcon() {
      return h(DshSpriteIcon, { symbolId: 'dsw-icon-search-outline-regular', size: 14 })
    }

    function ClearIcon() {
      return h(DshSpriteIcon, { symbolId: 'dsw-icon-close-outline-regular', size: 13 })
    }

    function RefreshIcon({ spinning }) {
      return h(DshSpriteIcon, {
        symbolId: 'dsw-icon-refresh-outline-regular',
        size: 15,
        className: spinning ? 'xht-spin' : undefined,
      })
    }

    function TreeFolderIcon({ expanded }) {
      return h(DshSpriteIcon, {
        symbolId: expanded ? 'dsw-icon-folder-open-regular' : 'dsw-icon-folder-close-regular',
        size: 16,
      })
    }

    function FolderOpenIcon() {
      return h(DshSpriteIcon, { symbolId: 'dsw-icon-folder-open-outline-regular', size: 15 })
    }

    function SettingsIcon() {
      return h(DshSpriteIcon, { symbolId: 'dsw-icon-settings-outline-regular', size: 15 })
    }

    function CollapseAllIcon() {
      return h(DshSpriteIcon, { symbolId: 'dsw-icon-chevrons-up-down-outline-regular', size: 14 })
    }

    function CopyIcon() {
      return h(DshSpriteIcon, { symbolId: 'dsw-icon-copy-outline-regular', size: 13 })
    }

    function ExternalOpenIcon() {
      return h(DshSpriteIcon, { symbolId: 'dsw-icon-right-up-outline-regular', size: 13 })
    }

    function LocateIcon() {
      return h(DshSpriteIcon, { symbolId: 'dsw-icon-folder-open-outline-regular', size: 13 })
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
                  style: { paddingLeft: `${10 + depth * 22}px` },
                  'aria-expanded': isOpen,
                  onClick: () => toggleDir(dir.path),
                  title: `${dir.path}（${dir.count} 张表）`,
                },
                h('span', { className: 'xht-icon xht-folder-icon' }, h(TreeFolderIcon, { expanded: isOpen })),
                h('span', { className: 'xht-name' }, renderHighlightedName(dir.name, query)),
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
            const actionHint = hasEmbeddedEditor ? '双击在表格工作台中打开' : '双击使用默认程序打开'
            const tip = sizeLabel ? `${file.relPath}（${sizeLabel}）\n${actionHint}` : `${file.relPath}\n${actionHint}`
            rows.push(
              h(
                'div',
                {
                  key: `f:${file.relPath}`,
                  role: 'button',
                  tabIndex: 0,
                  className: isSelected ? 'xht-row xht-file-row xht-file-selected' : 'xht-row xht-file-row',
                  style: { paddingLeft: `${10 + depth * 22}px` },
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
                h('span', { className: 'xht-icon xht-file-icon' }, h(ExcelFileIcon, { size: 16 })),
                h('span', { className: 'xht-name' }, renderHighlightedName(file.name, query)),
                isCopied ? h('span', { className: 'xht-copied-hint' }, '已复制') : null,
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

              // 面板顶部栏（与 DSH 原生右侧边栏 header 1:1 统一：静谧标题 + 轻量化工具图标，右侧留出独立开关按钮位）
              h(
                'div',
                { className: 'xht-header' },
                h(
                  'div',
                  {
                    className: 'xht-header-title-group',
                    title: hasValidFolder
                      ? `${data.profileName ? `环境：${data.profileName}\n` : ''}目录：${data.excelFolder}`
                      : (data.profileName ? `当前环境：${data.profileName}` : '策划表格目录'),
                  },
                  h('span', { className: 'xht-header-title' }, '策划表格'),
                  hasValidFolder && !loading
                    ? h('span', { className: 'xht-header-count' }, String(totalCount))
                    : null,
                ),
                h(
                  'div',
                  { className: 'xht-header-actions' },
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
                  hasValidFolder
                    ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'xht-icon-btn',
                        title: `在资源管理器中打开\n${data.excelFolder}`,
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
                      title: '目录设置（设置 → 游戏项目）',
                      onClick: openProjectSettings,
                    },
                    h(SettingsIcon),
                  ),
                ),
              ),

              // 搜索栏（与 DSH 原生 FileNavigator .searchBar / .searchField 1:1 一致）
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
                      type: 'search',
                      className: 'xht-search-input',
                      placeholder: '搜索表格...',
                      autoComplete: 'off',
                      spellCheck: false,
                      value: query,
                      onChange: (e) => setQuery(e.target.value),
                      onKeyDown: (e) => {
                        if (e.key === 'Escape' && query) {
                          e.preventDefault()
                          setQuery('')
                        }
                      },
                    }),
                    allDirPaths.length > 0 && !isSearching
                      ? h(
                        'button',
                        {
                          type: 'button',
                          className: 'xht-search-tool',
                          title: expandedDirs.size > 0 ? '折叠全部目录' : '展开全部目录',
                          onClick: toggleAllDirs,
                        },
                        h(CollapseAllIcon),
                      )
                      : null,
                    query
                      ? h(
                        'button',
                        {
                          type: 'button',
                          className: 'xht-search-tool',
                          title: '清除搜索',
                          onClick: () => {
                            setQuery('')
                            inputRef.current?.focus()
                          },
                        },
                        h(ClearIcon),
                      )
                      : null,
                  ),
                )
                : null,

              // 仅在搜索时显示轻量结果计数（对齐 DSH 原生 FileNavigator .searchStatus）
              hasValidFolder && isSearching
                ? h(
                  'p',
                  { className: 'xht-search-status', 'aria-live': 'polite' },
                  `找到 ${matchedCount} 个结果`,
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

      // 1b. 注册到 DSH 原生 tool.call.toolview 插槽，为 xiahua_table_edit 渲染对话内字段级 Diff 卡片与一键撤回
      function parseSafeJson(raw) {
        if (!raw || typeof raw !== 'string') return null
        try { return JSON.parse(raw) } catch { return null }
      }

      function extractToolText(block) {
        if (!block || !Array.isArray(block.content)) return ''
        return block.content
          .filter((c) => c && c.type === 'text' && typeof c.text === 'string')
          .map((c) => c.text)
          .join('\n')
          .trim()
      }

      function openDiffFileInEditor(filePath, fileName, relPath) {
        if (window.__XIAHUA_HOST_IPC__ && typeof window.__XIAHUA_HOST_IPC__.openTableInEditor === 'function' && filePath) {
          window.__XIAHUA_HOST_IPC__.openTableInEditor({
            filePath,
            fileName: fileName || '',
            relPath: relPath || '',
          })
          return
        }
        if (relPath) {
          apiFetch('/open', {
            method: 'POST',
            body: JSON.stringify({ scope: 'file', relPath }),
          }).catch(() => {})
        }
      }

      function TableEditDiffCard(props) {
        const phase = props?.phase || 'result'
        const block = props?.block || null
        const meta = block && typeof block.meta === 'object' && block.meta ? block.meta : null
        const editId = meta?.kind === 'xiahua-table-diff' ? String(meta.editId || '') : ''

        const [reverted, setReverted] = useState(false)
        const [reverting, setReverting] = useState(false)
        const [needForceFullRestore, setNeedForceFullRestore] = useState(false)
        const [actionMsg, setActionMsg] = useState('')
        const [actionErr, setActionErr] = useState('')
        const [expandedAll, setExpandedAll] = useState(false)

        useEffect(() => {
          if (!editId) return undefined
          let alive = true
          apiFetch(`/edit-status?editId=${encodeURIComponent(editId)}`)
            .then((res) => {
              if (alive && res?.exists && res.reverted) {
                setReverted(true)
              }
            })
            .catch(() => {})
          const onReverted = (evt) => {
            if (alive && evt?.detail?.editId === editId) {
              setReverted(true)
              setActionMsg('已从备份原样撤回，编辑器将自动刷新')
            }
          }
          window.addEventListener('xiahua:table-edit-reverted', onReverted)
          return () => {
            alive = false
            window.removeEventListener('xiahua:table-edit-reverted', onReverted)
          }
        }, [editId])

        const handleRevert = useCallback(async (forceFullBackupRestore = false) => {
          if (!editId || reverting || reverted) return
          setReverting(true)
          setActionErr('')
          setActionMsg('')
          try {
            const rawRes = await fetch(`${API_BASE}/revert`, {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                editId,
                forceFullBackupRestore: Boolean(forceFullBackupRestore),
              }),
            })
            const res = await rawRes.json().catch(() => ({ ok: false, error: `HTTP ${rawRes.status}` }))
            if (res?.ok) {
              setReverted(true)
              setNeedForceFullRestore(false)
              const successText = res.revertMode === 'surgical-cell-revert'
                ? '已精准撤回本次单元格修改（后续其他行的修改已完整保留）'
                : '已从备份原样撤回，编辑器将自动刷新'
              setActionMsg(successText)
              try {
                window.dispatchEvent(new window.CustomEvent('xiahua:table-edit-reverted', { detail: { editId } }))
              } catch { /* ignore */ }
              if (controller?.refresh) controller.refresh()
            } else {
              if (res?.conflict === 'SUBSEQUENT_EDITS_EXIST' && res?.canForceFullRestore) {
                setNeedForceFullRestore(true)
              }
              setActionErr(res?.error || '撤回失败')
            }
          } catch (err) {
            setActionErr(err instanceof Error ? err.message : String(err))
          } finally {
            setReverting(false)
          }
        }, [editId, reverting, reverted])

        // 准备 / 执行中状态
        if (phase === 'preparing' || phase === 'start') {
          const parsedArgs = parseSafeJson(block?.call?.argsRaw)
          const tblLabel = parsedArgs?.table ? `「${parsedArgs.table}」` : '策划表格'
          const sheetLabel = parsedArgs?.sheet ? ` → ${parsedArgs.sheet}` : ''
          return h(
            'div',
            { className: 'xht-diff-card xht-diff-pending', 'data-xiahua-table-diff': 'pending' },
            h('span', { className: 'xht-diff-dot' }),
            h('span', { className: 'xht-diff-pending-text' }, `正在校验协同锁并安全写入 ${tblLabel}${sheetLabel}...`),
          )
        }

        // 防冲突拦截卡片（编辑器未保存脏状态 / 过期基线 / 外部 Excel 占用）
        if (meta?.kind === 'xiahua-table-conflict') {
          const badgeMap = {
            EDITOR_DIRTY: '编辑器存在未保存修改或正在输入',
            STALE_BASELINE: '磁盘基线已过期',
            UNREAD_BASELINE: '当前会话尚未先读最新表',
            EXTERNAL_LOCK: '外部 Excel / WPS 占用',
          }
          const badgeText = badgeMap[meta.conflict] || meta.conflict
          return h(
            'div',
            { className: 'xht-diff-card xht-diff-conflict', 'data-xiahua-table-diff': 'conflict', 'data-conflict-code': meta.conflict },
            h(
              'div',
              { className: 'xht-diff-header' },
              h(
                'div',
                { className: 'xht-diff-title-row' },
                h(TableIcon, { size: 15, className: 'xht-diff-icon-warn' }),
                h('span', { className: 'xht-diff-table-name' }, meta.fileName || '策划表格'),
                meta.sheet ? h('span', { className: 'xht-diff-sheet-pill' }, `→ ${meta.sheet}`) : null,
              ),
              h('span', { className: 'xht-diff-badge xht-diff-badge-warn' }, `已拦截 · ${badgeText}`),
            ),
            h('div', { className: 'xht-diff-conflict-msg' }, meta.message || '检测到写入冲突，本次操作已拦截且未修改原文件。'),
            meta.hint ? h('div', { className: 'xht-diff-conflict-hint' }, meta.hint) : null,
            meta.filePath
              ? h(
                  'div',
                  { className: 'xht-diff-footer' },
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'xht-diff-btn xht-diff-btn-primary',
                      onClick: () => openDiffFileInEditor(meta.filePath, meta.fileName, meta.relPath),
                    },
                    '在表格编辑器中打开',
                  ),
                )
              : null,
          )
        }

        // 成功修改：字段级可视化 Diff 对比卡片 + 一键撤回
        if (meta?.kind === 'xiahua-table-diff') {
          const allChanges = Array.isArray(meta.changes) ? meta.changes : []
          const visibleChanges = expandedAll ? allChanges : allChanges.slice(0, 10)
          const hiddenCount = Math.max(0, allChanges.length - visibleChanges.length)
          const opLabels = { update: '改', add: '增', clone: '复' }

          return h(
            'div',
            {
              className: `xht-diff-card ${reverted ? 'is-reverted' : ''}`,
              'data-xiahua-table-diff': 'applied',
              'data-edit-id': editId,
            },
            h(
              'div',
              { className: 'xht-diff-header' },
              h(
                'div',
                { className: 'xht-diff-title-row' },
                h(TableIcon, { size: 15, className: 'xht-diff-icon-ok' }),
                h('span', { className: 'xht-diff-table-name', title: meta.relPath || meta.fileName }, meta.fileName || '策划表格'),
                meta.sheet ? h('span', { className: 'xht-diff-sheet-pill' }, `→ ${meta.sheet}`) : null,
                h(
                  'span',
                  { className: 'xht-diff-stats' },
                  `影响 ${meta.affectedRowCount || 0} 行 · ${meta.totalCellChanges || allChanges.length} 处字段变更`,
                ),
              ),
              h(
                'span',
                { className: `xht-diff-badge ${reverted ? 'xht-diff-badge-reverted' : 'xht-diff-badge-ok'}` },
                reverted ? '已撤回' : '已安全写盘',
              ),
            ),
            h(
              'div',
              { className: 'xht-diff-table-wrap' },
              h(
                'table',
                { className: 'xht-diff-table' },
                h(
                  'thead',
                  null,
                  h(
                    'tr',
                    null,
                    h('th', { style: { width: '124px' } }, '行号 (主键ID)'),
                    h('th', { style: { width: '168px' } }, '字段列名 (列字母)'),
                    h('th', null, '旧值 → 新值'),
                  ),
                ),
                h(
                  'tbody',
                  null,
                  ...visibleChanges.map((item, idx) =>
                    h(
                      'tr',
                      { key: `${item.row}-${item.colLetter}-${idx}` },
                      h(
                        'td',
                        { className: 'xht-diff-col-row' },
                        h('span', { className: `xht-diff-op xht-diff-op-${item.op || 'update'}` }, opLabels[item.op] || '改'),
                        h('span', { className: 'xht-diff-mono' }, `R${item.row}`),
                        item.primaryKey && item.primaryKey !== `R${item.row}`
                          ? h('span', { className: 'xht-diff-pk' }, `(${item.primaryKey})`)
                          : null,
                      ),
                      h(
                        'td',
                        { className: 'xht-diff-col-field', title: `${item.colKey} / ${item.colLabel}` },
                        h('span', { className: 'xht-diff-field-label' }, item.colLabel || item.colKey),
                        h('span', { className: 'xht-diff-col-letter' }, `${item.colLetter}(${item.colKey})`),
                      ),
                      h(
                        'td',
                        { className: 'xht-diff-col-val' },
                        h('span', { className: 'xht-diff-old', title: item.oldValue }, item.oldValue === '' ? '（空）' : item.oldValue),
                        h('span', { className: 'xht-diff-arrow' }, '→'),
                        h('span', { className: 'xht-diff-new', title: item.newValue }, item.newValue === '' ? '（空）' : item.newValue),
                      ),
                    ),
                  ),
                ),
              ),
              hiddenCount > 0
                ? h(
                    'button',
                    {
                      type: 'button',
                      className: 'xht-diff-more-btn',
                      onClick: () => setExpandedAll(true),
                    },
                    `展开其余 ${hiddenCount} 处变更明细`,
                  )
                : null,
            ),
            h(
              'div',
              { className: 'xht-diff-footer' },
              h(
                'div',
                { className: 'xht-diff-footer-actions' },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'xht-diff-btn',
                    'data-xiahua-diff-open': '1',
                    onClick: () => openDiffFileInEditor(meta.filePath, meta.fileName, meta.relPath),
                  },
                  '在表格编辑器中打开',
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: `xht-diff-btn ${reverted ? 'is-disabled' : 'xht-diff-btn-danger'}`,
                    'data-xiahua-diff-revert': editId,
                    disabled: reverting || reverted,
                    onClick: () => handleRevert(false),
                  },
                  reverting ? '正在撤回...' : (reverted ? '已撤回本次修改' : '一键撤回本次修改'),
                ),
                needForceFullRestore && !reverted
                  ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'xht-diff-btn xht-diff-btn-danger',
                        'data-xiahua-diff-force-revert': editId,
                        disabled: reverting,
                        onClick: () => handleRevert(true),
                      },
                      '强制整表回退（将覆盖后续改动）',
                    )
                  : null,
              ),
              actionMsg ? h('span', { className: 'xht-diff-feedback-ok' }, actionMsg) : null,
              actionErr ? h('span', { className: 'xht-diff-feedback-err' }, actionErr) : null,
            ),
          )
        }

        // 其他校验错误（如列名拼写错误提示等）
        const fallbackText = extractToolText(block) || '改表未执行'
        return h(
          'div',
          { className: 'xht-diff-card xht-diff-error', 'data-xiahua-table-diff': 'error' },
          h(
            'div',
            { className: 'xht-diff-header' },
            h('span', { className: 'xht-diff-table-name' }, '策划表格安全修改'),
            h('span', { className: 'xht-diff-badge xht-diff-badge-err' }, '未执行'),
          ),
          h('div', { className: 'xht-diff-conflict-msg' }, fallbackText),
        )
      }

      ctx.effect(
        () => ctx.slots.inject('tool.call.toolview', () => ctx.slots.register(
          { name: 'tool.call.toolview', key: 'xiahua_table_edit' },
          TableEditDiffCard,
        )),
        'xiahua-tables: edit diff toolview',
      )

      // 1c. 通道 A：注册 Turn-scoped 事件收集器 + conversation.chat.turnTail 成果区常驻展示
      // 只要本轮调用过 xiahua_table_edit，回答结束工具过程折叠后，字段级 Diff 卡片与一键撤回依然常驻展示在最终回答下方
      const tableDiffsTurnDefinition = {
        kind: 'xiahua-table-diffs',
        match: (event) => {
          if (!event || typeof event !== 'object') return null
          if (event.type === 'turn/start' && event.data && event.data.turn !== undefined) {
            return { id: String(event.data.turn), role: 'start' }
          }
          if (event.type === 'tool/result' && event.surfaceOp === 'append' && event.data && event.data.turn !== undefined) {
            const metaKind = event.data?.meta?.kind
            if (metaKind === 'xiahua-table-diff' || metaKind === 'xiahua-table-conflict') {
              return { id: String(event.data.turn), role: 'update' }
            }
          }
          return null
        },
        start: (_context, match) => ({
          turn: match.event.data.turn,
          items: [],
        }),
        update: (context, match) => {
          if (match.event.type !== 'tool/result') return context.state
          const meta = match.event.data?.meta
          if (!meta || (meta.kind !== 'xiahua-table-diff' && meta.kind !== 'xiahua-table-conflict')) {
            return context.state
          }
          const callId = String(match.event.data?.message?.source?.callId || match.event.seq || '')
          const dedupeKey = meta.kind === 'xiahua-table-diff' && meta.editId
            ? `edit:${meta.editId}`
            : `call:${callId}`
          const prevItems = Array.isArray(context.state?.items) ? context.state.items : []
          const idx = prevItems.findIndex((it) => it.dedupeKey === dedupeKey)
          const entry = { dedupeKey, callId, meta }
          const nextItems = idx >= 0
            ? prevItems.map((it, i) => (i === idx ? entry : it))
            : [...prevItems, entry]
          return {
            turn: context.state.turn,
            items: nextItems,
          }
        },
        buildLocationData: (context, scope, previous) => {
          if (scope !== 'turn' || !context.state) return null
          if (
            previous?.kind === 'turn'
            && previous.turn === context.state.turn
            && previous.key === 'xiahua-table-diffs'
            && previous.value?.items === context.state.items
          ) {
            return previous
          }
          return {
            kind: 'turn',
            turn: context.state.turn,
            key: 'xiahua-table-diffs',
            value: { items: context.state.items },
          }
        },
      }

      ctx.inject(['uiConversation'], (convCtx) => {
        convCtx.effect(() => {
          if (!convCtx.uiConversation?.events?.register) return undefined
          return convCtx.uiConversation.events.register(tableDiffsTurnDefinition)
        }, 'xiahua-tables: turn diffs definition')
      })

      function TableDiffTurnTail(props) {
        const rawData = props?.turn?.data?.get?.('xiahua-table-diffs')
        const items = Array.isArray(rawData?.items) ? rawData.items : []
        if (items.length === 0) return null
        return h(
          'div',
          { className: 'xht-turn-tail-diffs', 'data-xiahua-turn-tail-diffs': String(items.length) },
          ...items.map((item) =>
            h(TableEditDiffCard, {
              key: item.dedupeKey || item.callId,
              phase: 'result',
              block: { meta: item.meta },
            }),
          ),
        )
      }

      ctx.effect(
        () => ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register(
          { name: 'conversation.chat.turnTail', id: 'xiahua-tables:turn-tail-diffs' },
          TableDiffTurnTail,
        )),
        'xiahua-tables: turn tail diff cards',
      )

      // 1d. 通道 B：注册 conversation.chat.markdown.fence（支持 ```xiahua-table-diff 与 ```table-diff）
      // 让 AI 在输出方案提案、数值版本对比、跨分支查表差异等纯成果回答中，直接渲染同款交互式字段级 Diff 卡片
      function parseFlexibleDiffJson(rawCode) {
        const text = String(rawCode || '').trim()
        if (!text) return null
        let parsed = null
        try {
          parsed = JSON.parse(text)
        } catch {
          // 容错：清理尾随逗号后重试一次
          try {
            parsed = JSON.parse(text.replace(/,\s*([}\]])/g, '$1'))
          } catch {
            return null
          }
        }
        if (!parsed || typeof parsed !== 'object') return null
        const rawList = Array.isArray(parsed)
          ? parsed
          : (Array.isArray(parsed.changes)
              ? parsed.changes
              : (Array.isArray(parsed.diffs)
                  ? parsed.diffs
                  : (Array.isArray(parsed.rows)
                      ? parsed.rows
                      : (Array.isArray(parsed.items) ? parsed.items : null))))
        if (!rawList || rawList.length === 0) return null

        const obj = Array.isArray(parsed) ? {} : parsed
        const normalizeOp = (raw) => {
          const s = String(raw || '').trim().toLowerCase()
          if (s === 'add' || s === 'insert' || s === 'new' || s === '增' || s === '新增') return 'add'
          if (s === 'delete' || s === 'remove' || s === 'del' || s === '删' || s === '删除') return 'delete'
          if (s === 'clone' || s === 'copy' || s === '复' || s === '复制') return 'clone'
          return 'update'
        }

        const changes = rawList
          .filter((item) => item && typeof item === 'object')
          .map((item) => {
            const rowRaw = item.row ?? item.rowNum ?? item.line ?? ''
            const row = rowRaw === '' ? '' : String(rowRaw).replace(/^R/i, '')
            const primaryKey = String(item.primaryKey ?? item.id ?? item.key ?? item.target ?? '').trim()
            const colLabel = String(item.colLabel ?? item.label ?? item.field ?? item.column ?? item.col ?? '').trim()
            const colKey = String(item.colKey ?? item.fieldKey ?? item.keyName ?? '').trim()
            const colLetter = String(item.colLetter ?? item.letter ?? '').trim()
            const oldValRaw = item.oldValue ?? item.old ?? item.before ?? item.from ?? ''
            const newValRaw = item.newValue ?? item.new ?? item.after ?? item.to ?? ''
            const delta = String(item.delta ?? item.diff ?? item.note ?? '').trim()
            return {
              op: normalizeOp(item.op ?? item.type ?? item.action),
              row,
              primaryKey,
              colLabel: colLabel || colKey || '字段',
              colKey,
              colLetter,
              oldValue: oldValRaw === null || oldValRaw === undefined ? '' : String(oldValRaw),
              newValue: newValRaw === null || newValRaw === undefined ? '' : String(newValRaw),
              delta,
            }
          })
        if (changes.length === 0) return null

        const distinctRows = new Set(changes.map((c, idx) => c.row || c.primaryKey || `i-${idx}`))
        const modeRaw = String(obj.mode || '').trim().toLowerCase()
        const mode = ['proposal', 'compare', 'preview', 'applied'].includes(modeRaw)
          ? modeRaw
          : (obj.editId ? 'applied' : 'proposal')
        const defaultBadges = {
          proposal: '改表提案 · 未写盘',
          compare: '数值差异对比',
          preview: '变更预览',
          applied: '已安全写盘',
        }
        const tableName = String(obj.fileName || obj.table || obj.file || obj.title || '表格字段 Diff 对比').trim()
        const relPath = String(obj.relPath || (/\.(xlsx|xlsm|csv|tsv)$/i.test(tableName) ? tableName : '')).trim()
        return {
          fileName: tableName,
          relPath,
          filePath: String(obj.filePath || '').trim(),
          sheet: String(obj.sheet || obj.sheetName || '').trim(),
          mode,
          badge: String(obj.badge || defaultBadges[mode] || '变更对比').trim(),
          summary: String(obj.summary || obj.description || obj.note || '').trim(),
          editId: String(obj.editId || '').trim(),
          affectedRowCount: Number(obj.affectedRowCount || distinctRows.size),
          totalCellChanges: Number(obj.totalCellChanges || changes.length),
          changes,
        }
      }

      async function resolveAndOpenTableByHint(filePath, fileName, relPath) {
        if (filePath) {
          openDiffFileInEditor(filePath, fileName, relPath)
          return true
        }
        const targetHint = String(relPath || fileName || '').trim().toLowerCase()
        if (!targetHint) return false
        try {
          const data = await apiFetch('')
          const files = Array.isArray(data?.files) ? data.files : []
          const exact = files.find((f) =>
            String(f.relPath || '').toLowerCase() === targetHint
            || String(f.name || '').toLowerCase() === targetHint
            || String(f.relPath || '').toLowerCase().endsWith(`/${targetHint}`),
          )
          if (exact?.absPath) {
            openDiffFileInEditor(exact.absPath, exact.name, exact.relPath)
            return true
          }
          if (relPath) {
            openDiffFileInEditor('', fileName, relPath)
            return true
          }
        } catch { /* ignore */ }
        return false
      }

      function TableDiffFenceCard({ data, rawCode, fallbackChildren }) {
        const [showRaw, setShowRaw] = useState(false)
        const [expandedAll, setExpandedAll] = useState(false)
        const [openErr, setOpenErr] = useState('')

        if (showRaw) {
          return h(
            'div',
            { className: 'xht-diff-fence-raw-wrap', 'data-xiahua-fence-diff': 'raw' },
            h(
              'div',
              { className: 'xht-diff-fence-raw-bar' },
              h('span', { className: 'xht-diff-fence-raw-label' }, `${data.fileName} · JSON 源码`),
              h(
                'button',
                { type: 'button', className: 'xht-diff-toggle-src', onClick: () => setShowRaw(false) },
                '切回 Diff 卡片',
              ),
            ),
            fallbackChildren || h('pre', { className: 'xht-diff-raw-pre' }, rawCode),
          )
        }

        const allChanges = data.changes
        const visibleChanges = expandedAll ? allChanges : allChanges.slice(0, 12)
        const hiddenCount = Math.max(0, allChanges.length - visibleChanges.length)
        const opLabels = { update: '改', add: '增', delete: '删', clone: '复' }
        const badgeClsMap = {
          proposal: 'xht-diff-badge-proposal',
          compare: 'xht-diff-badge-compare',
          preview: 'xht-diff-badge-proposal',
          applied: 'xht-diff-badge-ok',
        }
        const canOpenTable = Boolean(data.filePath || data.relPath || /\.(xlsx|xlsm|csv|tsv)$/i.test(data.fileName))

        const handleOpen = async () => {
          setOpenErr('')
          const ok = await resolveAndOpenTableByHint(data.filePath, data.fileName, data.relPath)
          if (!ok) setOpenErr('当前项目表格目录中未找到对应表文件')
        }

        return h(
          'div',
          {
            className: 'xht-diff-card xht-diff-fence-card',
            'data-xiahua-table-diff': data.mode,
            'data-xiahua-fence-diff': 'card',
          },
          h(
            'div',
            { className: 'xht-diff-header' },
            h(
              'div',
              { className: 'xht-diff-title-row' },
              h(TableIcon, { size: 15, className: data.mode === 'applied' ? 'xht-diff-icon-ok' : 'xht-diff-icon-info' }),
              h('span', { className: 'xht-diff-table-name', title: data.relPath || data.fileName }, data.fileName),
              data.sheet ? h('span', { className: 'xht-diff-sheet-pill' }, `→ ${data.sheet}`) : null,
              h(
                'span',
                { className: 'xht-diff-stats' },
                `${data.affectedRowCount} 行 · ${data.totalCellChanges} 处变更`,
              ),
            ),
            h(
              'div',
              { className: 'xht-diff-header-right' },
              h('span', { className: `xht-diff-badge ${badgeClsMap[data.mode] || 'xht-diff-badge-proposal'}` }, data.badge),
              h(
                'button',
                {
                  type: 'button',
                  className: 'xht-diff-toggle-src',
                  title: '查看或复制原始 JSON',
                  onClick: () => setShowRaw(true),
                },
                '源码',
              ),
            ),
          ),
          data.summary ? h('div', { className: 'xht-diff-summary' }, data.summary) : null,
          h(
            'div',
            { className: 'xht-diff-table-wrap' },
            h(
              'table',
              { className: 'xht-diff-table' },
              h(
                'thead',
                null,
                h(
                  'tr',
                  null,
                  h('th', { style: { width: '132px' } }, '行 / 目标对象'),
                  h('th', { style: { width: '164px' } }, '字段列名'),
                  h('th', null, '旧值 → 新值'),
                ),
              ),
              h(
                'tbody',
                null,
                ...visibleChanges.map((item, idx) =>
                  h(
                    'tr',
                    { key: `${item.row}-${item.colKey || item.colLabel}-${idx}` },
                    h(
                      'td',
                      { className: 'xht-diff-col-row' },
                      h('span', { className: `xht-diff-op xht-diff-op-${item.op || 'update'}` }, opLabels[item.op] || '改'),
                      item.row ? h('span', { className: 'xht-diff-mono' }, `R${item.row}`) : null,
                      item.primaryKey && item.primaryKey !== `R${item.row}`
                        ? h('span', { className: 'xht-diff-pk' }, item.row ? `(${item.primaryKey})` : item.primaryKey)
                        : null,
                    ),
                    h(
                      'td',
                      { className: 'xht-diff-col-field', title: item.colKey ? `${item.colLabel} (${item.colKey})` : item.colLabel },
                      h('span', { className: 'xht-diff-field-label' }, item.colLabel),
                      item.colLetter || item.colKey
                        ? h(
                            'span',
                            { className: 'xht-diff-col-letter' },
                            item.colLetter && item.colKey
                              ? `${item.colLetter}(${item.colKey})`
                              : (item.colLetter || item.colKey),
                          )
                        : null,
                    ),
                    h(
                      'td',
                      { className: 'xht-diff-col-val' },
                      h('span', { className: 'xht-diff-old', title: item.oldValue }, item.oldValue === '' ? '（空）' : item.oldValue),
                      h('span', { className: 'xht-diff-arrow' }, '→'),
                      h('span', { className: 'xht-diff-new', title: item.newValue }, item.newValue === '' ? '（空）' : item.newValue),
                      item.delta ? h('span', { className: 'xht-diff-delta' }, item.delta) : null,
                    ),
                  ),
                ),
              ),
            ),
            hiddenCount > 0
              ? h(
                  'button',
                  { type: 'button', className: 'xht-diff-more-btn', onClick: () => setExpandedAll(true) },
                  `展开其余 ${hiddenCount} 处变更明细`,
                )
              : null,
          ),
          canOpenTable || openErr
            ? h(
                'div',
                { className: 'xht-diff-footer' },
                canOpenTable
                  ? h(
                      'div',
                      { className: 'xht-diff-footer-actions' },
                      h(
                        'button',
                        { type: 'button', className: 'xht-diff-btn', onClick: handleOpen },
                        '在表格编辑器中打开',
                      ),
                    )
                  : null,
                openErr ? h('span', { className: 'xht-diff-feedback-err' }, openErr) : null,
              )
            : null,
        )
      }

      function TableDiffFenceLayer({ code, streaming, children }) {
        const parsed = useMemo(() => (streaming ? null : parseFlexibleDiffJson(code)), [code, streaming])
        if (streaming || !parsed) {
          return children
        }
        return h(TableDiffFenceCard, { data: parsed, rawCode: code, fallbackChildren: children })
      }

      for (const fenceLang of ['xiahua-table-diff', 'table-diff']) {
        ctx.effect(
          () => ctx.slots.inject('conversation.chat.markdown.fence', () => ctx.slots.register(
            { name: 'conversation.chat.markdown.fence', key: fenceLang, id: `xiahua-tables:fence:${fenceLang}` },
            TableDiffFenceLayer,
          )),
          `xiahua-tables: markdown fence ${fenceLang}`,
        )
      }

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

          /* 面板关闭时：在右上角图标条内为独立按钮让出精准 36px（28px 按钮 + 8px 间距，与 DSH 原生 headerUtilities 8px 间距完全一致） */
          body:not([data-xiahua-tables-open]) [data-sidebar-right-expand] {
            margin-right: 36px;
          }
          body:not([data-xiahua-tables-open]) [data-sidebar-right-panel] [data-sidebar-right-toggle] {
            margin-right: 36px;
          }

          /* 独立右上角开关按钮（28×28、15px 图标、top: 11px / right: 12px，与 DSH 原生 ExpandButton 像素级齐平） */
          .xht-toggle-btn {
            box-sizing: border-box;
            position: fixed;
            top: 11px;
            right: 12px;
            z-index: 46;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            width: 28px;
            height: 28px;
            padding: 0;
            border: none;
            border-radius: var(--dsw-radius-sm, 6px);
            background: transparent;
            color: var(--dsw-alias-label-secondary);
            cursor: pointer;
            pointer-events: auto;
            transition: background 120ms ease, color 120ms ease;
          }
          .xht-toggle-btn svg {
            width: 15px;
            height: 15px;
          }
          .xht-toggle-btn:hover {
            background: var(--dsw-alias-interactive-bg-hover);
            color: var(--dsw-alias-label-primary);
          }
          /* 面板展开时保持与 DSH 原生 SidebarRight 收起按钮一致的静谧透明态（仅 hover 出现底色，避免常驻灰块） */
          .xht-toggle-btn-open {
            background: transparent;
            color: var(--dsw-alias-label-secondary);
          }
          .xht-toggle-btn-open:hover {
            background: var(--dsw-alias-interactive-bg-hover);
            color: var(--dsw-alias-label-primary);
          }

          /* 独立右侧停靠面板（背景与边框 1:1 对齐 DSH 原生右侧边栏 ui-dockkit .tabHost 与 ui-sidebar-files .navigator） */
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
            background: var(--dsw-alias-bg-base);
            border-left: 0.5px solid var(--dsw-alias-border-l4, var(--dsw-alias-border-l3));
            color: var(--dsw-alias-label-primary);
            font-size: var(--dsh-content-font-size-secondary, 13px);
            line-height: 1.5;
            pointer-events: auto;
            overflow: hidden;
          }

          /* 左侧拖拽调宽条（与 DSH ui-dockkit .divider 悬浮渐变手感一致） */
          .xht-resize-handle {
            position: absolute;
            top: 0;
            bottom: 0;
            left: -4px;
            width: 8px;
            z-index: 5;
            cursor: col-resize;
            touch-action: none;
          }
          .xht-resize-handle::after {
            content: '';
            position: absolute;
            top: 0;
            bottom: 0;
            left: 3.5px;
            width: 1px;
            background: linear-gradient(to bottom, transparent, var(--dsw-alias-label-caption) 50%, transparent);
            opacity: 0;
            transition: opacity 120ms ease-out;
          }
          .xht-resize-handle:hover::after,
          .xht-resize-active::after {
            opacity: 1;
          }

          /* 顶部栏：50px 高度对齐 DSH 会话顶栏，右侧留出固定开关按钮位，无冗余胶囊标签 */
          .xht-header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 6px;
            height: 50px;
            padding: 0 42px 0 16px;
            border-bottom: 0.5px solid var(--dsw-alias-border-l3);
            flex: none;
          }
          .xht-header-title-group {
            display: flex;
            align-items: baseline;
            gap: 6px;
            min-width: 0;
          }
          .xht-header-title {
            font-size: 13px;
            font-weight: 500;
            color: var(--dsw-alias-label-primary);
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
          }
          .xht-header-count {
            flex: none;
            font-size: 12px;
            font-variant-numeric: tabular-nums;
            color: var(--dsw-alias-label-tertiary);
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
            background: transparent;
            color: var(--dsw-alias-label-secondary);
            display: inline-flex;
            align-items: center;
            justify-content: center;
            cursor: pointer;
            flex: none;
            transition: background 120ms ease, color 120ms ease;
          }
          .xht-icon-btn svg {
            width: 15px;
            height: 15px;
          }
          .xht-icon-btn:hover:not(:disabled) {
            background: var(--dsw-alias-interactive-bg-hover);
            color: var(--dsw-alias-label-primary);
          }
          .xht-icon-btn:disabled {
            opacity: 0.45;
            cursor: default;
          }

          /* 搜索栏：1:1 对齐 DSH ui-sidebar-files FilesBody.module.css (.searchBar / .searchField) */
          .xht-toolbar {
            flex: 0 0 auto;
            height: 42px;
            padding: 8px 8px 4px;
          }
          .xht-search-box {
            display: flex;
            align-items: center;
            gap: 4px;
            height: 100%;
            padding: 0 4px 0 8px;
            background: var(--dsw-alias-bg-layer-1);
            border: 0.5px solid var(--dsw-alias-border-l4, var(--dsw-alias-border-l3));
            border-radius: var(--dsw-radius-md, 8px);
            transition: border-color 120ms ease;
          }
          .xht-search-box:focus-within {
            border-color: var(--dsw-alias-state-business-primary, var(--dsw-alias-border-l1));
          }
          .xht-search-icon {
            display: inline-flex;
            align-items: center;
            color: var(--dsw-alias-label-tertiary);
            flex: none;
          }
          .xht-search-input {
            flex: 1 1 auto;
            min-width: 0;
            padding: 0 4px;
            border: none;
            outline: none;
            background: transparent;
            color: var(--dsw-alias-label-primary);
            font: inherit;
          }
          .xht-search-input::placeholder {
            color: var(--dsw-alias-label-dimmed, var(--dsw-alias-label-tertiary));
          }
          .xht-search-input::-webkit-search-cancel-button {
            display: none;
          }
          .xht-search-tool {
            width: 24px;
            height: 24px;
            padding: 0;
            border: none;
            border-radius: var(--dsw-radius-sm, 6px);
            background: transparent;
            color: var(--dsw-alias-label-secondary);
            display: inline-flex;
            align-items: center;
            justify-content: center;
            cursor: pointer;
            flex: none;
            transition: background 120ms ease, color 120ms ease;
          }
          .xht-search-tool:hover {
            background: var(--dsw-alias-interactive-bg-hover);
            color: var(--dsw-alias-label-primary);
          }
          .xht-search-status {
            flex: 0 0 auto;
            margin: 0;
            padding: 2px 16px 0;
            color: var(--dsw-alias-label-tertiary);
            font-size: 12px;
            line-height: 1.4;
          }

          /* 列表主体：1:1 对齐 DSH ui-sidebar-files FileTree.module.css */
          .xht-body {
            flex: 1 1 auto;
            min-height: 0;
            margin-right: 2px;
            padding: 6px 6px 12px 8px;
            overflow: auto;
            scrollbar-gutter: stable;
          }
          .xht-tree {
            display: flex;
            flex-direction: column;
            gap: 0;
          }
          .xht-row {
            width: 100%;
            padding: 5px 10px;
            border: none;
            border-radius: var(--dsw-radius-md, 8px);
            background: transparent;
            color: var(--dsw-alias-label-primary);
            display: flex;
            align-items: center;
            gap: 6px;
            text-align: left;
            cursor: pointer;
            font: inherit;
            user-select: none;
            transition: background 100ms ease;
          }
          .xht-row:hover {
            background: var(--dsw-alias-interactive-bg-hover);
          }
          .xht-file-selected,
          .xht-file-selected:hover {
            background: var(--dsw-alias-interactive-bg-active, var(--dsw-alias-interactive-bg-hover));
          }
          .xht-dir-row {
            font-weight: 400;
            color: var(--dsw-alias-label-primary);
          }
          .xht-icon {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            flex: 0 0 auto;
          }
          .xht-folder-icon {
            color: var(--dsw-alias-label-tertiary);
          }
          .xht-file-icon {
            color: var(--dsw-static-green-500, #22c55e);
          }
          .xht-file-type-icon {
            display: block;
            flex: 0 0 auto;
          }
          .xht-name {
            flex: 1 1 auto;
            min-width: 0;
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
          }
          .xht-match {
            color: var(--dsw-alias-state-business-primary, #2563eb);
            background: transparent;
          }
          .xht-dir-count {
            flex: none;
            font-size: 11.5px;
            color: var(--dsw-alias-label-tertiary);
            font-variant-numeric: tabular-nums;
          }
          .xht-copied-hint {
            flex: none;
            font-size: 11px;
            color: var(--dsw-alias-label-tertiary);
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
          .xht-file-row:hover .xht-copied-hint,
          .xht-file-row:focus-within .xht-copied-hint {
            display: none;
          }
          .xht-mini-btn {
            width: 22px;
            height: 22px;
            padding: 0;
            border: none;
            border-radius: var(--dsw-radius-sm, 6px);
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

          /* ─── 对话内字段级可视化 Diff 卡片（tool.call.toolview: xiahua_table_edit） ─── */
          .xht-diff-card {
            margin: 6px 0;
            border-radius: var(--dsw-radius-md, 10px);
            corner-shape: superellipse(1.5);
            background: var(--dsw-alias-bg-layer-1, #f8fafc);
            border: 0.5px solid var(--dsw-alias-border-l2, rgba(15, 23, 42, 0.12));
            color: var(--dsw-alias-label-primary, #1f2329);
            font-size: 12.5px;
            overflow: hidden;
          }
          .xht-diff-card.is-reverted {
            opacity: 0.84;
          }
          .xht-diff-card.xht-diff-conflict {
            border-color: rgba(217, 119, 6, 0.42);
            background: rgba(245, 158, 11, 0.06);
          }
          .xht-diff-card.xht-diff-error {
            border-color: rgba(220, 38, 38, 0.35);
            background: rgba(239, 68, 68, 0.05);
          }
          .xht-diff-pending {
            display: flex;
            align-items: center;
            gap: 8px;
            padding: 9px 12px;
            color: var(--dsw-alias-label-secondary);
          }
          .xht-diff-dot {
            width: 8px;
            height: 8px;
            border-radius: 999px;
            background: var(--dsw-alias-brand-primary, #2563eb);
            animation: xhtPulse 1.1s ease-in-out infinite;
            flex: none;
          }
          @keyframes xhtPulse {
            0%, 100% { opacity: 0.35; transform: scale(0.9); }
            50% { opacity: 1; transform: scale(1.1); }
          }
          .xht-diff-header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
            padding: 9px 12px;
            border-bottom: 0.5px solid var(--dsw-alias-border-l3, rgba(15, 23, 42, 0.08));
            flex-wrap: wrap;
          }
          .xht-diff-title-row {
            display: flex;
            align-items: center;
            gap: 6px;
            min-width: 0;
            flex-wrap: wrap;
          }
          .xht-diff-icon-ok { color: #16a34a; flex: none; }
          .xht-diff-icon-warn { color: #d97706; flex: none; }
          [data-ds-dark-theme] .xht-diff-icon-ok { color: #4ade80; }
          [data-ds-dark-theme] .xht-diff-icon-warn { color: #fbbf24; }
          .xht-diff-table-name {
            font-weight: 600;
            font-size: 13px;
            color: var(--dsw-alias-label-primary);
          }
          .xht-diff-sheet-pill {
            padding: 1px 6px;
            border-radius: 5px;
            background: var(--dsw-alias-bg-layer-2, rgba(15, 23, 42, 0.06));
            color: var(--dsw-alias-label-secondary);
            font-size: 11.5px;
            font-weight: 500;
          }
          .xht-diff-stats {
            font-size: 11.5px;
            color: var(--dsw-alias-label-tertiary);
          }
          .xht-diff-badge {
            padding: 2px 8px;
            border-radius: 999px;
            font-size: 11px;
            font-weight: 600;
            flex: none;
          }
          .xht-diff-badge-ok {
            background: rgba(22, 163, 74, 0.12);
            color: #15803d;
          }
          .xht-diff-badge-reverted {
            background: var(--dsw-alias-bg-layer-2, rgba(100, 116, 139, 0.14));
            color: var(--dsw-alias-label-secondary);
          }
          .xht-diff-badge-warn {
            background: rgba(217, 119, 6, 0.15);
            color: #b45309;
          }
          .xht-diff-badge-err {
            background: rgba(220, 38, 38, 0.12);
            color: #b91c1c;
          }
          [data-ds-dark-theme] .xht-diff-badge-ok {
            background: rgba(74, 222, 128, 0.16);
            color: #86efac;
          }
          [data-ds-dark-theme] .xht-diff-badge-warn {
            background: rgba(251, 191, 36, 0.18);
            color: #fcd34d;
          }
          [data-ds-dark-theme] .xht-diff-badge-err {
            background: rgba(248, 113, 113, 0.16);
            color: #fca5a5;
          }
          .xht-diff-conflict-msg {
            padding: 9px 12px 4px;
            line-height: 1.55;
            white-space: pre-wrap;
            color: var(--dsw-alias-label-primary);
          }
          .xht-diff-conflict-hint {
            padding: 2px 12px 10px;
            font-size: 12px;
            line-height: 1.5;
            color: var(--dsw-alias-label-secondary);
          }
          .xht-diff-table-wrap {
            max-height: 268px;
            overflow: auto;
            background: var(--dsw-alias-bg-base, #ffffff);
          }
          .xht-diff-card .xht-diff-table {
            width: 100%;
            margin: 0;
            border: none;
            border-collapse: collapse;
            font-size: 12px;
            line-height: 1.35;
          }
          .xht-diff-card .xht-diff-table th {
            position: sticky;
            top: 0;
            text-align: left;
            padding: 6px 10px;
            font-size: 11px;
            font-weight: 600;
            line-height: 1.35;
            color: var(--dsw-alias-label-tertiary);
            background: var(--dsw-alias-bg-layer-1, #f8fafc);
            border: none;
            border-bottom: 0.5px solid var(--dsw-alias-border-l3, rgba(15, 23, 42, 0.08));
          }
          .xht-diff-card .xht-diff-table td {
            padding: 6px 10px;
            line-height: 1.35;
            border: none;
            border-bottom: 0.5px solid var(--dsw-alias-border-l3, rgba(15, 23, 42, 0.06));
            vertical-align: middle;
          }
          .xht-diff-card .xht-diff-table tr:last-child td {
            border-bottom: none;
          }
          .xht-diff-col-row {
            white-space: nowrap;
          }
          .xht-diff-op {
            display: inline-block;
            width: 17px;
            height: 17px;
            line-height: 17px;
            text-align: center;
            border-radius: 4px;
            font-size: 10.5px;
            font-weight: 600;
            margin-right: 5px;
          }
          .xht-diff-op-update { background: rgba(37, 99, 235, 0.12); color: #1d4ed8; }
          .xht-diff-op-add { background: rgba(22, 163, 74, 0.12); color: #15803d; }
          .xht-diff-op-clone { background: rgba(147, 51, 234, 0.12); color: #7e22ce; }
          [data-ds-dark-theme] .xht-diff-op-update { background: rgba(96, 165, 250, 0.18); color: #93c5fd; }
          [data-ds-dark-theme] .xht-diff-op-add { background: rgba(74, 222, 128, 0.18); color: #86efac; }
          [data-ds-dark-theme] .xht-diff-op-clone { background: rgba(192, 132, 252, 0.18); color: #d8b4fe; }
          .xht-diff-mono {
            font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
            font-weight: 600;
          }
          .xht-diff-pk {
            margin-left: 4px;
            color: var(--dsw-alias-label-secondary);
            font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
            font-size: 11.5px;
          }
          .xht-diff-col-field {
            display: flex;
            flex-direction: column;
            gap: 1px;
          }
          .xht-diff-field-label {
            font-weight: 500;
            color: var(--dsw-alias-label-primary);
          }
          .xht-diff-col-letter {
            font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
            font-size: 10.5px;
            color: var(--dsw-alias-label-tertiary);
          }
          .xht-diff-col-val {
            word-break: break-all;
            line-height: 1.5;
          }
          .xht-diff-old {
            display: inline-block;
            padding: 1px 5px;
            border-radius: 4px;
            background: rgba(239, 68, 68, 0.10);
            color: #b91c1c;
            text-decoration: line-through;
            font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
            max-width: 240px;
            overflow: hidden;
            text-overflow: ellipsis;
            vertical-align: middle;
          }
          .xht-diff-arrow {
            margin: 0 6px;
            color: var(--dsw-alias-label-tertiary);
            font-weight: 600;
          }
          .xht-diff-new {
            display: inline-block;
            padding: 1px 5px;
            border-radius: 4px;
            background: rgba(22, 163, 74, 0.13);
            color: #15803d;
            font-weight: 600;
            font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
            max-width: 260px;
            overflow: hidden;
            text-overflow: ellipsis;
            vertical-align: middle;
          }
          [data-ds-dark-theme] .xht-diff-old {
            background: rgba(248, 113, 113, 0.16);
            color: #fca5a5;
          }
          [data-ds-dark-theme] .xht-diff-new {
            background: rgba(74, 222, 128, 0.16);
            color: #86efac;
          }
          .xht-diff-more-btn {
            display: block;
            width: 100%;
            padding: 6px;
            border: none;
            border-top: 0.5px solid var(--dsw-alias-border-l3);
            background: transparent;
            color: var(--dsw-alias-label-secondary);
            font-size: 11.5px;
            cursor: pointer;
          }
          .xht-diff-more-btn:hover {
            background: var(--dsw-alias-interactive-bg-hover);
            color: var(--dsw-alias-label-primary);
          }
          .xht-diff-footer {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
            padding: 8px 12px;
            border-top: 0.5px solid var(--dsw-alias-border-l3, rgba(15, 23, 42, 0.08));
            flex-wrap: wrap;
          }
          .xht-diff-footer-actions {
            display: flex;
            align-items: center;
            gap: 6px;
            flex-wrap: wrap;
          }
          .xht-diff-btn {
            height: 26px;
            padding: 0 10px;
            border-radius: var(--dsw-radius-sm, 6px);
            border: 0.5px solid var(--dsw-alias-border-l2, rgba(15, 23, 42, 0.15));
            background: var(--dsw-alias-bg-base, #ffffff);
            color: var(--dsw-alias-label-primary);
            font-size: 11.5px;
            font-weight: 500;
            cursor: pointer;
            transition: background 120ms ease, border-color 120ms ease, opacity 120ms ease;
          }
          .xht-diff-btn:hover:not(:disabled) {
            background: var(--dsw-alias-interactive-bg-hover);
          }
          .xht-diff-btn-primary {
            background: var(--dsw-alias-brand-primary, #1f2329);
            border-color: transparent;
            color: var(--dsw-alias-bg-base, #ffffff);
          }
          .xht-diff-btn-primary:hover:not(:disabled) {
            opacity: 0.9;
            background: var(--dsw-alias-brand-primary, #1f2329);
          }
          .xht-diff-btn-danger {
            border-color: rgba(220, 38, 38, 0.35);
            color: #b91c1c;
          }
          .xht-diff-btn-danger:hover:not(:disabled) {
            background: rgba(239, 68, 68, 0.08);
          }
          [data-ds-dark-theme] .xht-diff-btn-danger {
            border-color: rgba(248, 113, 113, 0.35);
            color: #fca5a5;
          }
          .xht-diff-btn:disabled,
          .xht-diff-btn.is-disabled {
            opacity: 0.55;
            cursor: not-allowed;
          }
          .xht-diff-feedback-ok {
            font-size: 11.5px;
            color: #15803d;
          }
          .xht-diff-feedback-err {
            font-size: 11.5px;
            color: #b91c1c;
          }
          [data-ds-dark-theme] .xht-diff-feedback-ok { color: #86efac; }
          [data-ds-dark-theme] .xht-diff-feedback-err { color: #fca5a5; }
          .xht-turn-tail-diffs {
            display: flex;
            flex-direction: column;
            gap: 8px;
            margin: 8px 0 4px;
            width: 100%;
          }
          .xht-diff-fence-card {
            margin: 10px 0;
          }
          .xht-diff-header-right {
            display: inline-flex;
            align-items: center;
            gap: 6px;
            flex-shrink: 0;
          }
          .xht-diff-icon-info {
            color: #2563eb;
            flex-shrink: 0;
          }
          [data-ds-dark-theme] .xht-diff-icon-info { color: #60a5fa; }
          .xht-diff-badge-proposal {
            background: rgba(37, 99, 235, 0.11);
            color: #1d4ed8;
          }
          .xht-diff-badge-compare {
            background: rgba(124, 58, 237, 0.12);
            color: #6d28d9;
          }
          [data-ds-dark-theme] .xht-diff-badge-proposal {
            background: rgba(96, 165, 250, 0.18);
            color: #93c5fd;
          }
          [data-ds-dark-theme] .xht-diff-badge-compare {
            background: rgba(167, 139, 250, 0.18);
            color: #c4b5fd;
          }
          .xht-diff-op-delete {
            background: rgba(220, 38, 38, 0.12);
            color: #b91c1c;
          }
          [data-ds-dark-theme] .xht-diff-op-delete {
            background: rgba(248, 113, 113, 0.18);
            color: #fca5a5;
          }
          .xht-diff-summary {
            padding: 7px 12px;
            font-size: 12px;
            line-height: 1.5;
            color: var(--dsw-alias-label-secondary);
            background: var(--dsw-alias-bg-layer-1, rgba(0, 0, 0, 0.015));
            border-bottom: 0.5px solid var(--dsw-alias-border-l3, rgba(15, 23, 42, 0.06));
          }
          .xht-diff-delta {
            display: inline-block;
            margin-left: 6px;
            padding: 0 5px;
            border-radius: 999px;
            font-size: 10.5px;
            font-weight: 500;
            color: var(--dsw-alias-label-secondary);
            background: var(--dsw-alias-bg-layer-2, rgba(100, 116, 139, 0.12));
            vertical-align: middle;
          }
          .xht-diff-toggle-src {
            height: 22px;
            padding: 0 7px;
            border-radius: 5px;
            border: 0.5px solid var(--dsw-alias-border-l2, rgba(15, 23, 42, 0.14));
            background: transparent;
            color: var(--dsw-alias-label-tertiary);
            font-size: 11px;
            cursor: pointer;
          }
          .xht-diff-toggle-src:hover {
            background: var(--dsw-alias-interactive-bg-hover);
            color: var(--dsw-alias-label-primary);
          }
          .xht-diff-fence-raw-wrap {
            margin: 10px 0;
            border-radius: var(--dsw-radius-md, 10px);
            border: 0.5px solid var(--dsw-alias-border-l2, rgba(15, 23, 42, 0.12));
            overflow: hidden;
          }
          .xht-diff-fence-raw-bar {
            display: flex;
            align-items: center;
            justify-content: space-between;
            padding: 6px 10px;
            background: var(--dsw-alias-bg-layer-1, rgba(0, 0, 0, 0.02));
            border-bottom: 0.5px solid var(--dsw-alias-border-l3);
            font-size: 11.5px;
            color: var(--dsw-alias-label-secondary);
          }
          .xht-diff-raw-pre {
            margin: 0;
            padding: 10px 12px;
            overflow: auto;
            font-size: 12px;
            font-family: var(--ds-font-family-code);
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
