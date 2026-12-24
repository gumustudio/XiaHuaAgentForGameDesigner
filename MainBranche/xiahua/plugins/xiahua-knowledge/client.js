/* global window, document, fetch, EventSource, FileReader */
/**
 * 虾滑 V2 可视化文件夹知识库与渐进式披露 — DeepSeek Harness 客户端模块（./client）。
 *
 * 1:1 对齐 DeepSeek Harness 原生界面视觉与交互节奏：
 * - 左侧边栏入口注册在 `sidebar.panellist`（order: 6，紧随「技能」下方），复用 DSH 原生 1px regular 雪碧图 `#dsw-icon-layers-outline-regular`；
 * - 主面板采用极简双栏工作台（左栏文件夹管理树 + 置顶总入口 INDEX.md；右栏文档预览/编辑 + AI 第 1 层 H1~H3 章节大纲侧栏）；
 * - 所有颜色、边框、圆角与字体均使用 `--dsw-*` 主题 Token，原生同步浅色 / 深色模式。
 */
window.__ModuleLoader__.load({
  id: 'xiahua-knowledge',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useCallback, useMemo, useRef } = React

    const PANEL_ID = 'xiahua-knowledge'
    const API_BASE = '/xiahua/knowledge'
    const inject = ['slots', 'layout']

    // ─── DSH Native Sprite Icons (1px regular non-scaling-stroke) ────────────

    function DshSpriteIcon({ symbolId, size = 16, className }) {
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

    function KnowledgePanelIcon({ size = 16 }) {
      return h(DshSpriteIcon, { symbolId: 'dsw-icon-layers-outline-regular', size })
    }

    function Switch({ checked, onChange, disabled, ariaLabel, title, stopPropagation = true }) {
      return h(
        'button',
        {
          type: 'button',
          role: 'switch',
          'aria-checked': Boolean(checked),
          'aria-label': ariaLabel,
          title: title || ariaLabel,
          className: `xhkb-switch ${checked ? 'is-on' : ''}`,
          disabled: Boolean(disabled),
          onClick: (e) => {
            if (stopPropagation) e.stopPropagation()
            if (!disabled) onChange(!checked)
          },
        },
        h('span', { className: 'xhkb-switch-thumb' }),
      )
    }

    // ─── API & Helpers ───────────────────────────────────────────────────────

    async function apiRequest(subPath, options = {}) {
      const url = subPath ? `${API_BASE}/${subPath}` : API_BASE
      const res = await fetch(url, {
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json', ...(options.headers || {}) },
        ...options,
      })
      const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }))
      if (!res.ok || data.ok === false) {
        throw new Error(data.error || `请求失败 (${res.status})`)
      }
      return data
    }

    function readFileAsText(file) {
      return new Promise((resolvePromise, rejectPromise) => {
        const reader = new FileReader()
        reader.onload = () => resolvePromise(String(reader.result || ''))
        reader.onerror = () => rejectPromise(new Error(`读取文件失败：${file?.name || ''}`))
        reader.readAsText(file, 'utf-8')
      })
    }

    function formatBytes(bytes) {
      const n = Number(bytes || 0)
      if (n < 1024) return `${n} B`
      return `${(n / 1024).toFixed(1)} KB`
    }

    function scopeLabelOf(scope) {
      if (scope === 'personal') return '个人知识库'
      if (scope === 'project') return '项目挂载目录'
      if (scope === 'builtin') return '内置预置库'
      return '总入口'
    }

    function formatBreadcrumb(vpath, activeProfileName) {
      if (!vpath || vpath === 'INDEX.md') return ['总入口', 'INDEX.md']
      const segs = String(vpath).split('/').filter(Boolean)
      if (segs.length === 0) return [vpath]
      const head = segs[0] === 'project' && activeProfileName
        ? `项目挂载 · ${activeProfileName}`
        : scopeLabelOf(segs[0])
      return [head, ...segs.slice(1)]
    }

    function parentFolderOf(vpath) {
      const s = String(vpath || '').trim()
      const idx = s.lastIndexOf('/')
      return idx > 0 ? s.slice(0, idx) : 'personal'
    }

    function getFolderBaseName(dirPath) {
      const s = String(dirPath || '').trim().replace(/[\\/]+$/, '')
      if (!s) return ''
      const parts = s.split(/[\\/]/)
      return parts[parts.length - 1] || s
    }

    // ─── Shared Store ────────────────────────────────────────────────────────

    function createKnowledgeStore() {
      let state = {
        loaded: false,
        loading: false,
        error: '',
        personalDir: '',
        builtinDir: '',
        cacheDir: '',
        stateFilePath: '',
        activeProfile: {
          id: 'default',
          name: '默认环境',
          knowledgeFolder: '',
          knowledgeExists: false,
          projectReadonly: true,
        },
        indexDoc: null,
        scopes: null,
        stats: { totalDocs: 0, enabledDocs: 0, disabledDocs: 0, personalDocs: 0, projectDocs: 0, builtinDocs: 0 },
      }
      const listeners = new Set()
      const emit = () => {
        for (const fn of listeners) {
          try { fn(state) } catch { /* ignore */ }
        }
      }
      const setState = (patch) => {
        state = { ...state, ...patch }
        emit()
      }
      const applySnapshot = (data) => {
        if (!data || !data.scopes) return
        setState({
          loaded: true,
          loading: false,
          error: '',
          personalDir: data.personalDir || state.personalDir,
          builtinDir: data.builtinDir || state.builtinDir,
          cacheDir: data.cacheDir || state.cacheDir,
          stateFilePath: data.stateFilePath || state.stateFilePath,
          activeProfile: data.activeProfile || state.activeProfile,
          indexDoc: data.indexDoc || state.indexDoc,
          scopes: data.scopes,
          stats: data.stats || state.stats,
        })
      }

      const load = async () => {
        setState({ loading: true, error: '' })
        try {
          const data = await apiRequest('')
          applySnapshot(data)
          return data
        } catch (err) {
          setState({ loading: false, error: err instanceof Error ? err.message : String(err) })
          return null
        }
      }

      const mutate = async (subPath, payload) => {
        const data = await apiRequest(subPath, {
          method: 'POST',
          body: JSON.stringify({ mountId: state.activeProfile?.mountId, ...payload }),
        })
        if (data.snapshot) applySnapshot(data.snapshot)
        return data
      }

      const loadDoc = async (vpath) => {
        return apiRequest(`doc?path=${encodeURIComponent(vpath || 'INDEX.md')}`)
      }

      return {
        getSnapshot: () => state,
        subscribe: (fn) => {
          listeners.add(fn)
          return () => listeners.delete(fn)
        },
        applySnapshot,
        load,
        mutate,
        loadDoc,
      }
    }

    function useKnowledgeStore(store) {
      const [snap, setSnap] = useState(() => store.getSnapshot())
      useEffect(() => {
        const unsub = store.subscribe(setSnap)
        setSnap(store.getSnapshot())
        if (!store.getSnapshot().loaded && !store.getSnapshot().loading) {
          void store.load()
        }
        return unsub
      }, [store])
      return snap
    }

    // ─── Safe Minimal Markdown Preview Renderer ──────────────────────────────

    function slugifyAnchor(raw) {
      const s = String(raw || '')
        .trim()
        .toLowerCase()
        .replace(/[`*_~[\]()]/g, '')
        .replace(/[^\p{L}\p{N}\s-]/gu, '')
        .replace(/\s+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '')
      return s || 'section'
    }

    function renderInlineMarkdown(text, linkLookup, onOpenLinkedDoc) {
      const str = String(text || '')
      const tokens = []
      const re = /(`[^`]+`|\[([^\]]+)\]\(([^)]+)\)|\*\*([^*]+)\*\*|\*([^*]+)\*)/g
      let last = 0
      let match
      let keyIdx = 0

      while ((match = re.exec(str)) !== null) {
        if (match.index > last) {
          tokens.push(str.slice(last, match.index))
        }
        const full = match[0]
        if (full.startsWith('`') && full.endsWith('`')) {
          tokens.push(h('code', { key: `ic-${keyIdx++}`, className: 'xhkb-inline-code' }, full.slice(1, -1)))
        } else if (match[2] !== undefined && match[3] !== undefined) {
          const label = match[2]
          const href = match[3].trim()
          const resolved = linkLookup.get(href)
          if (resolved && resolved.targetPath) {
            tokens.push(
              h(
                'button',
                {
                  key: `lk-${keyIdx++}`,
                  type: 'button',
                  className: `xhkb-md-link ${resolved.exists ? '' : 'is-missing'}`,
                  title: resolved.exists ? `跳转到 ${resolved.targetPath}` : `未找到文档：${resolved.targetPath}`,
                  onClick: () => {
                    if (resolved.exists) onOpenLinkedDoc(resolved.targetPath)
                  },
                },
                label,
              ),
            )
          } else if (/^https?:\/\//i.test(href)) {
            tokens.push(
              h('a', {
                key: `ex-${keyIdx++}`,
                className: 'xhkb-md-ext-link',
                href,
                target: '_blank',
                rel: 'noreferrer noopener',
              }, label),
            )
          } else {
            tokens.push(h('span', { key: `tx-${keyIdx++}`, className: 'xhkb-md-link is-missing' }, label))
          }
        } else if (match[4] !== undefined) {
          tokens.push(h('strong', { key: `st-${keyIdx++}` }, match[4]))
        } else if (match[5] !== undefined) {
          tokens.push(h('em', { key: `em-${keyIdx++}` }, match[5]))
        }
        last = match.index + full.length
      }

      if (last < str.length) {
        tokens.push(str.slice(last))
      }
      return tokens.length === 0 ? str : tokens
    }

    function MarkdownPreview({ content, linkedDocs, onOpenLinkedDoc }) {
      const linkLookup = useMemo(() => {
        const map = new Map()
        for (const item of (linkedDocs || [])) {
          if (item && item.rawHref) map.set(item.rawHref, item)
        }
        return map
      }, [linkedDocs])

      const blocks = useMemo(() => {
        const lines = String(content || '').replace(/\r\n?/g, '\n').split('\n')
        const out = []
        const seenAnchors = new Map()
        let i = 0

        const nextAnchor = (title) => {
          const base = slugifyAnchor(title)
          const count = (seenAnchors.get(base) || 0) + 1
          seenAnchors.set(base, count)
          return count === 1 ? base : `${base}-${count}`
        }

        while (i < lines.length) {
          const line = lines[i]
          const trimmed = line.trim()

          if (!trimmed || /^<!--[\s\S]*?-->$/.test(trimmed)) {
            i += 1
            continue
          }

          // Fenced code block
          const fenceMatch = /^(`{3,}|~{3,})(.*)$/.exec(trimmed)
          if (fenceMatch) {
            const ch = fenceMatch[1][0]
            const len = fenceMatch[1].length
            const lang = fenceMatch[2].trim()
            const codeLines = []
            i += 1
            while (i < lines.length) {
              const cur = lines[i].trim()
              if (cur.startsWith(ch.repeat(len)) && cur.replace(new RegExp(`^${ch}+`), '').trim() === '') {
                i += 1
                break
              }
              codeLines.push(lines[i])
              i += 1
            }
            out.push({ type: 'code', lang, text: codeLines.join('\n') })
            continue
          }

          // Heading H1~H6
          const headMatch = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line)
          if (headMatch) {
            const level = headMatch[1].length
            const title = headMatch[2].trim()
            const anchor = level <= 3 ? nextAnchor(title) : undefined
            out.push({ type: 'heading', level, title, anchor })
            i += 1
            continue
          }

          // Horizontal rule
          if (/^(?:[-*_]\s*){3,}$/.test(trimmed)) {
            out.push({ type: 'hr' })
            i += 1
            continue
          }

          // Blockquote
          if (trimmed.startsWith('>')) {
            const quoteLines = []
            while (i < lines.length && lines[i].trim().startsWith('>')) {
              quoteLines.push(lines[i].trim().replace(/^>\s?/, ''))
              i += 1
            }
            out.push({ type: 'quote', lines: quoteLines })
            continue
          }

          // Markdown Table
          if (
            trimmed.includes('|')
            && i + 1 < lines.length
            && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(lines[i + 1])
          ) {
            const parseCells = (row) => row.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim())
            const headers = parseCells(lines[i])
            i += 2
            const rows = []
            while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
              rows.push(parseCells(lines[i]))
              i += 1
            }
            out.push({ type: 'table', headers, rows })
            continue
          }

          // Unordered / Ordered List
          const listMatch = /^(\s*)([-*+]|\d+\.)\s+(.+)$/.exec(line)
          if (listMatch) {
            const ordered = /^\d+\.$/.test(listMatch[2])
            const items = []
            while (i < lines.length) {
              const m = /^(\s*)([-*+]|\d+\.)\s+(.+)$/.exec(lines[i])
              if (!m) break
              const isOrd = /^\d+\.$/.test(m[2])
              if (isOrd !== ordered) break
              items.push(m[3])
              i += 1
            }
            out.push({ type: 'list', ordered, items })
            continue
          }

          // Paragraph
          const paraLines = [line]
          i += 1
          while (i < lines.length) {
            const nxt = lines[i]
            const nxtTrim = nxt.trim()
            if (
              !nxtTrim
              || /^(`{3,}|~{3,})/.test(nxtTrim)
              || /^#{1,6}\s+/.test(nxt)
              || nxtTrim.startsWith('>')
              || /^(\s*)([-*+]|\d+\.)\s+/.test(nxt)
              || /^(?:[-*_]\s*){3,}$/.test(nxtTrim)
              || /^<!--/.test(nxtTrim)
            ) {
              break
            }
            paraLines.push(nxt)
            i += 1
          }
          out.push({ type: 'paragraph', text: paraLines.join('\n') })
        }

        return out
      }, [content])

      if (!String(content || '').trim()) {
        return h('div', { className: 'xhkb-preview-empty' }, '文档内容为空，切换到「编辑」开始撰写。')
      }

      return h(
        'article',
        { className: 'xhkb-md' },
        blocks.map((blk, idx) => {
          if (blk.type === 'heading') {
            const tag = `h${Math.min(Math.max(blk.level, 1), 6)}`
            return h(
              tag,
              {
                key: `b-${idx}`,
                'data-kb-anchor': blk.anchor || undefined,
                className: `xhkb-md-h xhkb-md-h${blk.level}`,
              },
              renderInlineMarkdown(blk.title, linkLookup, onOpenLinkedDoc),
            )
          }
          if (blk.type === 'code') {
            return h(
              'div',
              { key: `b-${idx}`, className: 'xhkb-code-wrap' },
              blk.lang ? h('div', { className: 'xhkb-code-lang' }, blk.lang) : null,
              h('pre', { className: 'xhkb-pre' }, h('code', null, blk.text)),
            )
          }
          if (blk.type === 'quote') {
            return h(
              'blockquote',
              { key: `b-${idx}`, className: 'xhkb-quote' },
              blk.lines.map((ln, j) => h('p', { key: j }, renderInlineMarkdown(ln, linkLookup, onOpenLinkedDoc))),
            )
          }
          if (blk.type === 'table') {
            return h(
              'div',
              { key: `b-${idx}`, className: 'xhkb-table-wrap' },
              h(
                'table',
                { className: 'xhkb-table' },
                h(
                  'thead',
                  null,
                  h(
                    'tr',
                    null,
                    blk.headers.map((cell, ci) => h('th', { key: ci }, renderInlineMarkdown(cell, linkLookup, onOpenLinkedDoc))),
                  ),
                ),
                h(
                  'tbody',
                  null,
                  blk.rows.map((row, ri) =>
                    h(
                      'tr',
                      { key: ri },
                      row.map((cell, ci) => h('td', { key: ci }, renderInlineMarkdown(cell, linkLookup, onOpenLinkedDoc))),
                    ),
                  ),
                ),
              ),
            )
          }
          if (blk.type === 'list') {
            return h(
              blk.ordered ? 'ol' : 'ul',
              { key: `b-${idx}`, className: 'xhkb-list' },
              blk.items.map((item, ii) => h('li', { key: ii }, renderInlineMarkdown(item, linkLookup, onOpenLinkedDoc))),
            )
          }
          if (blk.type === 'hr') {
            return h('hr', { key: `b-${idx}`, className: 'xhkb-hr' })
          }
          return h(
            'p',
            { key: `b-${idx}`, className: 'xhkb-p' },
            renderInlineMarkdown(blk.text, linkLookup, onOpenLinkedDoc),
          )
        }),
      )
    }

    // ─── Tree Filtering Helper ───────────────────────────────────────────────

    function filterFolderNode(node, queryLower) {
      if (!node) return null
      if (!queryLower) return node
      const selfMatches = node.name.toLowerCase().includes(queryLower)
        || node.vpath.toLowerCase().includes(queryLower)
      if (selfMatches) return node
      const folders = (node.folders || []).map((f) => filterFolderNode(f, queryLower)).filter(Boolean)
      const files = (node.files || []).filter((f) =>
        f.name.toLowerCase().includes(queryLower)
        || f.title.toLowerCase().includes(queryLower)
        || f.vpath.toLowerCase().includes(queryLower),
      )
      if (folders.length === 0 && files.length === 0) return null
      return { ...node, folders, files }
    }

    // ─── Action Modal (Create Doc / Create Folder / Rename-Move / Delete) ────

    function KnowledgeActionModal({ modal, busy, onClose, onConfirm }) {
      const [value, setValue] = useState('')
      const inputRef = useRef(null)

      useEffect(() => {
        if (!modal) return
        if (modal.type === 'rename') setValue(modal.vpath || '')
        else setValue('')
        const timer = setTimeout(() => {
          if (inputRef.current) {
            inputRef.current.focus()
            inputRef.current.select?.()
          }
        }, 20)
        return () => clearTimeout(timer)
      }, [modal])

      useEffect(() => {
        if (!modal) return undefined
        const onKey = (e) => { if (e.key === 'Escape') onClose() }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [modal, onClose])

      if (!modal) return null

      const isDelete = modal.type === 'delete'
      const titleMap = {
        'create-doc': '新建 Markdown 文档',
        'create-folder': '新建文件夹',
        rename: '重命名 / 移动路径',
        delete: modal.kind === 'folder' ? '删除文件夹' : '删除文档',
      }
      const placeholderMap = {
        'create-doc': '例如：伤害公式.md 或 战斗/技能倍率.md',
        'create-folder': '例如：战斗体系 或 活动/周年庆',
        rename: '例如：personal/新目录/新文件名.md',
      }

      const handleSubmit = (e) => {
        if (e) e.preventDefault()
        if (busy) return
        if (isDelete) {
          onConfirm({ type: 'delete', vpath: modal.vpath })
          return
        }
        const trimmed = value.trim()
        if (!trimmed) return
        onConfirm({ ...modal, value: trimmed })
      }

      return h(
        'div',
        {
          className: 'xhkb-overlay',
          onClick: (e) => { if (e.target === e.currentTarget && !busy) onClose() },
        },
        h(
          'form',
          { className: 'xhkb-modal', onSubmit: handleSubmit },
          h(
            'div',
            { className: 'xhkb-modal-head' },
            h('h3', { className: 'xhkb-modal-title' }, titleMap[modal.type] || '操作'),
            h(
              'button',
              { type: 'button', className: 'xhkb-icon-btn', onClick: onClose, 'aria-label': '关闭' },
              h(DshSpriteIcon, { symbolId: 'dsw-icon-close-outline-regular', size: 14 }),
            ),
          ),
          h(
            'div',
            { className: 'xhkb-modal-body' },
            isDelete
              ? h(
                'p',
                { className: 'xhkb-modal-desc' },
                `确认永久删除「${modal.vpath}」？`,
                modal.kind === 'folder' ? ' 该文件夹下的所有子文档也会被一并删除，此操作不可撤销。' : ' 此操作会删除磁盘文件且不可撤销。',
              )
              : h(
                React.Fragment,
                null,
                modal.parentPath
                  ? h('div', { className: 'xhkb-modal-meta' }, `目标目录：${modal.parentPath}`)
                  : null,
                h('input', {
                  ref: inputRef,
                  type: 'text',
                  className: 'xhkb-input',
                  placeholder: placeholderMap[modal.type] || '',
                  value,
                  onChange: (e) => setValue(e.target.value),
                }),
                modal.type === 'rename'
                  ? h('div', { className: 'xhkb-modal-hint' }, '可直接修改末尾名称重命名，或更改中间文件夹路径完成移动（保留 personal/ 或 project/ 前缀）。')
                  : null,
              ),
          ),
          h(
            'div',
            { className: 'xhkb-modal-foot' },
            h('button', { type: 'button', className: 'xhkb-btn xhkb-btn-sm', disabled: busy, onClick: onClose }, '取消'),
            h(
              'button',
              {
                type: 'submit',
                className: `xhkb-btn xhkb-btn-sm ${isDelete ? 'xhkb-btn-danger-solid' : 'xhkb-btn-primary'}`,
                disabled: busy || (!isDelete && !value.trim()),
              },
              busy ? '处理中…' : (isDelete ? '确认删除' : '确定'),
            ),
          ),
        ),
      )
    }

    // ─── Recursive Folder & File Tree Renderer ───────────────────────────────

    function TreeBranch({
      node,
      depth,
      selectedPath,
      expanded,
      onToggleExpand,
      onSelectDoc,
      onToggleEnabled,
      onOpenModal,
      forceExpanded,
    }) {
      const folders = node?.folders || []
      const files = node?.files || []
      const rows = []

      for (const folder of folders) {
        const isOpen = forceExpanded || expanded.has(folder.vpath)
        const dimmed = !folder.enabled
        rows.push(
          h(
            'div',
            {
              key: `f:${folder.vpath}`,
              className: `xhkb-tree-row xhkb-folder-row ${dimmed ? 'is-dimmed' : ''}`,
              style: { paddingLeft: `${10 + depth * 14}px` },
              onClick: () => onToggleExpand(folder.vpath),
              'data-kb-folder': folder.vpath,
            },
            h(
              'span',
              { className: 'xhkb-chevron' },
              h(DshSpriteIcon, {
                symbolId: isOpen ? 'dsw-icon-chevron-down-outline-regular' : 'dsw-icon-chevron-right-outline-regular',
                size: 12,
              }),
            ),
            h(
              'span',
              { className: 'xhkb-row-icon' },
              h(DshSpriteIcon, {
                symbolId: isOpen ? 'dsw-icon-folder-open-regular' : 'dsw-icon-folder-close-regular',
                size: 14,
              }),
            ),
            h('span', { className: 'xhkb-row-name', title: folder.vpath }, folder.name),
            h('span', { className: 'xhkb-row-count' }, `${folder.enabledDocCount}/${folder.docCount}`),
            h(
              'span',
              { className: 'xhkb-row-actions', onClick: (e) => e.stopPropagation() },
              !folder.readonly
                ? h(
                  React.Fragment,
                  null,
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'xhkb-mini-btn',
                      title: '在此新建文档',
                      onClick: () => onOpenModal({ type: 'create-doc', parentPath: folder.vpath }),
                    },
                    h(DshSpriteIcon, { symbolId: 'dsw-icon-plus-outline-regular', size: 12 }),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'xhkb-mini-btn',
                      title: '在此新建子文件夹',
                      onClick: () => onOpenModal({ type: 'create-folder', parentPath: folder.vpath }),
                    },
                    h(DshSpriteIcon, { symbolId: 'dsw-icon-project-add-outline-regular', size: 12 }),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'xhkb-mini-btn',
                      title: '重命名或移动文件夹',
                      onClick: () => onOpenModal({ type: 'rename', vpath: folder.vpath, kind: 'folder' }),
                    },
                    h(DshSpriteIcon, { symbolId: 'dsw-icon-edit-outline-regular', size: 12 }),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'xhkb-mini-btn is-danger',
                      title: '删除文件夹',
                      onClick: () => onOpenModal({ type: 'delete', vpath: folder.vpath, kind: 'folder' }),
                    },
                    h(DshSpriteIcon, { symbolId: 'dsw-icon-trash-outline-regular', size: 12 }),
                  ),
                )
                : null,
            ),
            h(Switch, {
              checked: folder.enabled,
              disabled: folder.inheritedDisabled,
              ariaLabel: `切换文件夹 ${folder.name} 启用状态`,
              title: folder.inheritedDisabled ? '上级目录已停用' : (folder.enabled ? '已启用（AI 可按需读取）' : '已停用（AI 不可见）'),
              onChange: (next) => onToggleEnabled(folder.vpath, 'folder', next),
            }),
          ),
        )

        if (isOpen) {
          rows.push(
            h(TreeBranch, {
              key: `sub:${folder.vpath}`,
              node: folder,
              depth: depth + 1,
              selectedPath,
              expanded,
              onToggleExpand,
              onSelectDoc,
              onToggleEnabled,
              onOpenModal,
              forceExpanded,
            }),
          )
        }
      }

      for (const file of files) {
        const isSelected = selectedPath === file.vpath
        const dimmed = !file.enabled
        rows.push(
          h(
            'div',
            {
              key: `d:${file.vpath}`,
              className: `xhkb-tree-row xhkb-file-row ${isSelected ? 'is-selected' : ''} ${dimmed ? 'is-dimmed' : ''}`,
              style: { paddingLeft: `${26 + depth * 14}px` },
              onClick: () => onSelectDoc(file.vpath),
              'data-kb-doc': file.vpath,
            },
            h(
              'span',
              { className: 'xhkb-row-icon' },
              h(DshSpriteIcon, { symbolId: 'dsw-icon-browse-outline-regular', size: 14 }),
            ),
            h('span', { className: 'xhkb-row-name', title: `${file.vpath} (${file.lineCount} 行)` }, file.name),
            h(
              'span',
              { className: 'xhkb-row-actions', onClick: (e) => e.stopPropagation() },
              !file.readonly
                ? h(
                  React.Fragment,
                  null,
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'xhkb-mini-btn',
                      title: '重命名或移动文档',
                      onClick: () => onOpenModal({ type: 'rename', vpath: file.vpath, kind: 'file' }),
                    },
                    h(DshSpriteIcon, { symbolId: 'dsw-icon-edit-outline-regular', size: 12 }),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'xhkb-mini-btn is-danger',
                      title: '删除文档',
                      onClick: () => onOpenModal({ type: 'delete', vpath: file.vpath, kind: 'file' }),
                    },
                    h(DshSpriteIcon, { symbolId: 'dsw-icon-trash-outline-regular', size: 12 }),
                  ),
                )
                : null,
            ),
            h(Switch, {
              checked: file.enabled,
              disabled: file.inheritedDisabled,
              ariaLabel: `切换文档 ${file.name} 启用状态`,
              title: file.inheritedDisabled ? '所在文件夹已停用' : (file.enabled ? '已启用（AI 可按需读取）' : '已停用（AI 不可见）'),
              onChange: (next) => onToggleEnabled(file.vpath, 'file', next),
            }),
          ),
        )
      }

      return h(React.Fragment, null, rows)
    }

    // ─── Main Knowledge Workbench Page ───────────────────────────────────────

    function KnowledgeWorkbenchPage({ store, controllerRef }) {
      const snap = useKnowledgeStore(store)
      const [selectedPath, setSelectedPath] = useState('INDEX.md')
      const [doc, setDoc] = useState(null)
      const [docLoading, setDocLoading] = useState(false)
      const [draft, setDraft] = useState('')
      const [mode, setMode] = useState('preview') // 'preview' | 'edit'
      const [showOutline, setShowOutline] = useState(true)
      const [searchQuery, setSearchQuery] = useState('')
      const [expanded, setExpanded] = useState(() => new Set([
        'builtin/01-虾滑工作台指南',
        'builtin/02-通用游戏配表规范',
        'builtin/03-游戏引擎MCP速查',
      ]))
      const [collapsedScopes, setCollapsedScopes] = useState(() => new Set())
      const [menuOpen, setMenuOpen] = useState(false)
      const [modal, setModal] = useState(null)
      const [busy, setBusy] = useState(false)
      const [saving, setSaving] = useState(false)
      const [syncingIndex, setSyncingIndex] = useState(false)
      const [toast, setToast] = useState({ kind: '', text: '' })

      const menuRef = useRef(null)
      const fileInputRef = useRef(null)
      const previewScrollRef = useRef(null)
      const editorRef = useRef(null)
      const toastTimerRef = useRef(null)
      const requestRef = useRef(0)
      const selectedPathRef = useRef(selectedPath)
      selectedPathRef.current = selectedPath

      const showToast = useCallback((kind, text) => {
        setToast({ kind, text })
        if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
        toastTimerRef.current = setTimeout(() => setToast({ kind: '', text: '' }), 3600)
      }, [])

      const fetchDoc = useCallback(async (vpath, options = {}) => {
        const target = vpath || 'INDEX.md'
        const sequence = ++requestRef.current
        setDocLoading(true)
        try {
          const loaded = await store.loadDoc(target)
          if (sequence !== requestRef.current) return
          setDoc(loaded)
          setDraft(loaded.content || '')
          setSelectedPath(loaded.vpath)
          if (options.forceMode) setMode(options.forceMode)
          else if (loaded.readonly && mode === 'edit') setMode('preview')
        } catch (err) {
          if (sequence !== requestRef.current) return
          if (target !== 'INDEX.md') {
            showToast('err', err instanceof Error ? err.message : String(err))
            try {
              const fallback = await store.loadDoc('INDEX.md')
              if (sequence !== requestRef.current) return
              setDoc(fallback)
              setDraft(fallback.content || '')
              setSelectedPath('INDEX.md')
            } catch { /* ignore */ }
          } else {
            showToast('err', err instanceof Error ? err.message : String(err))
          }
        } finally {
          if (sequence === requestRef.current) setDocLoading(false)
        }
      }, [store, mode, showToast])

      // 初始加载文档
      useEffect(() => {
        if (snap.loaded && !doc && !docLoading) {
          void fetchDoc(selectedPathRef.current || 'INDEX.md')
        }
      }, [snap.loaded, doc, docLoading, fetchDoc])

      // 暴露给 bridge 供脚本或外部联动调用
      useEffect(() => {
        if (!controllerRef) return
        controllerRef.current = {
          hasUnsaved: () => saving || isDirty,
          editStatus: () => ({ dirty: isDirty, saving }),
          selectDoc: (vpath, opts) => !isDirty && !saving && fetchDoc(vpath, opts),
          setMode: (nextMode) => setMode(nextMode === 'edit' ? 'edit' : 'preview'),
          syncIndex: () => handleSyncIndex(),
        }
      })

      // 订阅后端 SSE，分支切换或磁盘变动时自动刷新树
      useEffect(() => {
        let es = null
        try {
          es = new EventSource(`${API_BASE}/events`)
          es.onmessage = (evt) => {
            try {
              const payload = JSON.parse(evt.data || '{}')
              if (payload.type === 'changed') {
                void store.load()
              }
            } catch { /* ignore */ }
          }
        } catch { /* ignore */ }
        return () => {
          if (es) try { es.close() } catch { /* ignore */ }
        }
      }, [store])

      // 点击外部关闭 `+` 下拉菜单
      useEffect(() => {
        if (!menuOpen) return undefined
        const onDocClick = (e) => {
          if (menuRef.current && !menuRef.current.contains(e.target)) {
            setMenuOpen(false)
          }
        }
        document.addEventListener('mousedown', onDocClick)
        return () => document.removeEventListener('mousedown', onDocClick)
      }, [menuOpen])

      const isDirty = Boolean(doc && !doc.readonly && draft !== doc.content)

      // 分支消息只更新目录。旧稿仍绑定原分支，不能带着相同虚拟路径落到新目录。
      const mountChanged = doc?.scope === 'project' && doc.mountId !== snap.activeProfile?.mountId
      useEffect(() => {
        setModal(null)
        if (mountChanged && !isDirty && !saving) void fetchDoc('INDEX.md')
      }, [snap.activeProfile?.mountId, mountChanged, isDirty, saving, fetchDoc])

      const handleSave = useCallback(async () => {
        if (mountChanged) {
          showToast('err', '项目已切换，请切回原分支保存当前草稿')
          return
        }
        if (!doc || doc.readonly || saving) return
        setSaving(true)
        try {
          const res = await store.mutate('doc/save', {
            path: doc.vpath, content: draft, revision: doc.revision, mountId: doc.mountId,
          })
          if (res.doc) {
            setDoc(res.doc)
            setDraft(prev => prev === draft ? (res.doc.content || '') : prev)
          }
          showToast('ok', doc.isIndex ? '已保存总入口 INDEX.md（第 0 层即时生效）' : '已保存并更新索引')
        } catch (err) {
          showToast('err', err instanceof Error ? err.message : String(err))
        } finally {
          setSaving(false)
        }
      }, [doc, draft, saving, store, showToast, mountChanged])

      // Ctrl+S 快捷键保存
      useEffect(() => {
        const onKeyDown = (e) => {
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
            if (mode === 'edit' && doc && !doc.readonly) {
              e.preventDefault()
              void handleSave()
            }
          }
        }
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
      }, [mode, doc, handleSave])

      const handleSelectDoc = useCallback((vpath) => {
        if (saving || (vpath === selectedPath && doc && !mountChanged)) return
        if (isDirty && !window.confirm('当前文档有未保存修改，确定切换并放弃未保存更改吗？')) {
          return
        }
        void fetchDoc(vpath)
      }, [selectedPath, doc, isDirty, fetchDoc, saving, mountChanged])

      const handleToggleExpand = useCallback((folderVpath) => {
        setExpanded((prev) => {
          const next = new Set(prev)
          if (next.has(folderVpath)) next.delete(folderVpath)
          else next.add(folderVpath)
          return next
        })
      }, [])

      const handleToggleScopeCollapse = useCallback((scopeKey) => {
        setCollapsedScopes((prev) => {
          const next = new Set(prev)
          if (next.has(scopeKey)) next.delete(scopeKey)
          else next.add(scopeKey)
          return next
        })
      }, [])

      const handleToggleEnabled = useCallback(async (vpath, kind, enabled) => {
        try {
          await store.mutate('toggle', { path: vpath, kind, enabled })
          if (doc && (doc.vpath === vpath || doc.vpath.startsWith(`${vpath}/`))) {
            const refreshed = await store.loadDoc(doc.vpath)
            setDoc(refreshed)
          }
          showToast('ok', enabled ? '已启用，AI 将按需可见' : '已停用，AI 已屏蔽该范围')
        } catch (err) {
          showToast('err', err instanceof Error ? err.message : String(err))
        }
      }, [store, doc, showToast])

      const handleSyncIndex = useCallback(async () => {
        if (isDirty || saving) return showToast('err', '请先保存当前文档')
        if (syncingIndex) return
        setSyncingIndex(true)
        try {
          const res = await store.mutate('index/sync', {})
          if (res.doc) {
            setDoc(res.doc)
            setDraft(res.doc.content || '')
            setSelectedPath('INDEX.md')
          }
          showToast('ok', '已根据当前已启用文件夹树同步刷新 INDEX.md')
        } catch (err) {
          showToast('err', err instanceof Error ? err.message : String(err))
        } finally {
          setSyncingIndex(false)
        }
      }, [syncingIndex, store, showToast, isDirty, saving])

      const handleModalConfirm = useCallback(async (payload) => {
        if (controllerRef.current?.hasUnsaved?.()) return showToast('err', '请先保存当前文档')
        setBusy(true)
        try {
          if (payload.type === 'create-doc') {
            const res = await store.mutate('doc/create', {
              parentPath: payload.parentPath || 'personal',
              name: payload.value,
            })
            setModal(null)
            if (payload.parentPath && payload.parentPath.includes('/')) {
              setExpanded((prev) => new Set([...prev, payload.parentPath]))
            }
            if (res.doc) {
              setDoc(res.doc)
              setDraft(res.doc.content || '')
              setSelectedPath(res.doc.vpath)
              setMode('edit')
            }
            showToast('ok', `已新建文档：${res.doc?.vpath || payload.value}`)
          } else if (payload.type === 'create-folder') {
            const res = await store.mutate('folder/create', {
              parentPath: payload.parentPath || 'personal',
              name: payload.value,
            })
            setModal(null)
            setExpanded((prev) => {
              const next = new Set(prev)
              if (payload.parentPath && payload.parentPath.includes('/')) next.add(payload.parentPath)
              if (res.vpath) next.add(res.vpath)
              return next
            })
            showToast('ok', `已新建文件夹：${res.vpath || payload.value}`)
          } else if (payload.type === 'rename') {
            const res = await store.mutate('rename', { from: payload.vpath, to: payload.value })
            setModal(null)
            if (doc && (doc.vpath === payload.vpath || doc.vpath.startsWith(`${payload.vpath}/`))) {
              const nextDocPath = doc.vpath === payload.vpath
                ? res.to
                : `${res.to}${doc.vpath.slice(payload.vpath.length)}`
              await fetchDoc(nextDocPath)
            }
            showToast('ok', `已更新路径为：${res.to}`)
          } else if (payload.type === 'delete') {
            await store.mutate('delete', { path: payload.vpath })
            setModal(null)
            if (doc && (doc.vpath === payload.vpath || doc.vpath.startsWith(`${payload.vpath}/`))) {
              await fetchDoc('INDEX.md')
            }
            showToast('ok', `已删除：${payload.vpath}`)
          }
        } catch (err) {
          showToast('err', err instanceof Error ? err.message : String(err))
        } finally {
          setBusy(false)
        }
      }, [store, doc, fetchDoc, showToast])

      const handleImportFilesChange = useCallback(async (e) => {
        if (controllerRef.current?.hasUnsaved?.()) return showToast('err', '请先保存当前文档')
        const fileList = Array.from(e.target?.files || [])
        if (e.target) e.target.value = ''
        if (fileList.length === 0) return

        const targetFolder = selectedPath && selectedPath.startsWith('personal/')
          ? parentFolderOf(selectedPath)
          : 'personal'

        setBusy(true)
        try {
          const uploaded = []
          for (const file of fileList) {
            const text = await readFileAsText(file)
            uploaded.push({
              relPath: file.webkitRelativePath || file.name,
              content: text,
            })
          }
          const res = await store.mutate('import-files', { targetPath: targetFolder, files: uploaded })
          const count = res.imported?.length || 0
          if (count > 0) {
            await fetchDoc(res.imported[0])
            showToast('ok', `已导入 ${count} 篇，跳过 ${res.skipped?.length || 0} 篇`)
          } else {
            showToast('err', '文件已存在或格式不支持，未覆盖原文档')
          }
        } catch (err) {
          showToast('err', err instanceof Error ? err.message : String(err))
        } finally {
          setBusy(false)
        }
      }, [selectedPath, store, fetchDoc, showToast])

      const handleImportFolder = useCallback(async () => {
        if (controllerRef.current?.hasUnsaved?.()) return showToast('err', '请先保存当前文档')
        setMenuOpen(false)
        setBusy(true)
        try {
          const res = await store.mutate('import-folder', { targetPath: 'personal' })
          if (res.canceled) return
          const count = res.imported?.length || 0
          if (count > 0) {
            await fetchDoc(res.imported[0])
            showToast('ok', `已导入 ${count} 篇，跳过 ${res.skipped || 0} 篇`)
          } else {
            showToast('err', '文件已存在或格式不支持，未覆盖原文档')
          }
        } catch (err) {
          showToast('err', err instanceof Error ? err.message : String(err))
        } finally {
          setBusy(false)
        }
      }, [store, fetchDoc, showToast])

      const handleMountProject = useCallback(async (payload) => {
        if (controllerRef.current?.hasUnsaved?.()) return showToast('err', '请先保存当前文档')
        setBusy(true)
        try {
          const res = await store.mutate('project-mount', payload)
          if (res.canceled) return
          if (payload.folder === '') {
            showToast('ok', '已解除当前分支的项目文档目录挂载')
            if (selectedPath.startsWith('project/')) await fetchDoc('INDEX.md')
          } else if (typeof payload.projectReadonly === 'boolean') {
            showToast('ok', payload.projectReadonly ? '项目挂载目录已设为只读保护' : '项目挂载目录已开放编辑')
            if (doc && doc.scope === 'project') await fetchDoc(doc.vpath)
          } else {
            showToast('ok', '已挂载当前分支项目文档目录')
          }
        } catch (err) {
          showToast('err', err instanceof Error ? err.message : String(err))
        } finally {
          setBusy(false)
        }
      }, [store, selectedPath, doc, fetchDoc, showToast])

      const handleOpenOsDir = useCallback(async (scope) => {
        setMenuOpen(false)
        try {
          await store.mutate('open-dir', { scope })
        } catch (err) {
          showToast('err', err instanceof Error ? err.message : String(err))
        }
      }, [store, showToast])

      const handleJumpHeading = useCallback((heading) => {
        if (!heading) return
        if (mode === 'preview') {
          const container = previewScrollRef.current
          if (!container) return
          const target = container.querySelector(`[data-kb-anchor="${CSS.escape(heading.anchor)}"]`)
          if (target) {
            target.scrollIntoView({ behavior: 'smooth', block: 'start' })
          }
        } else if (editorRef.current) {
          const lines = draft.split('\n')
          let offset = 0
          for (let i = 0; i < Math.min(heading.startLine - 1, lines.length); i += 1) {
            offset += lines[i].length + 1
          }
          editorRef.current.focus()
          editorRef.current.setSelectionRange(offset, offset)
        }
      }, [mode, draft])

      const queryLower = searchQuery.trim().toLowerCase()
      const filteredPersonal = useMemo(
        () => filterFolderNode(snap.scopes?.personal, queryLower),
        [snap.scopes?.personal, queryLower],
      )
      const filteredProject = useMemo(
        () => filterFolderNode(snap.scopes?.project, queryLower),
        [snap.scopes?.project, queryLower],
      )
      const filteredBuiltin = useMemo(
        () => filterFolderNode(snap.scopes?.builtin, queryLower),
        [snap.scopes?.builtin, queryLower],
      )

      const breadcrumbs = useMemo(
        () => formatBreadcrumb(doc?.vpath || selectedPath, snap.activeProfile?.name),
        [doc?.vpath, selectedPath, snap.activeProfile?.name],
      )

      const draftMetrics = useMemo(() => {
        const text = mode === 'edit' ? draft : (doc?.content || '')
        const lines = text ? text.split('\n').length : 0
        const bytes = new window.TextEncoder().encode(text).length
        const tokens = Math.ceil(text.length * 0.48)
        return { lines, bytes, tokens }
      }, [mode, draft, doc?.content])

      const indexDoc = snap.indexDoc

      const renderScopeSection = (scopeKey, label, rootNode, filteredNode, options = {}) => {
        if (!rootNode) return null
        const isCollapsed = collapsedScopes.has(scopeKey)
        const countText = `${rootNode.enabledDocCount}/${rootNode.docCount}`
        const isEmptyTree = !filteredNode || ((filteredNode.folders?.length || 0) === 0 && (filteredNode.files?.length || 0) === 0)

        return h(
          'div',
          { className: 'xhkb-scope-section', 'data-kb-scope': scopeKey },
          h(
            'div',
            {
              className: `xhkb-scope-head ${!rootNode.enabled ? 'is-dimmed' : ''}`,
              onClick: () => handleToggleScopeCollapse(scopeKey),
            },
            h(
              'span',
              { className: 'xhkb-chevron' },
              h(DshSpriteIcon, {
                symbolId: isCollapsed ? 'dsw-icon-chevron-right-outline-regular' : 'dsw-icon-chevron-down-outline-regular',
                size: 12,
              }),
            ),
            h('span', { className: 'xhkb-scope-title', title: options.subtitle || label }, label),
            options.badge ? h('span', { className: 'xhkb-scope-tag' }, options.badge) : null,
            h('span', { className: 'xhkb-scope-count' }, countText),
            h(
              'span',
              { className: 'xhkb-scope-actions', onClick: (e) => e.stopPropagation() },
              options.canWrite
                ? h(
                  React.Fragment,
                  null,
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'xhkb-mini-btn',
                      title: '新建文档',
                      onClick: () => setModal({ type: 'create-doc', parentPath: scopeKey }),
                    },
                    h(DshSpriteIcon, { symbolId: 'dsw-icon-plus-outline-regular', size: 12 }),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'xhkb-mini-btn',
                      title: '新建文件夹',
                      onClick: () => setModal({ type: 'create-folder', parentPath: scopeKey }),
                    },
                    h(DshSpriteIcon, { symbolId: 'dsw-icon-project-add-outline-regular', size: 12 }),
                  ),
                )
                : null,
              options.canOpenDir
                ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'xhkb-mini-btn',
                    title: '在资源管理器中打开',
                    onClick: () => handleOpenOsDir(scopeKey),
                  },
                  h(DshSpriteIcon, { symbolId: 'dsw-icon-folder-open-outline-regular', size: 12 }),
                )
                : null,
            ),
            options.showSwitch !== false
              ? h(Switch, {
                checked: rootNode.enabled,
                ariaLabel: `切换 ${label} 整体启用状态`,
                title: rootNode.enabled ? `停用整个「${label}」` : `启用整个「${label}」`,
                onChange: (next) => handleToggleEnabled(scopeKey, 'folder', next),
              })
              : null,
          ),

          !isCollapsed
            ? h(
              'div',
              { className: 'xhkb-scope-body' },
              options.extraBar || null,
              isEmptyTree
                ? (options.emptyView || h('div', { className: 'xhkb-tree-empty' }, queryLower ? '无匹配文档' : '暂无文档'))
                : h(TreeBranch, {
                  node: filteredNode,
                  depth: 0,
                  selectedPath,
                  expanded,
                  onToggleExpand: handleToggleExpand,
                  onSelectDoc: handleSelectDoc,
                  onToggleEnabled: handleToggleEnabled,
                  onOpenModal: setModal,
                  forceExpanded: Boolean(queryLower),
                }),
            )
            : null,
        )
      }

      const projectMounted = Boolean(snap.activeProfile?.knowledgeExists)
      const projectReadonly = Boolean(snap.activeProfile?.projectReadonly)

      return h(
        'div',
        { className: 'xhkb-page', 'data-testid': 'xiahua-knowledge-page' },
        // 隐藏的多文件选择器
        h('input', {
          ref: fileInputRef,
          type: 'file',
          multiple: true,
          accept: '.md,.markdown,.txt',
          style: { display: 'none' },
          onChange: handleImportFilesChange,
        }),

        // ─── 左栏：文件夹管理树 + 置顶总入口 ─────────────────────────────────
        h(
          'aside',
          { className: 'xhkb-sidebar' },
          h(
            'div',
            { className: 'xhkb-sidebar-head' },
            h('h1', { className: 'xhkb-sidebar-title' }, '知识库'),
            h(
              'div',
              { className: 'xhkb-sidebar-tools', ref: menuRef },
              h(
                'button',
                {
                  type: 'button',
                  className: 'xhkb-icon-btn',
                  title: '新建或导入文档',
                  'aria-label': '新建或导入',
                  'data-testid': 'kb-add-menu-btn',
                  onClick: () => setMenuOpen((v) => !v),
                },
                h(DshSpriteIcon, { symbolId: 'dsw-icon-plus-outline-regular', size: 15 }),
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'xhkb-icon-btn',
                  title: '刷新知识库',
                  'aria-label': '刷新知识库',
                  onClick: () => {
                    void store.load()
                    if (selectedPath) void fetchDoc(selectedPath)
                  },
                },
                h(DshSpriteIcon, { symbolId: 'dsw-icon-refresh-outline-regular', size: 14 }),
              ),
              menuOpen
                ? h(
                  'div',
                  { className: 'xhkb-dropdown' },
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'xhkb-dropdown-item',
                      onClick: () => {
                        setMenuOpen(false)
                        setModal({ type: 'create-doc', parentPath: 'personal' })
                      },
                    },
                    h(DshSpriteIcon, { symbolId: 'dsw-icon-browse-outline-regular', size: 14 }),
                    h('span', null, '新建 Markdown 文档'),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'xhkb-dropdown-item',
                      onClick: () => {
                        setMenuOpen(false)
                        setModal({ type: 'create-folder', parentPath: 'personal' })
                      },
                    },
                    h(DshSpriteIcon, { symbolId: 'dsw-icon-project-add-outline-regular', size: 14 }),
                    h('span', null, '新建文件夹'),
                  ),
                  h('div', { className: 'xhkb-dropdown-sep' }),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'xhkb-dropdown-item',
                      onClick: () => {
                        setMenuOpen(false)
                        fileInputRef.current?.click()
                      },
                    },
                    h(DshSpriteIcon, { symbolId: 'dsw-icon-upload-outline-regular', size: 14 }),
                    h('span', null, '导入 .md / .txt 文件'),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'xhkb-dropdown-item',
                      onClick: handleImportFolder,
                    },
                    h(DshSpriteIcon, { symbolId: 'dsw-icon-folder-open-outline-regular', size: 14 }),
                    h('span', null, '导入本地文件夹'),
                  ),
                  h('div', { className: 'xhkb-dropdown-sep' }),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'xhkb-dropdown-item',
                      onClick: () => handleOpenOsDir('personal'),
                    },
                    h(DshSpriteIcon, { symbolId: 'dsw-icon-folder-open-regular', size: 14 }),
                    h('span', null, '打开个人知识库目录'),
                  ),
                )
                : null,
            ),
          ),

          // 搜索过滤框
          h(
            'div',
            { className: 'xhkb-search-box' },
            h(
              'span',
              { className: 'xhkb-search-icon' },
              h(DshSpriteIcon, { symbolId: 'dsw-icon-search-outline-regular', size: 13 }),
            ),
            h('input', {
              type: 'text',
              className: 'xhkb-search-input',
              placeholder: '筛选文档或文件夹…',
              value: searchQuery,
              onChange: (e) => setSearchQuery(e.target.value),
            }),
            searchQuery
              ? h(
                'button',
                {
                  type: 'button',
                  className: 'xhkb-search-clear',
                  onClick: () => setSearchQuery(''),
                  'aria-label': '清空搜索',
                },
                h(DshSpriteIcon, { symbolId: 'dsw-icon-close-outline-regular', size: 12 }),
              )
              : null,
          ),

          // 置顶：★ 总入口文档 (INDEX.md)
          h(
            'div',
            { className: 'xhkb-pinned-wrap' },
            h(
              'div',
              {
                className: `xhkb-index-item ${selectedPath === 'INDEX.md' ? 'is-selected' : ''} ${indexDoc?.overBudget ? 'is-over' : ''}`,
                onClick: () => handleSelectDoc('INDEX.md'),
                'data-testid': 'kb-index-entry',
              },
              h(
                'div',
                { className: 'xhkb-index-top' },
                h(
                  'span',
                  { className: 'xhkb-index-title-wrap' },
                  h(DshSpriteIcon, { symbolId: 'dsw-icon-pin-fill-regular', size: 13, className: 'xhkb-pin-icon' }),
                  h('span', { className: 'xhkb-index-title' }, '总入口文档 (INDEX.md)'),
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'xhkb-sync-btn',
                    disabled: syncingIndex,
                    title: '一键根据当前已启用文件夹树刷新总入口目录',
                    'data-testid': 'kb-sync-index-btn',
                    onClick: (e) => {
                      e.stopPropagation()
                      void handleSyncIndex()
                    },
                  },
                  syncingIndex ? '同步中…' : '同步目录',
                ),
              ),
              h(
                'div',
                { className: 'xhkb-index-meta' },
                h(
                  'span',
                  { className: `xhkb-budget-pill ${indexDoc?.overBudget ? 'is-warn' : ''}` },
                  indexDoc
                    ? `~${indexDoc.estimatedTokens} tok · ${indexDoc.lineCount}/${indexDoc.maxLines} 行`
                    : '加载中…',
                ),
                h('span', { className: 'xhkb-index-tier' }, '常驻第 0 层'),
              ),
              indexDoc?.overBudget
                ? h(
                  'div',
                  { className: 'xhkb-over-tip' },
                  h(DshSpriteIcon, { symbolId: 'dsw-icon-warning-triangle-outline-regular', size: 12 }),
                  h('span', null, '超出第 0 层预算，建议拆分正文到子文件夹'),
                )
                : null,
            ),
          ),

          // 三层文件夹树滚动区
          h(
            'div',
            { className: 'xhkb-tree-scroll' },
            renderScopeSection('personal', '个人知识库', snap.scopes?.personal, filteredPersonal, {
              canWrite: true,
              canOpenDir: true,
              subtitle: snap.personalDir,
              emptyView: h(
                'div',
                { className: 'xhkb-tree-empty' },
                queryLower
                  ? '无匹配文档'
                  : h(
                    'button',
                    {
                      type: 'button',
                      className: 'xhkb-link-action',
                      onClick: () => setModal({ type: 'create-doc', parentPath: 'personal' }),
                    },
                    '+ 新建第一篇文档',
                  ),
              ),
            }),

            renderScopeSection(
              'project',
              `项目挂载 · ${snap.activeProfile?.name || '当前分支'}`,
              snap.scopes?.project,
              filteredProject,
              {
                canWrite: projectMounted && !projectReadonly,
                canOpenDir: projectMounted,
                badge: projectMounted && projectReadonly ? '只读' : '',
                subtitle: snap.activeProfile?.knowledgeFolder || '尚未绑定当前分支的策划文档目录',
                showSwitch: projectMounted,
                extraBar: projectMounted
                  ? h(
                    'div',
                    { className: 'xhkb-mount-bar' },
                    h('span', { className: 'xhkb-mount-path', title: snap.activeProfile.knowledgeFolder }, getFolderBaseName(snap.activeProfile.knowledgeFolder)),
                    h(
                      'div',
                      { className: 'xhkb-mount-ops' },
                      h('button', {
                        type: 'button',
                        className: 'xhkb-text-op',
                        disabled: busy,
                        onClick: () => handleMountProject({ projectReadonly: !projectReadonly }),
                      }, projectReadonly ? '允许编辑' : '设为只读'),
                      h('button', {
                        type: 'button',
                        className: 'xhkb-text-op',
                        disabled: busy,
                        onClick: () => handleMountProject({ pick: true }),
                      }, '更换'),
                      h('button', {
                        type: 'button',
                        className: 'xhkb-text-op',
                        disabled: busy,
                        onClick: () => handleMountProject({ folder: '' }),
                      }, '解除'),
                    ),
                  )
                  : null,
                emptyView: !projectMounted
                  ? h(
                    'div',
                    { className: 'xhkb-tree-empty' },
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'xhkb-link-action',
                        disabled: busy,
                        onClick: () => handleMountProject({ pick: true }),
                      },
                      '+ 挂载当前分支策划案目录',
                    ),
                  )
                  : h('div', { className: 'xhkb-tree-empty' }, queryLower ? '无匹配文档' : '该目录下暂无 .md / .txt 文档'),
              },
            ),

            renderScopeSection('builtin', '内置预置库', snap.scopes?.builtin, filteredBuiltin, {
              canWrite: false,
              canOpenDir: true,
              badge: '只读',
              subtitle: snap.builtinDir,
            }),
          ),

          // 底部汇总统计
          h(
            'div',
            { className: 'xhkb-sidebar-foot' },
            h('span', null, `已启用 ${snap.stats?.enabledDocs || 0} / ${snap.stats?.totalDocs || 0} 篇分支文档`),
          ),
        ),

        // ─── 右栏：文档预览 / 编辑 + AI 第 1 层大纲侧栏 ───────────────────────
        h(
          'section',
          { className: 'xhkb-main' },
          // 顶部工具栏
          h(
            'header',
            { className: 'xhkb-toolbar' },
            h(
              'div',
              { className: 'xhkb-toolbar-left' },
              h(
                'div',
                { className: 'xhkb-breadcrumb', title: doc?.vpath || selectedPath },
                breadcrumbs.map((seg, i) =>
                  h(
                    React.Fragment,
                    { key: i },
                    i > 0 ? h('span', { className: 'xhkb-bc-sep' }, '/') : null,
                    h('span', { className: i === breadcrumbs.length - 1 ? 'xhkb-bc-leaf' : 'xhkb-bc-parent' }, seg),
                  ),
                ),
              ),
              doc
                ? h(
                  'div',
                  { className: 'xhkb-badges' },
                  doc.isIndex
                    ? h('span', { className: 'xhkb-tier-badge is-layer0' }, '常驻总入口 · 第 0 层')
                    : doc.enabled
                      ? h('span', { className: 'xhkb-tier-badge is-branch' }, '按需披露 · 第 1/2 层')
                      : h('span', { className: 'xhkb-tier-badge is-disabled' }, '已停用 · AI 不可见'),
                  doc.readonly ? h('span', { className: 'xhkb-tier-badge is-ro' }, '只读') : null,
                )
                : null,
            ),

            h(
              'div',
              { className: 'xhkb-toolbar-right' },
              h(
                'div',
                { className: 'xhkb-seg', role: 'tablist', 'aria-label': '视图模式' },
                h(
                  'button',
                  {
                    type: 'button',
                    role: 'tab',
                    'aria-selected': mode === 'preview',
                    className: `xhkb-seg-btn ${mode === 'preview' ? 'is-active' : ''}`,
                    onClick: () => setMode('preview'),
                  },
                  '预览',
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    role: 'tab',
                    'aria-selected': mode === 'edit',
                    className: `xhkb-seg-btn ${mode === 'edit' ? 'is-active' : ''}`,
                    onClick: () => setMode('edit'),
                  },
                  doc?.readonly ? '源码' : '编辑',
                ),
              ),
              doc && !doc.readonly
                ? h(
                  'button',
                  {
                    type: 'button',
                    className: `xhkb-btn xhkb-btn-sm ${isDirty ? 'xhkb-btn-primary' : ''}`,
                    disabled: !isDirty || saving,
                    title: '保存文档 (Ctrl+S)',
                    'data-testid': 'kb-save-btn',
                    onClick: handleSave,
                  },
                  saving ? '保存中…' : (isDirty ? '保存*' : '已保存'),
                )
                : null,
              h(
                'button',
                {
                  type: 'button',
                  className: `xhkb-icon-btn ${showOutline ? 'is-active' : ''}`,
                  title: showOutline ? '收起章节大纲' : '展开章节大纲',
                  'aria-label': '切换章节大纲',
                  onClick: () => setShowOutline((v) => !v),
                },
                h(DshSpriteIcon, { symbolId: 'dsw-icon-panel-left-outline-regular', size: 15 }),
              ),
            ),
          ),

          // Toast 提示条
          toast.text
            ? h(
              'div',
              { className: `xhkb-toast is-${toast.kind || 'ok'}` },
              h('span', null, toast.text),
              h(
                'button',
                {
                  type: 'button',
                  className: 'xhkb-toast-close',
                  onClick: () => setToast({ kind: '', text: '' }),
                },
                h(DshSpriteIcon, { symbolId: 'dsw-icon-close-outline-regular', size: 12 }),
              ),
            )
            : null,

          // 主内容 + 右侧大纲分栏
          h(
            'div',
            { className: 'xhkb-body-split' },
            h(
              'div',
              { className: 'xhkb-canvas-col' },
              doc?.isIndex && (draftMetrics.lines > 120 || draftMetrics.bytes > 3500)
                ? h(
                  'div',
                  { className: 'xhkb-budget-banner' },
                  h(DshSpriteIcon, { symbolId: 'dsw-icon-warning-triangle-outline-regular', size: 14 }),
                  h(
                    'span',
                    null,
                    `当前总入口共 ${draftMetrics.lines} 行 / ${formatBytes(draftMetrics.bytes)}，超过第 0 层预算（120 行 / 3.5 KB）。超出部分会被安全截断，建议将详细正文拆至子文件夹并用「同步目录」生成精简索引。`,
                  ),
                )
                : null,

              docLoading && !doc
                ? h('div', { className: 'xhkb-loading' }, '正在加载文档…')
                : mode === 'preview'
                  ? h(
                    'div',
                    { className: 'xhkb-preview-scroll', ref: previewScrollRef },
                    h(
                      'div',
                      { className: 'xhkb-preview-inner' },
                      h(MarkdownPreview, {
                        content: doc?.content || '',
                        linkedDocs: doc?.linkedDocs || [],
                        onOpenLinkedDoc: handleSelectDoc,
                      }),
                    ),
                  )
                  : h(
                    'div',
                    { className: 'xhkb-editor-wrap' },
                    h('textarea', {
                      ref: editorRef,
                      className: 'xhkb-editor',
                      value: draft,
                      readOnly: Boolean(doc?.readonly),
                      spellCheck: false,
                      placeholder: '使用 Markdown 编写策划规范、数值公式或系统设计…',
                      onChange: (e) => {
                        if (!doc?.readonly) setDraft(e.target.value)
                      },
                      onKeyDown: (e) => {
                        if (e.key === 'Tab' && !doc?.readonly) {
                          e.preventDefault()
                          const el = e.currentTarget
                          const start = el.selectionStart
                          const end = el.selectionEnd
                          const next = `${draft.slice(0, start)}  ${draft.slice(end)}`
                          setDraft(next)
                          setTimeout(() => {
                            el.setSelectionRange(start + 2, start + 2)
                          }, 0)
                        }
                      },
                    }),
                    h(
                      'div',
                      { className: 'xhkb-editor-status' },
                      h('span', null, `${draftMetrics.lines} 行 · ${formatBytes(draftMetrics.bytes)} · ~${draftMetrics.tokens} tokens`),
                      doc?.isIndex
                        ? h('span', { className: draftMetrics.lines > 120 || draftMetrics.bytes > 3500 ? 'is-warn' : '' }, '第 0 层预算上限：120 行 / 3.5 KB')
                        : h('span', null, doc?.readonly ? '只读预览模式' : 'Ctrl+S 保存'),
                    ),
                  ),
            ),

            // 右侧大纲侧栏（AI 第 1 层看到的 H1~H3 骨架）
            showOutline
              ? h(
                'aside',
                { className: 'xhkb-outline-rail' },
                h(
                  'div',
                  { className: 'xhkb-outline-head' },
                  h('span', { className: 'xhkb-outline-title' }, '章节大纲'),
                  h('span', { className: 'xhkb-outline-sub' }, 'AI 第 1 层骨架'),
                ),
                h(
                  'div',
                  { className: 'xhkb-outline-list' },
                  (doc?.headings?.length || 0) === 0
                    ? h('div', { className: 'xhkb-outline-empty' }, '暂无 H1–H3 标题')
                    : doc.headings.map((hd, idx) =>
                      h(
                        'button',
                        {
                          key: `${hd.anchor}-${idx}`,
                          type: 'button',
                          className: `xhkb-outline-item is-lv${hd.level}`,
                          title: `L${hd.startLine}-L${hd.endLine} · ${hd.charCount} 字`,
                          onClick: () => handleJumpHeading(hd),
                        },
                        h('span', { className: 'xhkb-outline-text' }, hd.title),
                        h('span', { className: 'xhkb-outline-chars' }, `${hd.charCount}`),
                      ),
                    ),
                ),

                (doc?.linkedDocs?.length || 0) > 0
                  ? h(
                    'div',
                    { className: 'xhkb-links-block' },
                    h('div', { className: 'xhkb-links-title' }, '关联分支文档'),
                    doc.linkedDocs.map((lk, idx) =>
                      h(
                        'button',
                        {
                          key: `${lk.targetPath}-${idx}`,
                          type: 'button',
                          className: `xhkb-linked-item ${lk.exists ? '' : 'is-missing'}`,
                          disabled: !lk.exists,
                          title: lk.targetPath,
                          onClick: () => handleSelectDoc(lk.targetPath),
                        },
                        h(DshSpriteIcon, { symbolId: 'dsw-icon-link-outline-regular', size: 12 }),
                        h('span', { className: 'xhkb-linked-text' }, lk.label || lk.targetPath),
                      ),
                    ),
                  )
                  : null,
              )
              : null,
          ),
        ),

        // 弹窗
        h(KnowledgeActionModal, {
          modal,
          busy,
          onClose: () => setModal(null),
          onConfirm: handleModalConfirm,
        }),
      )
    }

    // ─── Plugin Entry ────────────────────────────────────────────────────────

    function apply(ctx) {
      const store = createKnowledgeStore()
      const controllerRef = { current: null }

      const PageWrapper = () => h(KnowledgeWorkbenchPage, { store, controllerRef })

      ctx.effect(() => ctx.slots.inject('main', () => ctx.slots.register({
        name: 'main',
        when: () => ctx.layout.activePanel.getSnapshot() === PANEL_ID,
        key: PANEL_ID,
      }, PageWrapper)), 'xiahua-knowledge: main panel')

      ctx.effect(() => ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist',
        id: PANEL_ID,
        order: 6,
        label: () => '知识库',
      }, KnowledgePanelIcon)), 'xiahua-knowledge: sidebar entry')

      ctx.effect(() => {
        const bridge = {
          editStatus: () => controllerRef.current?.editStatus?.(),
          openPanel() {
            ctx.layout.selectPanel(PANEL_ID)
            return { ok: true, panelId: PANEL_ID }
          },
          selectDoc(vpath, opts) {
            return controllerRef.current?.selectDoc?.(vpath, opts)
          },
          setMode(mode) {
            return controllerRef.current?.setMode?.(mode)
          },
          syncIndex() {
            return controllerRef.current?.syncIndex?.()
          },
          getSnapshot() {
            return store.getSnapshot()
          },
          reload() {
            return store.load()
          },
        }
        window.__XIAHUA_KNOWLEDGE_BRIDGE__ = bridge
        return () => {
          if (window.__XIAHUA_KNOWLEDGE_BRIDGE__ === bridge) {
            delete window.__XIAHUA_KNOWLEDGE_BRIDGE__
          }
        }
      }, 'xiahua-knowledge: bridge')
    }

    exports.inject = inject
    exports.apply = apply
    return module.exports
  },
  meta: () => ({
    stylesheets: {
      'xiahua-knowledge.css': {
        text: () => `
/* 1:1 对齐 DeepSeek Harness 原生视觉节奏（浅/深色自适应） */
.xhkb-page {
  display: flex;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  font-size: 13.5px;
  line-height: 1.55;
}

/* ─── 左栏：文件夹管理树 ─── */
.xhkb-sidebar {
  width: 288px;
  flex: none;
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: var(--dsw-alias-bg-base);
  border-right: 0.5px solid var(--dsw-alias-border-l1);
}
.xhkb-sidebar-head {
  height: 48px;
  padding: 0 12px 0 16px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex: none;
}
.xhkb-sidebar-title {
  margin: 0;
  font-size: 15px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary);
}
.xhkb-sidebar-tools {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

.xhkb-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: 0;
  border-radius: var(--dsw-radius-sm, 6px);
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  cursor: pointer;
  transition: background 0.14s ease, color 0.14s ease;
}
.xhkb-icon-btn:hover {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}
.xhkb-icon-btn.is-active {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}

/* 下拉菜单 */
.xhkb-dropdown {
  position: absolute;
  top: calc(100% + 4px);
  right: 0;
  z-index: 40;
  min-width: 184px;
  padding: 4px;
  border-radius: var(--dsw-radius-md, 10px);
  border: 0.5px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-base);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.12);
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.xhkb-dropdown-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 7px 10px;
  border: 0;
  border-radius: var(--dsw-radius-sm, 6px);
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}
.xhkb-dropdown-item:hover {
  background: var(--dsw-alias-interactive-bg-hover);
}
.xhkb-dropdown-sep {
  height: 0.5px;
  margin: 4px 6px;
  background: var(--dsw-alias-border-l1);
}

/* 搜索过滤框 */
.xhkb-search-box {
  position: relative;
  margin: 0 12px 10px;
  display: flex;
  align-items: center;
}
.xhkb-search-icon {
  position: absolute;
  left: 9px;
  display: inline-flex;
  color: var(--dsw-alias-label-tertiary);
  pointer-events: none;
}
.xhkb-search-input {
  width: 100%;
  height: 30px;
  padding: 0 26px 0 28px;
  border-radius: var(--dsw-radius-md, 8px);
  border: 0.5px solid var(--dsw-alias-border-l2);
  background: var(--dsw-specific-input-major, transparent);
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
  font-size: 12.5px;
  outline: none;
  box-sizing: border-box;
}
.xhkb-search-input:focus {
  border-color: var(--dsw-alias-border-l3);
}
.xhkb-search-clear {
  position: absolute;
  right: 5px;
  width: 20px;
  height: 20px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}
.xhkb-search-clear:hover {
  color: var(--dsw-alias-label-primary);
}

/* 置顶总入口 (INDEX.md) */
.xhkb-pinned-wrap {
  padding: 0 10px 10px;
  border-bottom: 0.5px solid var(--dsw-alias-border-l1);
}
.xhkb-index-item {
  padding: 9px 10px;
  border-radius: var(--dsw-radius-md, 10px);
  border: 0.5px solid var(--dsw-alias-border-l1);
  background: var(--dsw-specific-sidebar-fill, transparent);
  cursor: pointer;
  transition: background 0.14s ease, border-color 0.14s ease;
}
.xhkb-index-item:hover {
  background: var(--dsw-alias-interactive-bg-hover);
}
.xhkb-index-item.is-selected {
  border-color: var(--dsw-alias-border-l3);
  background: var(--dsw-alias-interactive-bg-hover);
}
.xhkb-index-item.is-over {
  border-color: var(--dsw-alias-state-warning-primary, #b45309);
}
.xhkb-index-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.xhkb-index-title-wrap {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.xhkb-pin-icon {
  flex: none;
  color: var(--dsw-alias-label-secondary);
}
.xhkb-index-title {
  font-size: 13px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.xhkb-sync-btn {
  flex: none;
  height: 22px;
  padding: 0 7px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-xs, 5px);
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-secondary);
  font-family: inherit;
  font-size: 11px;
  cursor: pointer;
  white-space: nowrap;
}
.xhkb-sync-btn:hover:not(:disabled) {
  color: var(--dsw-alias-label-primary);
  border-color: var(--dsw-alias-border-l3);
}
.xhkb-sync-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.xhkb-index-meta {
  margin-top: 5px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 11.5px;
  color: var(--dsw-alias-label-tertiary);
}
.xhkb-budget-pill.is-warn {
  color: var(--dsw-alias-state-warning-primary, #b45309);
  font-weight: 500;
}
.xhkb-index-tier {
  color: var(--dsw-alias-label-caption);
}
.xhkb-over-tip {
  margin-top: 6px;
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 11.5px;
  color: var(--dsw-alias-state-warning-primary, #b45309);
}

/* 三层文件夹树 */
.xhkb-tree-scroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 8px 6px 12px;
}
.xhkb-scope-section + .xhkb-scope-section {
  margin-top: 10px;
  padding-top: 10px;
  border-top: 0.5px solid var(--dsw-alias-border-l1);
}
.xhkb-scope-head {
  display: flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  padding: 0 6px;
  border-radius: var(--dsw-radius-sm, 6px);
  cursor: pointer;
  user-select: none;
}
.xhkb-scope-head:hover {
  background: var(--dsw-alias-interactive-bg-hover);
}
.xhkb-scope-head.is-dimmed .xhkb-scope-title {
  color: var(--dsw-alias-label-caption);
}
.xhkb-scope-title {
  flex: 1;
  min-width: 0;
  font-size: 12px;
  font-weight: 500;
  color: var(--dsw-alias-label-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.xhkb-scope-tag {
  flex: none;
  font-size: 10.5px;
  color: var(--dsw-alias-label-caption);
  padding: 0 5px;
  border-radius: 4px;
  background: var(--dsw-alias-bg-module-platform);
}
.xhkb-scope-count {
  flex: none;
  font-size: 11px;
  color: var(--dsw-alias-label-caption);
  font-variant-numeric: tabular-nums;
}
.xhkb-scope-actions {
  display: none;
  align-items: center;
  gap: 1px;
  flex: none;
}
.xhkb-scope-head:hover .xhkb-scope-actions {
  display: inline-flex;
}
.xhkb-scope-head:hover .xhkb-scope-count {
  display: none;
}
.xhkb-scope-body {
  margin-top: 2px;
}

.xhkb-mount-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  margin: 2px 6px 4px 20px;
  padding: 4px 8px;
  border-radius: var(--dsw-radius-sm, 6px);
  background: var(--dsw-specific-sidebar-fill);
  font-size: 11.5px;
}
.xhkb-mount-path {
  color: var(--dsw-alias-label-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.xhkb-mount-ops {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: none;
}
.xhkb-text-op {
  border: 0;
  padding: 0;
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  font-family: inherit;
  font-size: 11px;
  cursor: pointer;
}
.xhkb-text-op:hover {
  color: var(--dsw-alias-label-primary);
}

/* 树节点行 */
.xhkb-tree-row {
  position: relative;
  display: flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding-right: 6px;
  border-radius: var(--dsw-radius-sm, 6px);
  cursor: pointer;
  user-select: none;
  transition: background 0.12s ease;
}
.xhkb-tree-row:hover {
  background: var(--dsw-alias-interactive-bg-hover);
}
.xhkb-tree-row.is-selected {
  background: var(--dsw-alias-interactive-bg-hover);
}
.xhkb-tree-row.is-dimmed .xhkb-row-name,
.xhkb-tree-row.is-dimmed .xhkb-row-icon {
  opacity: 0.48;
}
.xhkb-chevron {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 14px;
  height: 14px;
  flex: none;
  color: var(--dsw-alias-label-tertiary);
}
.xhkb-row-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  color: var(--dsw-alias-label-tertiary);
}
.xhkb-tree-row.is-selected .xhkb-row-icon {
  color: var(--dsw-alias-label-primary);
}
.xhkb-row-name {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  color: var(--dsw-alias-label-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.xhkb-tree-row.is-selected .xhkb-row-name {
  font-weight: 500;
}
.xhkb-row-count {
  flex: none;
  font-size: 11px;
  color: var(--dsw-alias-label-caption);
  font-variant-numeric: tabular-nums;
}
.xhkb-row-actions {
  display: none;
  align-items: center;
  gap: 1px;
  flex: none;
}
.xhkb-tree-row:hover .xhkb-row-actions {
  display: inline-flex;
}
.xhkb-tree-row:hover .xhkb-row-count {
  display: none;
}
.xhkb-mini-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  cursor: pointer;
}
.xhkb-mini-btn:hover {
  background: var(--dsw-alias-bg-module-platform);
  color: var(--dsw-alias-label-primary);
}
.xhkb-mini-btn.is-danger:hover {
  color: var(--dsw-alias-state-error-primary);
}

.xhkb-tree-empty {
  padding: 6px 10px 6px 26px;
  font-size: 12px;
  color: var(--dsw-alias-label-caption);
}
.xhkb-link-action {
  border: 0;
  padding: 2px 0;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
}
.xhkb-link-action:hover {
  color: var(--dsw-alias-label-primary);
  text-decoration: underline;
}

/* 极简微缩 DSH 单色胶囊开关（克制视觉权重，悬停加浓） */
.xhkb-switch {
  position: relative;
  flex: none;
  width: 24px;
  height: 14px;
  border: 0;
  border-radius: 9999px;
  background: var(--dsw-alias-border-l2);
  cursor: pointer;
  padding: 2px;
  transition: background 0.15s ease, opacity 0.15s ease;
}
.xhkb-switch.is-on {
  background: var(--dsw-alias-label-tertiary);
}
.xhkb-tree-row:hover .xhkb-switch.is-on,
.xhkb-scope-head:hover .xhkb-switch.is-on {
  background: var(--dsw-alias-button-primary-fill);
}
.xhkb-switch:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}
.xhkb-switch-thumb {
  display: block;
  width: 10px;
  height: 10px;
  border-radius: 9999px;
  background: var(--dsw-alias-label-primary-foreground, #ffffff);
  transform: translateX(0);
  transition: transform 0.15s ease;
}
.xhkb-switch.is-on .xhkb-switch-thumb {
  transform: translateX(10px);
}

.xhkb-sidebar-foot {
  flex: none;
  height: 34px;
  padding: 0 14px;
  display: flex;
  align-items: center;
  border-top: 0.5px solid var(--dsw-alias-border-l1);
  font-size: 11.5px;
  color: var(--dsw-alias-label-caption);
}

/* ─── 右栏：文档预览 / 编辑 + 章节大纲 ─── */
.xhkb-main {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--dsw-alias-bg-base);
}
.xhkb-toolbar {
  height: 48px;
  padding: 0 18px;
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  border-bottom: 0.5px solid var(--dsw-alias-border-l1);
}
.xhkb-toolbar-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  flex: 1;
}
.xhkb-breadcrumb {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  font-size: 13px;
}
.xhkb-bc-parent {
  color: var(--dsw-alias-label-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
}
.xhkb-bc-sep {
  color: var(--dsw-alias-label-caption);
}
.xhkb-bc-leaf {
  font-weight: 500;
  color: var(--dsw-alias-label-primary);
  overflow: hidden;
  text-overflow: ellipsis;
}
.xhkb-badges {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: none;
}
.xhkb-tier-badge {
  font-size: 11.5px;
  line-height: 20px;
  padding: 0 7px;
  border-radius: 9999px;
  white-space: nowrap;
}
.xhkb-tier-badge.is-layer0 {
  background: var(--dsw-alias-button-primary-fill);
  color: var(--dsw-alias-label-primary-foreground);
}
.xhkb-tier-badge.is-branch {
  background: var(--dsw-alias-bg-module-platform);
  color: var(--dsw-alias-label-secondary);
}
.xhkb-tier-badge.is-disabled {
  background: var(--dsw-alias-state-warning-tertiary, rgba(245, 158, 11, 0.12));
  color: var(--dsw-alias-state-warning-primary, #b45309);
}
.xhkb-tier-badge.is-ro {
  border: 0.5px solid var(--dsw-alias-border-l2);
  color: var(--dsw-alias-label-tertiary);
}

.xhkb-toolbar-right {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex: none;
}

/* 分段切换（预览 | 编辑） */
.xhkb-seg {
  display: inline-flex;
  padding: 2px;
  border-radius: var(--dsw-radius-sm, 7px);
  background: var(--dsw-specific-sidebar-fill);
  border: 0.5px solid var(--dsw-alias-border-l1);
}
.xhkb-seg-btn {
  height: 24px;
  padding: 0 10px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: background 0.14s ease, color 0.14s ease;
}
.xhkb-seg-btn.is-active {
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.06);
}

.xhkb-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 30px;
  padding: 0 12px;
  border-radius: var(--dsw-radius-sm, 7px);
  border: 0.5px solid var(--dsw-alias-border-l2);
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
}
.xhkb-btn:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover);
}
.xhkb-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.xhkb-btn-sm {
  height: 28px;
  padding: 0 10px;
}
.xhkb-btn-primary {
  background: var(--dsw-alias-button-primary-fill);
  color: var(--dsw-alias-label-primary-foreground);
  border-color: transparent;
}
.xhkb-btn-primary:hover:not(:disabled) {
  background: var(--dsw-alias-button-primary-hover);
}
.xhkb-btn-danger-solid {
  background: var(--dsw-alias-state-error-primary);
  color: #ffffff;
  border-color: transparent;
}

.xhkb-toast {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 7px 18px;
  font-size: 12.5px;
  border-bottom: 0.5px solid var(--dsw-alias-border-l1);
}
.xhkb-toast.is-ok {
  background: var(--dsw-specific-sidebar-fill);
  color: var(--dsw-alias-label-primary);
}
.xhkb-toast.is-err {
  background: var(--dsw-alias-state-error-tertiary);
  color: var(--dsw-alias-state-error-primary);
}
.xhkb-toast-close {
  border: 0;
  background: transparent;
  color: inherit;
  display: inline-flex;
  cursor: pointer;
}

.xhkb-body-split {
  flex: 1;
  min-height: 0;
  display: flex;
}
.xhkb-canvas-col {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.xhkb-budget-banner {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 20px;
  font-size: 12px;
  color: var(--dsw-alias-state-warning-primary, #b45309);
  background: var(--dsw-alias-state-warning-tertiary, rgba(245, 158, 11, 0.1));
  border-bottom: 0.5px solid var(--dsw-alias-border-l1);
}
.xhkb-loading,
.xhkb-preview-empty {
  padding: 48px 24px;
  text-align: center;
  font-size: 13px;
  color: var(--dsw-alias-label-tertiary);
}

/* 预览模式排版 */
.xhkb-preview-scroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 28px clamp(24px, 4vw, 48px) 64px;
}
.xhkb-preview-inner {
  max-width: 780px;
  margin: 0 auto;
}
.xhkb-md {
  color: var(--dsw-alias-label-primary);
  font-size: 14px;
  line-height: 1.72;
}
.xhkb-md-h {
  margin: 1.4em 0 0.55em;
  font-weight: 500;
  color: var(--dsw-alias-label-primary);
  scroll-margin-top: 16px;
}
.xhkb-md-h1 {
  margin-top: 0;
  font-size: 21px;
  line-height: 1.35;
  padding-bottom: 10px;
  border-bottom: 0.5px solid var(--dsw-alias-border-l1);
}
.xhkb-md-h2 {
  font-size: 16.5px;
  line-height: 1.4;
}
.xhkb-md-h3 {
  font-size: 14.5px;
  line-height: 1.45;
}
.xhkb-p {
  margin: 0.65em 0;
  white-space: pre-wrap;
}
.xhkb-quote {
  margin: 12px 0;
  padding: 2px 14px;
  border-left: 2px solid var(--dsw-alias-border-l3);
  color: var(--dsw-alias-label-secondary);
}
.xhkb-quote p {
  margin: 4px 0;
}
.xhkb-list {
  margin: 8px 0;
  padding-left: 22px;
}
.xhkb-list li {
  margin: 4px 0;
}
.xhkb-inline-code {
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--dsw-specific-sidebar-fill);
  font-family: var(--ds-font-family-code);
  font-size: 12.5px;
}
.xhkb-code-wrap {
  margin: 12px 0;
  border-radius: var(--dsw-radius-md, 8px);
  border: 0.5px solid var(--dsw-alias-border-l1);
  background: var(--dsw-specific-sidebar-fill);
  overflow: hidden;
}
.xhkb-code-lang {
  padding: 4px 12px;
  font-size: 11px;
  color: var(--dsw-alias-label-caption);
  border-bottom: 0.5px solid var(--dsw-alias-border-l1);
}
.xhkb-pre {
  margin: 0;
  padding: 12px 14px;
  overflow: auto;
  font-family: var(--ds-font-family-code);
  font-size: 12.5px;
  line-height: 1.55;
}
.xhkb-table-wrap {
  margin: 14px 0;
  overflow: auto;
}
.xhkb-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}
.xhkb-table th,
.xhkb-table td {
  padding: 7px 10px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  text-align: left;
}
.xhkb-table th {
  font-weight: 500;
  background: var(--dsw-specific-sidebar-fill);
}
.xhkb-hr {
  border: 0;
  border-top: 0.5px solid var(--dsw-alias-border-l1);
  margin: 18px 0;
}
.xhkb-md-link {
  border: 0;
  padding: 0;
  background: transparent;
  color: var(--dsw-alias-state-business-primary, #2563eb);
  font-family: inherit;
  font-size: inherit;
  cursor: pointer;
  text-decoration: underline;
  text-underline-offset: 2px;
}
.xhkb-md-link.is-missing {
  color: var(--dsw-alias-label-tertiary);
  cursor: default;
  text-decoration: line-through;
}
.xhkb-md-ext-link {
  color: var(--dsw-alias-state-business-primary, #2563eb);
}

/* 编辑模式 */
.xhkb-editor-wrap {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.xhkb-editor {
  flex: 1;
  width: 100%;
  min-height: 0;
  padding: 20px 24px;
  border: 0;
  outline: none;
  resize: none;
  box-sizing: border-box;
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  font-family: var(--ds-font-family-code);
  font-size: 13px;
  line-height: 1.65;
}
.xhkb-editor-status {
  flex: none;
  height: 32px;
  padding: 0 20px;
  border-top: 0.5px solid var(--dsw-alias-border-l1);
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11.5px;
  color: var(--dsw-alias-label-caption);
}
.xhkb-editor-status .is-warn {
  color: var(--dsw-alias-state-warning-primary, #b45309);
  font-weight: 500;
}

/* 右侧大纲侧栏（AI 第 1 层骨架） */
.xhkb-outline-rail {
  width: 216px;
  flex: none;
  display: flex;
  flex-direction: column;
  min-height: 0;
  border-left: 0.5px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-base);
}
.xhkb-outline-head {
  padding: 14px 14px 10px;
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 6px;
}
.xhkb-outline-title {
  font-size: 12px;
  font-weight: 500;
  color: var(--dsw-alias-label-secondary);
}
.xhkb-outline-sub {
  font-size: 10.5px;
  color: var(--dsw-alias-label-caption);
}
.xhkb-outline-list {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 0 8px 16px;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.xhkb-outline-empty {
  padding: 8px 6px;
  font-size: 12px;
  color: var(--dsw-alias-label-caption);
}
.xhkb-outline-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  width: 100%;
  padding: 5px 8px;
  border: 0;
  border-radius: var(--dsw-radius-sm, 6px);
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font-family: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}
.xhkb-outline-item:hover {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}
.xhkb-outline-item.is-lv1 {
  font-weight: 500;
  color: var(--dsw-alias-label-primary);
}
.xhkb-outline-item.is-lv2 {
  padding-left: 16px;
}
.xhkb-outline-item.is-lv3 {
  padding-left: 26px;
  font-size: 11.5px;
  color: var(--dsw-alias-label-tertiary);
}
.xhkb-outline-text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.xhkb-outline-chars {
  flex: none;
  font-size: 10.5px;
  color: var(--dsw-alias-label-caption);
  font-variant-numeric: tabular-nums;
}

.xhkb-links-block {
  flex: none;
  padding: 10px 10px 14px;
  border-top: 0.5px solid var(--dsw-alias-border-l1);
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.xhkb-links-title {
  padding: 0 4px 4px;
  font-size: 11.5px;
  font-weight: 500;
  color: var(--dsw-alias-label-tertiary);
}
.xhkb-linked-item {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 4px 6px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font-family: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}
.xhkb-linked-item:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}
.xhkb-linked-item.is-missing {
  opacity: 0.45;
  cursor: default;
}
.xhkb-linked-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 模态弹窗 */
.xhkb-overlay {
  position: fixed;
  inset: 0;
  z-index: 70;
  background: rgba(0, 0, 0, 0.28);
  display: flex;
  align-items: center;
  justify-content: center;
}
.xhkb-modal {
  width: min(440px, 92vw);
  background: var(--dsw-alias-bg-base);
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-xl, 14px);
  box-shadow: 0 16px 48px rgba(0, 0, 0, 0.16);
  overflow: hidden;
}
.xhkb-modal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 18px 12px;
  border-bottom: 0.5px solid var(--dsw-alias-border-l1);
}
.xhkb-modal-title {
  margin: 0;
  font-size: 15px;
  font-weight: 500;
}
.xhkb-modal-body {
  padding: 16px 18px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.xhkb-modal-meta {
  font-size: 12px;
  color: var(--dsw-alias-label-tertiary);
}
.xhkb-modal-desc {
  margin: 0;
  font-size: 13px;
  color: var(--dsw-alias-label-secondary);
}
.xhkb-modal-hint {
  font-size: 12px;
  color: var(--dsw-alias-label-tertiary);
}
.xhkb-input {
  height: 34px;
  padding: 0 10px;
  border-radius: var(--dsw-radius-md, 8px);
  border: 0.5px solid var(--dsw-alias-border-l2);
  background: var(--dsw-specific-input-major, transparent);
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
  font-size: 13px;
  outline: none;
}
.xhkb-input:focus {
  border-color: var(--dsw-alias-border-l3);
}
.xhkb-modal-foot {
  padding: 12px 18px;
  border-top: 0.5px solid var(--dsw-alias-border-l1);
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
`,
      },
    },
  }),
})
