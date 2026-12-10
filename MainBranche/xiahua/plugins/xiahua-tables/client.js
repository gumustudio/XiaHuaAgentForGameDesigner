/* global window, navigator */
/**
 * 虾滑 V2 表格文件管理树插件 — DeepSeek Harness 原生客户端模块（./client）。
 *
 * 通过 DeepSeek Harness 官方插件机制注册为右侧边栏（ui-sidebar-right）的一等标签页：
 * - Guide 入口排在首位（order: 5），点击即可打开「表格文件」管理树；
 * - 直接复用 ctx.remote.workspaceFiles 扫描当前会话工作区下的 Excel / CSV 配置表；
 * - 100% 使用 DeepSeek Harness 官方 --dsw-* 主题变量，原生支持浅色/深色、分屏、浮动与快捷键；
 * - 暴露 window.__XIAHUA_TABLES_BRIDGE__ 供外层壳顶栏一键打开与联动搜索。
 */
window.__ModuleLoader__.load({
  id: 'xiahua-tables',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useCallback, useMemo, useRef } = React

    const TABLES_ID = 'xiahua-tables'
    const TABLES_KIND = 'xiahua-tables'
    const SHORTCUT_ID = 'xiahua.tables'
    const TABLE_EXT_RE = /\.(xlsx|xlsm|xls|xlsb|csv|tsv)$/i
    // `.xls` 子串可一次性命中 .xls / .xlsx / .xlsm / .xlsb，仅需两次 ripgrep 检索
    const TABLE_SEARCH_QUERIES = ['.xls', '.csv']
    const EXCLUDED_PATHS = [
      '.git', '.hg', '.svn', '.next', '.nuxt', '.pnpm-store', '.turbo', '.yarn',
      '.dsh-home', '.cache', '.idea', '.vscode', 'node_modules', 'dist', 'build',
      'coverage', 'out', 'Library', 'Temp', 'Logs', 'Saved', 'Intermediate',
      'Binaries', 'DerivedDataCache', '__pycache__',
    ]
    const EXCLUDED_DIRS = new Set(EXCLUDED_PATHS)
    const MAX_SCAN_DEPTH = 6
    const MAX_SCAN_DIRS = 160
    const LIST_CONCURRENCY = 10

    const inject = ['slots', 'sidebarRightTabs', 'sidebarRight', 'remote', 'remote.workspaceFiles']

    function encodeSegment(segment) {
      return encodeURIComponent(segment).replace(/%3A/gi, ':')
    }

    function encodePath(filePath) {
      return filePath.split('/').map(encodeSegment).join('/')
    }

    function sessionFileAddress(sessionId, absOrRelPath) {
      const normalized = String(absOrRelPath || '').replace(/\\/g, '/').replace(/^(?:\.\/)+/, '')
      return `dsh-resource://file/session/${encodeSegment(sessionId)}/${encodePath(normalized)}`
    }

    function joinPath(parent, name) {
      const clean = String(parent || '').replace(/[/\\]+$/, '')
      const sep = clean.includes('\\') && !clean.includes('/') ? '\\' : '/'
      return clean ? `${clean}${sep}${name}` : name
    }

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

    function extBadge(fileName) {
      const dot = fileName.lastIndexOf('.')
      if (dot < 0) return 'TBL'
      return fileName.slice(dot + 1).toUpperCase()
    }

    function isTableFile(name) {
      if (!name || name.startsWith('~$')) return false
      return TABLE_EXT_RE.test(name)
    }

    function TableSvgIcon({ size = 16, className }) {
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 16 16',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.35,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          className,
          'aria-hidden': 'true',
        },
        h('rect', { x: '2', y: '2.2', width: '12', height: '11.6', rx: '1.8' }),
        h('path', { d: 'M2 5.8h12M2 9.8h12M6.2 5.8v8M10.2 5.8v8' }),
      )
    }

    function TableGuideIcon({ size = 24, className }) {
      return h(TableSvgIcon, { size, className })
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
          stroke: 'currentColor', strokeWidth: 1.45, strokeLinecap: 'round', strokeLinejoin: 'round',
          className: spinning ? 'xh-spin' : undefined,
          'aria-hidden': 'true',
        },
        h('path', { d: 'M13 8a5 5 0 1 1-1.3-3.36' }),
        h('path', { d: 'M13 3.2v2.7h-2.7' }),
      )
    }

    function ChevronIcon({ expanded }) {
      return h(
        'svg',
        {
          width: 12, height: 12, viewBox: '0 0 16 16', fill: 'none',
          stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round',
          className: expanded ? 'xh-chevron xh-chevron-open' : 'xh-chevron',
          'aria-hidden': 'true',
        },
        h('path', { d: 'M6 3.8 10.2 8 6 12.2' }),
      )
    }

    function FolderIcon() {
      return h(
        'svg',
        {
          width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none',
          stroke: 'currentColor', strokeWidth: 1.35, strokeLinecap: 'round', strokeLinejoin: 'round',
          'aria-hidden': 'true',
        },
        h('path', { d: 'M2 4.2A1.4 1.4 0 0 1 3.4 2.8h2.9l1.3 1.5h5a1.4 1.4 0 0 1 1.4 1.4v6.1a1.4 1.4 0 0 1-1.4 1.4H3.4A1.4 1.4 0 0 1 2 11.8V4.2Z' }),
      )
    }

    function CollapseAllIcon() {
      return h(
        'svg',
        {
          width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none',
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

    /** 优先复用 DSH Host 端 ripgrep 极速检索表格文件（毫秒级），不可用时自动降级为并发目录扫描 */
    async function scanWorkspaceTables(workspaceFiles, sessionId, rootCwd, signal) {
      if (typeof workspaceFiles?.search === 'function') {
        try {
          const results = await Promise.all(
            TABLE_SEARCH_QUERIES.map((q) =>
              workspaceFiles.search(
                sessionId,
                { query: q, excludedPaths: EXCLUDED_PATHS, includeHidden: false, respectGitignore: true },
                signal,
              ),
            ),
          )
          if (signal.aborted) return null
          const allOk = results.every((r) => r && r.ok && r.value)
          if (allOk) {
            const seen = new Map()
            let truncated = false
            for (const r of results) {
              if (r.value.truncated || r.value.incomplete) truncated = true
              const matches = Array.isArray(r.value.matches) ? r.value.matches : []
              for (const m of matches) {
                if (!m || m.type !== 'file' || typeof m.path !== 'string') continue
                const relPath = m.path.replace(/\\/g, '/').replace(/^\/+/, '')
                const slash = relPath.lastIndexOf('/')
                const name = slash >= 0 ? relPath.slice(slash + 1) : relPath
                if (!isTableFile(name) || seen.has(relPath)) continue
                seen.set(relPath, {
                  name,
                  relPath,
                  absPath: joinPath(rootCwd, relPath),
                  ext: extBadge(name),
                })
              }
            }
            const files = [...seen.values()].sort((a, b) =>
              a.relPath.localeCompare(b.relPath, 'zh-CN', { numeric: true }),
            )
            return { files, truncated, scannedDirs: 0, method: 'search' }
          }
        } catch {
          if (signal.aborted) return null
        }
      }

      // 降级：并发 BFS 目录扫描
      let scannedDirs = 0
      let truncated = false
      const files = []
      const queue = [{ absPath: rootCwd, relPath: '', depth: 0 }]

      while (queue.length > 0) {
        if (signal.aborted) return null
        if (scannedDirs >= MAX_SCAN_DIRS) {
          truncated = true
          break
        }
        const batch = queue.splice(0, Math.min(LIST_CONCURRENCY, MAX_SCAN_DIRS - scannedDirs))
        scannedDirs += batch.length
        const responses = await Promise.all(
          batch.map((item) => workspaceFiles.list(sessionId, item.absPath, signal).catch(() => null)),
        )
        if (signal.aborted) return null
        for (let i = 0; i < batch.length; i += 1) {
          const current = batch[i]
          const result = responses[i]
          if (!result || !result.ok || !result.value) continue
          if (result.value.truncated) truncated = true
          const entries = Array.isArray(result.value.entries) ? result.value.entries : []
          for (const entry of entries) {
            if (!entry || typeof entry.name !== 'string') continue
            if (entry.type === 'directory') {
              if (current.depth >= MAX_SCAN_DEPTH) continue
              if (entry.name.startsWith('.') || EXCLUDED_DIRS.has(entry.name)) continue
              const nextRel = current.relPath ? `${current.relPath}/${entry.name}` : entry.name
              queue.push({
                absPath: joinPath(current.absPath, entry.name),
                relPath: nextRel,
                depth: current.depth + 1,
              })
            } else if (entry.type === 'file' && isTableFile(entry.name)) {
              const relPath = current.relPath ? `${current.relPath}/${entry.name}` : entry.name
              files.push({
                name: entry.name,
                relPath,
                absPath: joinPath(current.absPath, entry.name),
                ext: extBadge(entry.name),
                size: typeof entry.size === 'number' ? entry.size : undefined,
              })
            }
          }
        }
      }

      files.sort((a, b) => a.relPath.localeCompare(b.relPath, 'zh-CN', { numeric: true }))
      return { files, truncated, scannedDirs, method: 'list' }
    }

    /** 将扁平表格文件列表构造成仅含表格文件的目录树 */
    function buildTableTree(files, query) {
      const needle = String(query || '').trim().toLowerCase()
      const filtered = needle
        ? files.filter((f) => f.relPath.toLowerCase().includes(needle) || f.name.toLowerCase().includes(needle))
        : files

      const root = { kind: 'dir', path: '', name: '', dirs: new Map(), files: [], count: 0 }
      for (const file of filtered) {
        const parts = file.relPath.split('/')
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
      const toSorted = (node) => {
        const dirs = [...node.dirs.values()]
          .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }))
          .map((d) => {
            allDirPaths.push(d.path)
            return toSorted(d)
          })
        return { kind: 'dir', path: node.path, name: node.name, count: node.count, dirs, files: node.files }
      }

      return { tree: toSorted(root), matchedCount: filtered.length, allDirPaths }
    }

    function TablesTitle() {
      return h(
        React.Fragment,
        null,
        h(TableSvgIcon, { size: 15, className: 'xh-tab-title-icon' }),
        '表格',
      )
    }

    function apply(ctx) {
      // 外部（Electron 顶栏搜索框）推送搜索词到当前挂载的表格树
      const queryListeners = new Set()
      let pendingExternalQuery = undefined
      const subscribeExternalQuery = (fn) => {
        queryListeners.add(fn)
        return () => { queryListeners.delete(fn) }
      }
      const pushExternalQuery = (query) => {
        pendingExternalQuery = query
        for (const fn of queryListeners) {
          try { fn(query) } catch { /* ignore */ }
        }
      }

      const workspaceFilesApi = ctx.remote.workspaceFiles
      let lastScanDebug = { status: 'idle', ms: 0, method: '', count: 0, error: '' }

      function TablesBody(props) {
        const { useTabInfo, sessionId, useSessions } = props
        const { tab, panel } = useTabInfo()
        const cwd = useSessions((sessions) => selectSessionDirectory(sessions, sessionId))

        const [loading, setLoading] = useState(false)
        const [errorText, setErrorText] = useState('')
        const [scanData, setScanData] = useState({ files: [], truncated: false, scannedDirs: 0 })
        const [query, setQuery] = useState(() => {
          const initial = pendingExternalQuery ?? tab?.navigation?.params?.query ?? ''
          pendingExternalQuery = undefined
          return typeof initial === 'string' ? initial : ''
        })
        const [expandedDirs, setExpandedDirs] = useState(() => new Set())
        const [copiedPath, setCopiedPath] = useState('')
        const [refreshTick, setRefreshTick] = useState(0)
        const inputRef = useRef(null)

        const triggerRefresh = useCallback(() => {
          setRefreshTick((n) => n + 1)
        }, [])

        // 响应 DSH 标签栏自身的刷新命令
        useEffect(() => {
          if (!tab?.actions?.bindCommands) return undefined
          return tab.actions.bindCommands({ refresh: triggerRefresh })
        }, [tab?.actions, triggerRefresh])

        // 响应导航参数中的查询词
        const navQuery = tab?.navigation?.params?.query
        const navRevision = tab?.navigation?.revision
        useEffect(() => {
          if (typeof navQuery === 'string') {
            setQuery(navQuery)
            inputRef.current?.focus()
          }
        }, [navQuery, navRevision])

        // 响应顶栏联动搜索
        useEffect(() => subscribeExternalQuery((nextQuery) => {
          if (typeof nextQuery === 'string') {
            setQuery(nextQuery)
          }
          queueMicrotask(() => { inputRef.current?.focus() })
        }), [])

        // 扫描工作区表格文件
        useEffect(() => {
          if (!cwd) {
            setScanData({ files: [], truncated: false, scannedDirs: 0 })
            setErrorText('')
            setLoading(false)
            return undefined
          }
          const controller = new AbortController()
          const startedAt = Date.now()
          lastScanDebug = { status: 'scanning', ms: 0, method: '', count: 0, error: '' }
          setLoading(true)
          setErrorText('')
          scanWorkspaceTables(workspaceFilesApi, sessionId, cwd, controller.signal)
            .then((res) => {
              if (controller.signal.aborted || !res) return
              lastScanDebug = {
                status: 'done',
                ms: Date.now() - startedAt,
                method: res.method || 'unknown',
                count: res.files.length,
                error: '',
              }
              setScanData(res)
              // 默认展开一级目录
              const firstLevel = new Set()
              for (const f of res.files) {
                const idx = f.relPath.indexOf('/')
                if (idx > 0) firstLevel.add(f.relPath.slice(0, idx))
              }
              setExpandedDirs(firstLevel)
              setLoading(false)
            })
            .catch((err) => {
              if (controller.signal.aborted) return
              const msg = err instanceof Error ? err.message : String(err)
              lastScanDebug = { status: 'error', ms: Date.now() - startedAt, method: '', count: 0, error: msg }
              setErrorText(msg)
              setLoading(false)
            })
          return () => { controller.abort() }
        }, [sessionId, cwd, refreshTick])

        const { tree, matchedCount, allDirPaths } = useMemo(
          () => buildTableTree(scanData.files, query),
          [scanData.files, query],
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
          setExpandedDirs((prev) => {
            if (prev.size > 0) return new Set()
            return new Set(allDirPaths)
          })
        }, [allDirPaths])

        const openTableFile = useCallback((file) => {
          const address = sessionFileAddress(sessionId, file.absPath)
          if (!tab?.actions?.openResource) return
          try {
            if (panel?.isFloating) tab.actions.openResource(address)
            else tab.actions.openResource(address, { paneId: panel?.id })
          } catch {
            // 若当前无对应查看器，复制路径提示用户直接在对话中引用
            try {
              navigator.clipboard?.writeText(file.relPath)
              setCopiedPath(file.relPath)
              setTimeout(() => setCopiedPath(''), 1600)
            } catch { /* ignore */ }
          }
        }, [sessionId, tab?.actions, panel?.id, panel?.isFloating])

        const copyRelPath = useCallback((e, relPath) => {
          e.stopPropagation()
          try {
            navigator.clipboard?.writeText(relPath)
            setCopiedPath(relPath)
            setTimeout(() => setCopiedPath(''), 1600)
          } catch { /* ignore */ }
        }, [])

        const renderNode = (node, depth) => {
          const rows = []
          for (const dir of node.dirs) {
            const open = isSearching || expandedDirs.has(dir.path)
            rows.push(
              h(
                'button',
                {
                  key: `d:${dir.path}`,
                  type: 'button',
                  className: 'xh-tree-row xh-tree-dir',
                  style: { paddingLeft: `${10 + depth * 14}px` },
                  onClick: () => toggleDir(dir.path),
                  title: dir.path,
                },
                h(ChevronIcon, { expanded: open }),
                h('span', { className: 'xh-row-icon xh-folder-icon' }, h(FolderIcon)),
                h('span', { className: 'xh-row-name' }, dir.name),
                h('span', { className: 'xh-dir-count' }, String(dir.count)),
              ),
            )
            if (open) rows.push(...renderNode(dir, depth + 1))
          }

          for (const file of node.files) {
            const isCopied = copiedPath === file.relPath
            rows.push(
              h(
                'div',
                {
                  key: `f:${file.relPath}`,
                  role: 'button',
                  tabIndex: 0,
                  className: 'xh-tree-row xh-tree-file',
                  style: { paddingLeft: `${12 + depth * 14}px` },
                  onClick: () => openTableFile(file),
                  onKeyDown: (e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      openTableFile(file)
                    }
                  },
                  title: file.relPath,
                },
                h('span', { className: 'xh-row-icon xh-table-icon' }, h(TableSvgIcon, { size: 13 })),
                h('span', { className: 'xh-row-name' }, file.name),
                h(
                  'span',
                  {
                    className: file.ext === 'CSV' || file.ext === 'TSV'
                      ? 'xh-ext-pill xh-ext-csv'
                      : 'xh-ext-pill xh-ext-xlsx',
                  },
                  isCopied ? '已复制' : file.ext,
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'xh-copy-btn',
                    title: '复制相对路径',
                    onClick: (e) => copyRelPath(e, file.relPath),
                  },
                  h(CopyIcon),
                ),
              ),
            )
          }
          return rows
        }

        if (!cwd) {
          return h(
            'div',
            { className: 'xh-tables-root', 'data-xiahua-tables': 'no-workspace' },
            h(
              'div',
              { className: 'xh-empty-state' },
              h('div', { className: 'xh-empty-icon' }, h(TableSvgIcon, { size: 18 })),
              h('div', { className: 'xh-empty-title' }, '当前会话未绑定工作区'),
              h('div', { className: 'xh-empty-sub' }, '请在左侧选择或添加项目工作区后查看策划配置表'),
            ),
          )
        }

        const totalCount = scanData.files.length

        return h(
          'div',
          { className: 'xh-tables-root', 'data-xiahua-tables': 'ready' },
          // 顶部工具栏（完全复用 DSH toolbar 高度与边框规范）
          h(
            'div',
            { className: 'xh-toolbar' },
            h(
              'div',
              { className: 'xh-search-box' },
              h('span', { className: 'xh-search-icon' }, h(SearchIcon)),
              h('input', {
                ref: inputRef,
                type: 'text',
                className: 'xh-search-input',
                placeholder: '搜索表格...',
                value: query,
                onChange: (e) => setQuery(e.target.value),
              }),
              query
                ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'xh-clear-btn',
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
                  className: 'xh-tool-btn',
                  title: expandedDirs.size > 0 ? '折叠全部目录' : '展开全部目录',
                  onClick: toggleAllDirs,
                },
                h(CollapseAllIcon),
              )
              : null,
            h(
              'button',
              {
                type: 'button',
                className: 'xh-tool-btn',
                title: '刷新表格目录',
                disabled: loading,
                onClick: triggerRefresh,
              },
              h(RefreshIcon, { spinning: loading }),
            ),
          ),
          // 工作区与数量信息行
          h(
            'div',
            { className: 'xh-meta-strip' },
            h('span', { className: 'xh-meta-cwd', title: cwd }, cwd),
            h(
              'span',
              { className: 'xh-meta-count' },
              loading
                ? '扫描中...'
                : isSearching
                  ? `${matchedCount} / ${totalCount} 张表`
                  : `${totalCount} 张表`,
            ),
          ),
          // 树内容区
          h(
            'div',
            { className: 'xh-tree-body' },
            errorText
              ? h(
                'div',
                { className: 'xh-empty-state' },
                h('div', { className: 'xh-empty-title' }, '读取表格目录失败'),
                h('div', { className: 'xh-empty-sub' }, errorText),
              )
              : loading && totalCount === 0
                ? h(
                  'div',
                  { className: 'xh-empty-state' },
                  h('div', { className: 'xh-empty-sub' }, '正在扫描当前工作区的表格文件...'),
                )
                : matchedCount === 0
                  ? h(
                    'div',
                    { className: 'xh-empty-state' },
                    h('div', { className: 'xh-empty-icon' }, h(TableSvgIcon, { size: 18 })),
                    h(
                      'div',
                      { className: 'xh-empty-title' },
                      isSearching ? `未找到包含“${query.trim()}”的表格` : '无表格文件',
                    ),
                    h(
                      'div',
                      { className: 'xh-empty-sub' },
                      isSearching
                        ? '请尝试其他关键词或清空搜索条件'
                        : '当前工作区未发现 .xlsx / .csv 配置表，切换游戏项目目录后将自动列出',
                    ),
                  )
                  : h(
                    'div',
                    { className: 'xh-tree-list' },
                    renderNode(tree, 0),
                    scanData.truncated
                      ? h('div', { className: 'xh-truncated-note' }, `已扫描前 ${scanData.scannedDirs} 个目录（完整极速索引将在 M1 接入）`)
                      : null,
                  ),
          ),
        )
      }

      // 1. 注册快捷键（可选，不阻塞主注册）
      ctx.inject(['shortcuts'], (sCtx) => {
        sCtx.effect(() => sCtx.shortcuts.register({
          id: SHORTCUT_ID,
          label: () => '表格文件',
          aliases: ['tables', 'excel', 'xiahua tables', '表格文件'],
          defaults: {
            'desktop:macos': { code: 'KeyE', modifiers: ['primary', 'shift'] },
            'desktop:windows': { code: 'KeyE', modifiers: ['primary', 'shift'] },
            'desktop:linux': { code: 'KeyE', modifiers: ['primary', 'shift'] },
            'web:macos': { code: 'KeyT', modifiers: ['primary', 'alt'] },
            'web:windows': { code: 'KeyT', modifiers: ['primary', 'alt'] },
          },
          regions: ['page', 'editable', 'terminal'],
          modals: [],
          resolve: ({ target: element }) => {
            const target = sCtx.sidebarRight.commandTarget(element)
            if (target === undefined) return { status: 'blocked', reason: '请先打开一个会话' }
            return {
              status: 'handled',
              run: () => { sCtx.sidebarRight.openTabFromTarget(TABLES_KIND, target) },
            }
          },
        }), 'xiahua-tables: shortcut')
      })

      // 2. 注册为 DeepSeek Harness 右侧边栏一等标签类型（Guide 排序第 1 位）
      ctx.effect(() => ctx.sidebarRightTabs.register({
        id: TABLES_ID,
        kind: TABLES_KIND,
        priority: 'extension',
        title: () => '表格',
        guide: [{
          id: 'tables',
          commandId: SHORTCUT_ID,
          order: 5,
          title: () => '表格文件',
          description: () => '管理策划配置表目录树（Excel / CSV）',
          icon: TableGuideIcon,
        }],
      }), 'xiahua-tables: tab type')

      // 3. 注册标签内容与标题芯片插槽
      ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
        { name: 'sidebar.right.pane.tab', key: TABLES_ID },
        TablesBody,
      )), 'xiahua-tables: tab body')

      ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register(
        { name: 'sidebar.right.pane.tab.title', key: TABLES_ID },
        TablesTitle,
      )), 'xiahua-tables: tab title')

      // 4. 暴露与外层 Electron 顶栏联动的轻量桥接（在独立 Web 访问时零影响）
      ctx.effect(() => {
        const ensureConversationVisible = () => {
          try {
            const layout = ctx.get('layout')
            if (layout?.panelInfo?.getSnapshot?.()?.activePanelId !== null) {
              layout?.selectPanel?.(null)
            }
          } catch { /* ignore */ }
        }

        const bridge = {
          openTables(query) {
            ensureConversationVisible()
            const mounted = ctx.sidebarRight.mounted.getSnapshot()
            if (!mounted) return { ok: false, reason: 'no-session' }
            try {
              ctx.sidebarRight.openTab(
                TABLES_KIND,
                typeof query === 'string' ? { params: { query } } : undefined,
              )
              if (typeof query === 'string') pushExternalQuery(query)
              return { ok: true }
            } catch (err) {
              return { ok: false, reason: err instanceof Error ? err.message : String(err) }
            }
          },
          toggleTables() {
            ensureConversationVisible()
            const mounted = ctx.sidebarRight.mounted.getSnapshot()
            if (!mounted) return { ok: false, reason: 'no-session' }
            try {
              const expanded = ctx.sidebarRight.isExpanded()
              const active = ctx.sidebarRight.active()
              if (expanded && active?.kind === TABLES_KIND) {
                ctx.sidebarRight.toggleExpanded()
                return { ok: true, expanded: false }
              }
              ctx.sidebarRight.openTab(TABLES_KIND)
              return { ok: true, expanded: true }
            } catch (err) {
              return { ok: false, reason: err instanceof Error ? err.message : String(err) }
            }
          },
          getState() {
            try {
              const mounted = ctx.sidebarRight.mounted.getSnapshot()
              const expanded = Boolean(mounted && ctx.sidebarRight.isExpanded())
              const activeKind = mounted ? ctx.sidebarRight.active()?.kind : undefined
              return { mounted: Boolean(mounted), expanded, activeKind, scan: lastScanDebug }
            } catch {
              return { mounted: false, expanded: false, activeKind: undefined }
            }
          },
        }
        window.__XIAHUA_TABLES_BRIDGE__ = bridge
        return () => {
          if (window.__XIAHUA_TABLES_BRIDGE__ === bridge) {
            delete window.__XIAHUA_TABLES_BRIDGE__
          }
        }
      }, 'xiahua-tables: desktop bridge')
    }

    exports.inject = inject
    exports.apply = apply
    return module.exports
  },
  meta: () => ({
    stylesheets: {
      'xiahua-tables.css': {
        text: () => `
.xh-tab-title-icon {
  flex: none;
  margin-right: 4px;
  color: var(--dsw-alias-state-business-primary);
}
.xh-tables-root {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
  height: 100%;
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  font-family: var(--dsw-font-family);
}
.xh-toolbar {
  flex: none;
  display: flex;
  align-items: center;
  gap: 5px;
  height: 40px;
  padding: 6px 8px;
  border-bottom: 0.5px solid var(--dsw-alias-border-l3);
  background: var(--dsw-alias-bg-base);
}
.xh-search-box {
  position: relative;
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  height: 28px;
  padding: 0 22px 0 26px;
  border-radius: var(--dsw-radius-sm);
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-specific-sidebar-fill);
  transition: border-color 0.1s var(--ds-ease-in-out), background 0.1s var(--ds-ease-in-out);
}
.xh-search-box:focus-within {
  background: var(--dsw-specific-input-major);
  border-color: var(--dsw-alias-state-business-primary);
}
.xh-search-icon {
  position: absolute;
  left: 8px;
  display: inline-flex;
  color: var(--dsw-alias-label-tertiary);
  pointer-events: none;
}
.xh-search-input {
  width: 100%;
  border: none;
  outline: none;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
  font-size: 12.5px;
}
.xh-search-input::placeholder {
  color: var(--dsw-alias-label-caption);
}
.xh-clear-btn {
  position: absolute;
  right: 4px;
  width: 18px;
  height: 18px;
  border: none;
  border-radius: 50%;
  corner-shape: round;
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  line-height: 1;
}
.xh-clear-btn:hover {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}
.xh-tool-btn {
  flex: none;
  width: 28px;
  height: 28px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: var(--dsw-radius-sm);
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  cursor: pointer;
}
.xh-tool-btn:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}
.xh-tool-btn:disabled {
  opacity: 0.45;
  cursor: default;
}
.xh-meta-strip {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 5px 10px;
  font-size: 11px;
  color: var(--dsw-alias-label-tertiary);
  background: var(--dsw-specific-sidebar-fill);
  border-bottom: 0.5px solid var(--dsw-alias-border-l1);
}
.xh-meta-cwd {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  direction: rtl;
  text-align: left;
}
.xh-meta-count {
  flex: none;
  font-weight: 500;
  color: var(--dsw-alias-label-secondary);
}
.xh-tree-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 6px;
}
.xh-tree-list {
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.xh-tree-row {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  min-height: 28px;
  padding: 3px 8px;
  border: none;
  border-radius: var(--dsw-radius-sm);
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
  user-select: none;
}
.xh-tree-row:hover {
  background: var(--dsw-alias-interactive-bg-hover);
}
.xh-chevron {
  flex: none;
  color: var(--dsw-alias-label-tertiary);
  transition: transform 0.14s var(--ds-ease-in-out);
}
.xh-chevron-open {
  transform: rotate(90deg);
}
.xh-row-icon {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.xh-folder-icon {
  color: var(--dsw-alias-label-secondary);
}
.xh-table-icon {
  color: var(--dsw-alias-state-business-primary);
}
.xh-row-name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.xh-dir-count {
  flex: none;
  font-size: 11px;
  color: var(--dsw-alias-label-caption);
  padding: 0 4px;
}
.xh-ext-pill {
  flex: none;
  font-size: 10px;
  font-weight: 500;
  padding: 1px 6px;
  border-radius: 9999px;
  corner-shape: round;
  letter-spacing: 0.2px;
}
.xh-ext-xlsx {
  background: var(--dsw-alias-state-success-tertiary);
  color: var(--dsw-alias-state-success-primary);
}
.xh-ext-csv {
  background: var(--dsw-alias-state-business-tertiary);
  color: var(--dsw-alias-state-business-primary);
}
.xh-copy-btn {
  flex: none;
  width: 22px;
  height: 22px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  opacity: 0;
  cursor: pointer;
}
.xh-tree-file:hover .xh-copy-btn,
.xh-tree-file:focus-within .xh-copy-btn {
  opacity: 1;
}
.xh-copy-btn:hover {
  background: var(--dsw-alias-interactive-bg-active);
  color: var(--dsw-alias-label-primary);
}
.xh-empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  padding: 48px 20px;
  gap: 8px;
}
.xh-empty-icon {
  width: 38px;
  height: 38px;
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-module-platform);
  color: var(--dsw-alias-label-tertiary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.xh-empty-title {
  font-size: 13px;
  font-weight: 500;
  color: var(--dsw-alias-label-secondary);
}
.xh-empty-sub {
  font-size: 11.5px;
  line-height: 1.55;
  color: var(--dsw-alias-label-caption);
  max-width: 240px;
}
.xh-truncated-note {
  margin-top: 8px;
  padding: 6px 8px;
  border-radius: var(--dsw-radius-sm);
  background: var(--dsw-specific-sidebar-fill);
  color: var(--dsw-alias-label-tertiary);
  font-size: 11px;
  text-align: center;
}
.xh-spin {
  animation: xh-spin-kf 0.8s linear infinite;
}
@keyframes xh-spin-kf {
  to { transform: rotate(360deg); }
}
`,
      },
    },
  }),
})
