/* global window, document, fetch, FileReader */
/**
 * 虾滑 V2 原生技能管理插件 — DeepSeek Harness 客户端模块（./client）。
 *
 * 1:1 对齐 DeepSeek Harness 原生「自动化任务 / 插件」设计规范：
 * - 左侧边栏入口直接复用 DSH 原生图标雪碧图 `#dsw-icon-skill-outline-regular`（1px regular 描边，与「插件 / 自动化任务 / 更多」视觉比重完全一致）；
 * - 主面板采用 960px 居中单列布局、20px 标题 + 分裂式主按钮（`+ 新建 | ▾`）、无边框状态筛选页签、通栏搜索框与极简无框列表行；
 * - 低频操作（「导入 .zip」「打开目录」「刷新」）收纳至分裂菜单，「仅 / 手动」触发开关与源码编辑收纳至详情抽屉。
 */
window.__ModuleLoader__.load({
  id: 'xiahua-skill-manager',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useCallback, useMemo, useRef } = React

    const PANEL_ID = 'xiahua-skills'
    const API_BASE = '/xiahua/skills'
    const SKILL_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

    const inject = ['slots', 'layout']

    // ─── DSH Native Sprite Icons (1px regular non-scaling stroke) ────────────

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

    /** 左侧边栏入口图标：直接复用 DSH 原生 skill-outline-regular，与「插件 / 自动化任务 / 更多」线宽与视觉比重完全一致 */
    function SkillPanelIcon({ size = 16 }) {
      return h(DshSpriteIcon, { symbolId: 'dsw-icon-skill-outline-regular', size })
    }

    function SearchIcon() {
      return h(DshSpriteIcon, { symbolId: 'dsw-icon-search-outline-regular', size: 14 })
    }

    function PlusIcon() {
      return h(DshSpriteIcon, { symbolId: 'dsw-icon-plus-outline-regular', size: 14 })
    }

    function ChevronDownIcon() {
      return h(DshSpriteIcon, { symbolId: 'dsw-icon-chevron-down-outline-regular', size: 14 })
    }

    function UploadIcon() {
      return h(DshSpriteIcon, { symbolId: 'dsw-icon-upload-outline-regular', size: 14 })
    }

    function FolderIcon() {
      return h(DshSpriteIcon, { symbolId: 'dsw-icon-folder-open-outline-regular', size: 14 })
    }

    function RefreshIcon() {
      return h(DshSpriteIcon, { symbolId: 'dsw-icon-refresh-outline-regular', size: 14 })
    }

    function CloseIcon({ size = 14 }) {
      return h(DshSpriteIcon, { symbolId: 'dsw-icon-close-outline-regular', size })
    }

    function Switch({ checked, onChange, disabled, ariaLabel }) {
      return h(
        'button',
        {
          type: 'button',
          role: 'switch',
          'aria-checked': Boolean(checked),
          'aria-label': ariaLabel,
          className: `xhk-switch ${checked ? 'is-on' : ''}`,
          disabled: Boolean(disabled),
          onClick: () => { if (!disabled) onChange(!checked) },
        },
        h('span', { className: 'xhk-switch-thumb' }),
      )
    }

    // ─── API Helper ──────────────────────────────────────────────────────────

    async function apiRequest(subPath, options = {}) {
      const url = subPath ? `${API_BASE}/${subPath}` : API_BASE
      const res = await fetch(url, {
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json', ...(options.headers || {}) },
        ...options,
      })
      const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }))
      if (!res.ok || data.ok === false) {
        const err = new Error(data.error || `请求失败 (${res.status})`)
        err.code = data.code
        err.skillName = data.skillName
        err.status = res.status
        throw err
      }
      return data
    }

    function readFileAsBase64(file) {
      return new Promise((resolvePromise, rejectPromise) => {
        const reader = new FileReader()
        reader.onload = () => {
          const result = String(reader.result || '')
          const comma = result.indexOf(',')
          resolvePromise(comma >= 0 ? result.slice(comma + 1) : result)
        }
        reader.onerror = () => rejectPromise(new Error('读取本地 ZIP 文件失败'))
        reader.readAsDataURL(file)
      })
    }

    // ─── Shared Store ────────────────────────────────────────────────────────

    function createSkillsStore() {
      let state = {
        loaded: false,
        loading: false,
        error: '',
        builtinSkillsDir: '',
        userSkillsDir: '',
        stateFilePath: '',
        summary: { total: 0, enabled: 0, disabled: 0, warning: 0, invalid: 0, builtin: 0, user: 0 },
        skills: [],
        nativeSkills: [],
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
        setState({
          loaded: true,
          loading: false,
          error: '',
          builtinSkillsDir: data.builtinSkillsDir || state.builtinSkillsDir,
          userSkillsDir: data.userSkillsDir || state.userSkillsDir,
          stateFilePath: data.stateFilePath || state.stateFilePath,
          summary: data.summary || state.summary,
          skills: Array.isArray(data.skills) ? data.skills : [],
          nativeSkills: Array.isArray(data.nativeSkills) ? data.nativeSkills : [],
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
          body: JSON.stringify(payload || {}),
        })
        if (Array.isArray(data.skills)) applySnapshot(data)
        return data
      }

      return {
        getSnapshot: () => state,
        subscribe: (fn) => {
          listeners.add(fn)
          return () => listeners.delete(fn)
        },
        load,
        mutate,
      }
    }

    function useSkillsStore(store) {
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

    // ─── Detail / Editor Drawer ──────────────────────────────────────────────

    function SkillDetailDrawer({ skillId, store, onClose, onFeedback, onToggleEnabled, onToggleManualOnly }) {
      const [loading, setLoading] = useState(true)
      const [error, setError] = useState('')
      const [skill, setSkill] = useState(null)
      const [content, setContent] = useState('')
      const [originalContent, setOriginalContent] = useState('')
      const [saving, setSaving] = useState(false)
      const [toggling, setToggling] = useState(false)
      const [confirmDelete, setConfirmDelete] = useState(false)
      const [deleting, setDeleting] = useState(false)

      const fetchDetail = useCallback(async () => {
        if (!skillId) return
        setLoading(true)
        setError('')
        try {
          const data = await apiRequest(`detail?id=${encodeURIComponent(skillId)}`)
          setSkill(data.skill)
          setContent(data.content || '')
          setOriginalContent(data.content || '')
        } catch (err) {
          setError(err instanceof Error ? err.message : String(err))
        } finally {
          setLoading(false)
        }
      }, [skillId])

      useEffect(() => {
        setConfirmDelete(false)
        void fetchDetail()
      }, [fetchDetail])

      useEffect(() => {
        const onKey = (e) => {
          if (e.key === 'Escape') onClose()
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [onClose])

      const isDirty = content !== originalContent

      const handleSave = async () => {
        if (!skill || skill.readonly) return
        setSaving(true)
        setError('')
        try {
          await store.mutate('save', { id: skill.id, content })
          setOriginalContent(content)
          onFeedback('ok', `已保存「${skill.name}」并即时生效`)
          await fetchDetail()
        } catch (err) {
          setError(err instanceof Error ? err.message : String(err))
        } finally {
          setSaving(false)
        }
      }

      const handleDelete = async () => {
        if (!skill || skill.readonly) return
        setDeleting(true)
        setError('')
        try {
          await store.mutate('delete', { id: skill.id })
          onFeedback('ok', `已删除技能「${skill.name}」`)
          onClose()
        } catch (err) {
          setError(err instanceof Error ? err.message : String(err))
        } finally {
          setDeleting(false)
        }
      }

      const handleOpenSkillDir = async () => {
        if (!skill) return
        try {
          await apiRequest('open-dir', {
            method: 'POST',
            body: JSON.stringify({ scope: 'skill', id: skill.id }),
          })
        } catch (err) {
          setError(err instanceof Error ? err.message : String(err))
        }
      }

      const handleSwitchEnabled = async (next) => {
        if (!skill || !skill.valid) return
        setToggling(true)
        try {
          await onToggleEnabled(skill, next)
          setSkill((prev) => (prev ? { ...prev, enabled: next, status: next ? (prev.warnings?.length ? 'warning' : 'enabled') : 'disabled' } : prev))
        } finally {
          setToggling(false)
        }
      }

      const handleSwitchManual = async (manualOnly) => {
        if (!skill || !skill.valid) return
        setToggling(true)
        try {
          await onToggleManualOnly(skill, manualOnly)
          setSkill((prev) => (prev ? { ...prev, modelInvocable: !manualOnly } : prev))
        } finally {
          setToggling(false)
        }
      }

      return h(
        'div',
        { className: 'xhk-overlay', onClick: (e) => { if (e.target === e.currentTarget) onClose() } },
        h(
          'div',
          { className: 'xhk-drawer', role: 'dialog', 'aria-modal': 'true', 'aria-label': '技能详情与编辑' },
          h(
            'div',
            { className: 'xhk-drawer-head' },
            h(
              'div',
              { className: 'xhk-drawer-title-wrap' },
              h(
                'div',
                { className: 'xhk-drawer-title-row' },
                h('h3', { className: 'xhk-drawer-title' }, skill ? skill.name : '技能详情'),
                skill
                  ? h('span', { className: 'xhk-tag-muted' }, skill.origin === 'builtin' ? '内置 · 只读' : '自定义')
                  : null,
              ),
              skill
                ? h('div', { className: 'xhk-drawer-sub', title: skill.dirPath }, `/${skill.name} · ${skill.dirPath}`)
                : null,
            ),
            h(
              'div',
              { className: 'xhk-drawer-head-actions' },
              skill
                ? h('button', { type: 'button', className: 'xhk-btn xhk-btn-sm', onClick: handleOpenSkillDir }, h(FolderIcon), '目录')
                : null,
              h('button', { type: 'button', className: 'xhk-icon-btn', onClick: onClose, title: '关闭' }, h(CloseIcon)),
            ),
          ),

          loading
            ? h('div', { className: 'xhk-drawer-loading' }, '正在加载 SKILL.md...')
            : h(
              'div',
              { className: 'xhk-drawer-body' },
              error ? h('div', { className: 'xhk-notice is-err' }, error) : null,

              skill
                ? h(
                  'div',
                  { className: 'xhk-drawer-controls' },
                  h(
                    'div',
                    { className: 'xhk-control-row' },
                    h(
                      'div',
                      { className: 'xhk-control-text' },
                      h('span', { className: 'xhk-control-label' }, '启用该技能'),
                      h('span', { className: 'xhk-control-desc' }, '开启后立即同步至模型目录与聊天框 / 补全'),
                    ),
                    h(Switch, {
                      checked: skill.enabled && skill.valid,
                      disabled: toggling || !skill.valid,
                      ariaLabel: `启用 ${skill.name}`,
                      onChange: handleSwitchEnabled,
                    }),
                  ),
                  h(
                    'div',
                    { className: 'xhk-control-row' },
                    h(
                      'div',
                      { className: 'xhk-control-text' },
                      h('span', { className: 'xhk-control-label' }, '仅 / 手动触发'),
                      h('span', { className: 'xhk-control-desc' }, '开启后仅在输入 / 技能名时调用，关闭 AI 自动路由'),
                    ),
                    h(Switch, {
                      checked: !skill.modelInvocable,
                      disabled: toggling || !skill.valid,
                      ariaLabel: `${skill.name} 仅手动触发`,
                      onChange: handleSwitchManual,
                    }),
                  ),
                )
                : null,

              skill && skill.issues && skill.issues.length > 0
                ? h(
                  'div',
                  { className: 'xhk-diag-box is-err' },
                  h('div', { className: 'xhk-diag-title' }, '校验未通过（暂不上报给模型）'),
                  h('ul', { className: 'xhk-diag-list' }, skill.issues.map((msg, i) => h('li', { key: i }, msg))),
                )
                : null,

              skill && skill.warnings && skill.warnings.length > 0
                ? h(
                  'div',
                  { className: 'xhk-diag-box is-warn' },
                  h('div', { className: 'xhk-diag-title' }, '依赖与环境告警'),
                  h('ul', { className: 'xhk-diag-list' }, skill.warnings.map((msg, i) => h('li', { key: i }, msg))),
                )
                : null,

              skill && skill.files && skill.files.length > 1
                ? h(
                  'div',
                  { className: 'xhk-files-strip' },
                  h('span', { className: 'xhk-files-label' }, `附带文件 (${skill.files.length})`),
                  h(
                    'div',
                    { className: 'xhk-files-tags' },
                    skill.files.slice(0, 20).map((f) => h('span', { key: f, className: 'xhk-file-chip' }, f)),
                    skill.files.length > 20 ? h('span', { className: 'xhk-file-chip' }, `+${skill.files.length - 20}`) : null,
                  ),
                )
                : null,

              h(
                'div',
                { className: 'xhk-editor-section' },
                h(
                  'div',
                  { className: 'xhk-editor-label-row' },
                  h('span', { className: 'xhk-editor-label' }, 'SKILL.md'),
                  h(
                    'span',
                    { className: 'xhk-editor-hint' },
                    skill?.readonly
                      ? '内置只读，可新建同名自定义技能覆盖'
                      : (isDirty ? '有未保存的修改' : '支持直接编辑'),
                  ),
                ),
                h('textarea', {
                  className: `xhk-editor-textarea ${skill?.readonly ? 'is-readonly' : ''}`,
                  value: content,
                  readOnly: Boolean(skill?.readonly),
                  spellCheck: false,
                  onChange: (e) => setContent(e.target.value),
                }),
              ),
            ),

          !loading && skill
            ? h(
              'div',
              { className: 'xhk-drawer-footer' },
              h(
                'div',
                { className: 'xhk-drawer-footer-left' },
                !skill.readonly
                  ? (
                    confirmDelete
                      ? h(
                        'div',
                        { className: 'xhk-confirm-inline' },
                        h('span', { className: 'xhk-confirm-text' }, '确认删除此技能？'),
                        h('button', { type: 'button', className: 'xhk-btn xhk-btn-sm', onClick: () => setConfirmDelete(false) }, '取消'),
                        h('button', {
                          type: 'button',
                          className: 'xhk-btn xhk-btn-sm xhk-btn-danger-solid',
                          disabled: deleting,
                          onClick: handleDelete,
                        }, deleting ? '删除中…' : '确认删除'),
                      )
                      : h('button', {
                        type: 'button',
                        className: 'xhk-btn xhk-btn-danger',
                        onClick: () => setConfirmDelete(true),
                      }, '删除')
                  )
                  : null,
              ),
              h(
                'div',
                { className: 'xhk-drawer-footer-right' },
                h('button', { type: 'button', className: 'xhk-btn', onClick: onClose }, '关闭'),
                !skill.readonly
                  ? h('button', {
                    type: 'button',
                    className: 'xhk-btn xhk-btn-primary',
                    disabled: saving || !isDirty,
                    onClick: handleSave,
                  }, saving ? '保存中…' : '保存')
                  : null,
              ),
            )
            : null,
        ),
      )
    }

    // ─── Create Skill Modal ──────────────────────────────────────────────────

    function CreateSkillModal({ store, onClose, onCreated }) {
      const [skillName, setSkillName] = useState('')
      const [description, setDescription] = useState('')
      const [manualOnly, setManualOnly] = useState(false)
      const [bodyText, setBodyText] = useState('')
      const [submitting, setSubmitting] = useState(false)
      const [error, setError] = useState('')

      useEffect(() => {
        const onKey = (e) => {
          if (e.key === 'Escape') onClose()
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [onClose])

      const handleSubmit = async (e) => {
        e.preventDefault()
        const cleanName = skillName.trim().toLowerCase()
        const cleanDesc = description.trim()
        if (!SKILL_NAME_RE.test(cleanName)) {
          setError('技能标识仅支持小写英文字母、数字和连字符（例如：excel-check）')
          return
        }
        if (!cleanDesc) {
          setError('请填写简短的技能简介')
          return
        }
        setSubmitting(true)
        setError('')
        try {
          let customContent = ''
          if (bodyText.trim()) {
            customContent = [
              '---',
              `name: ${cleanName}`,
              `description: ${cleanDesc}`,
              ...(manualOnly ? ['disable-model-invocation: true'] : []),
              '---',
              '',
              bodyText.trim(),
              '',
            ].join('\n')
          }
          const res = await store.mutate('create', {
            name: cleanName,
            description: cleanDesc,
            modelInvocable: !manualOnly,
            ...(customContent ? { content: customContent } : {}),
          })
          onCreated(res.createdId, cleanName)
        } catch (err) {
          setError(err instanceof Error ? err.message : String(err))
        } finally {
          setSubmitting(false)
        }
      }

      return h(
        'div',
        { className: 'xhk-overlay', onClick: (e) => { if (e.target === e.currentTarget) onClose() } },
        h(
          'form',
          { className: 'xhk-modal', role: 'dialog', 'aria-modal': 'true', onSubmit: handleSubmit },
          h(
            'div',
            { className: 'xhk-drawer-head' },
            h('h3', { className: 'xhk-drawer-title' }, '新建技能'),
            h('button', { type: 'button', className: 'xhk-icon-btn', onClick: onClose, title: '关闭' }, h(CloseIcon)),
          ),
          h(
            'div',
            { className: 'xhk-modal-body' },
            error ? h('div', { className: 'xhk-notice is-err' }, error) : null,

            h(
              'div',
              { className: 'xhk-field' },
              h('label', { className: 'xhk-field-label' }, '技能标识（name）'),
              h('input', {
                type: 'text',
                className: 'xhk-input',
                placeholder: '如 item-balance-audit（小写字母、数字、连字符）',
                value: skillName,
                autoFocus: true,
                onChange: (e) => setSkillName(e.target.value),
              }),
            ),

            h(
              'div',
              { className: 'xhk-field' },
              h('label', { className: 'xhk-field-label' }, '简介（description）'),
              h('input', {
                type: 'text',
                className: 'xhk-input',
                placeholder: '说明适用场景与用途',
                value: description,
                onChange: (e) => setDescription(e.target.value),
              }),
            ),

            h(
              'div',
              { className: 'xhk-control-row xhk-modal-switch-row' },
              h('span', { className: 'xhk-control-label' }, '仅通过 / 手动触发（关闭 AI 自动调用）'),
              h(Switch, {
                checked: manualOnly,
                ariaLabel: '仅通过斜杠手动触发',
                onChange: setManualOnly,
              }),
            ),

            h(
              'div',
              { className: 'xhk-field' },
              h('label', { className: 'xhk-field-label' }, '指令正文（可选，留空自动生成模板）'),
              h('textarea', {
                className: 'xhk-modal-textarea',
                placeholder: '写明执行步骤、校验标准与输出格式（Markdown）...',
                value: bodyText,
                onChange: (e) => setBodyText(e.target.value),
              }),
            ),
          ),
          h(
            'div',
            { className: 'xhk-drawer-footer' },
            h('span', { className: 'xhk-footer-note' }, '创建后立即生效，无需重启'),
            h(
              'div',
              { className: 'xhk-drawer-footer-right' },
              h('button', { type: 'button', className: 'xhk-btn', onClick: onClose }, '取消'),
              h('button', {
                type: 'submit',
                className: 'xhk-btn xhk-btn-primary',
                disabled: submitting,
              }, submitting ? '创建中…' : '创建'),
            ),
          ),
        ),
      )
    }

    // ─── Main Panel Page (1:1 aligned with DSH TaskManagerPage) ──────────────

    function createSkillManagerPage(store) {
      return function SkillManagerPage() {
        const snap = useSkillsStore(store)
        const [query, setQuery] = useState('')
        const [filter, setFilter] = useState('all') // 'all' | 'enabled' | 'disabled' | 'warning'
        const [selectedId, setSelectedId] = useState('')
        const [createOpen, setCreateOpen] = useState(false)
        const [menuOpen, setMenuOpen] = useState(false)
        const [busyId, setBusyId] = useState('')
        const [importing, setImporting] = useState(false)
        const [pendingOverwrite, setPendingOverwrite] = useState(null)
        const [feedback, setFeedback] = useState({ kind: '', text: '' })
        const fileInputRef = useRef(null)
        const menuWrapRef = useRef(null)

        const showFeedback = useCallback((kind, text) => {
          setFeedback({ kind, text })
        }, [])

        useEffect(() => {
          if (!feedback.text) return undefined
          const t = setTimeout(() => setFeedback({ kind: '', text: '' }), 3800)
          return () => clearTimeout(t)
        }, [feedback.text])

        useEffect(() => {
          if (!menuOpen) return undefined
          const onDocClick = (e) => {
            if (menuWrapRef.current && !menuWrapRef.current.contains(e.target)) {
              setMenuOpen(false)
            }
          }
          const onKey = (e) => {
            if (e.key === 'Escape') setMenuOpen(false)
          }
          document.addEventListener('mousedown', onDocClick)
          window.addEventListener('keydown', onKey)
          return () => {
            document.removeEventListener('mousedown', onDocClick)
            window.removeEventListener('keydown', onKey)
          }
        }, [menuOpen])

        const filteredSkills = useMemo(() => {
          const q = query.trim().toLowerCase()
          return (snap.skills || []).filter((s) => {
            if (filter === 'enabled' && !(s.status === 'enabled' || s.status === 'warning')) return false
            if (filter === 'disabled' && s.status !== 'disabled') return false
            if (filter === 'warning' && !(s.status === 'warning' || s.status === 'invalid')) return false
            if (!q) return true
            return (
              s.name.toLowerCase().includes(q)
              || (s.description || '').toLowerCase().includes(q)
              || (s.tags || []).some((t) => t.toLowerCase().includes(q))
            )
          })
        }, [snap.skills, query, filter])

        const handleToggleEnabled = async (skill, nextEnabled) => {
          if (!skill.valid) return
          setBusyId(skill.id)
          try {
            await store.mutate('toggle', { id: skill.id, enabled: nextEnabled })
            showFeedback('ok', nextEnabled ? `已启用「${skill.name}」` : `已停用「${skill.name}」`)
          } catch (err) {
            showFeedback('err', err instanceof Error ? err.message : String(err))
          } finally {
            setBusyId('')
          }
        }

        const handleToggleManualOnly = async (skill, manualOnly) => {
          setBusyId(skill.id)
          try {
            await store.mutate('invocation', { id: skill.id, modelInvocable: !manualOnly })
            showFeedback('ok', manualOnly ? `「${skill.name}」已设为仅 / 手动触发` : `「${skill.name}」已允许自动触发`)
          } catch (err) {
            showFeedback('err', err instanceof Error ? err.message : String(err))
          } finally {
            setBusyId('')
          }
        }

        const handleRefresh = async () => {
          setMenuOpen(false)
          try {
            await store.mutate('refresh', {})
            showFeedback('ok', '已刷新技能目录')
          } catch (err) {
            showFeedback('err', err instanceof Error ? err.message : String(err))
          }
        }

        const handleOpenDir = async (scope = 'user') => {
          setMenuOpen(false)
          try {
            await apiRequest('open-dir', {
              method: 'POST',
              body: JSON.stringify({ scope }),
            })
          } catch (err) {
            showFeedback('err', err instanceof Error ? err.message : String(err))
          }
        }

        const performZipImport = async (fileName, dataBase64, overwrite) => {
          setImporting(true)
          try {
            const res = await store.mutate('import-zip', { fileName, dataBase64, overwrite })
            setPendingOverwrite(null)
            const warnNote = res.warnings && res.warnings.length > 0
              ? `（含 ${res.warnings.length} 条告警）`
              : ''
            showFeedback('ok', `已导入「${res.importedName}」并启用${warnNote}`)
          } catch (err) {
            if (err && err.code === 'ALREADY_EXISTS' && !overwrite) {
              setPendingOverwrite({ fileName, dataBase64, skillName: err.skillName || fileName })
            } else {
              setPendingOverwrite(null)
              showFeedback('err', err instanceof Error ? err.message : String(err))
            }
          } finally {
            setImporting(false)
          }
        }

        const handleFilePicked = async (e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (!file) return
          if (!file.name.toLowerCase().endsWith('.zip')) {
            showFeedback('err', '仅支持导入 .zip 格式的技能压缩包')
            return
          }
          try {
            const base64 = await readFileAsBase64(file)
            await performZipImport(file.name, base64, false)
          } catch (err) {
            showFeedback('err', err instanceof Error ? err.message : String(err))
          }
        }

        const summary = snap.summary || { total: 0, enabled: 0, disabled: 0, warning: 0 }
        const tabs = [
          { id: 'all', label: '全部' },
          { id: 'enabled', label: '已启用' },
          { id: 'disabled', label: '已停用' },
          { id: 'warning', label: summary.warning > 0 ? `有告警 (${summary.warning})` : '有告警' },
        ]

        return h(
          'div',
          { className: 'xhk-page', 'data-testid': 'xiahua-skills-page' },
          h(
            'div',
            { className: 'xhk-scroll' },
            h(
              'div',
              { className: 'xhk-content' },

              // ── 1. 顶部标题与分裂式主操作按钮（完全对齐「自动化任务」） ──
              h(
                'header',
                { className: 'xhk-heading' },
                h('h1', null, '技能'),
                h(
                  'div',
                  { className: 'xhk-actions', ref: menuWrapRef },
                  h('input', {
                    ref: fileInputRef,
                    type: 'file',
                    accept: '.zip,application/zip',
                    style: { display: 'none' },
                    onChange: handleFilePicked,
                  }),
                  h(
                    'div',
                    { className: 'xhk-split-group' },
                    h('button', {
                      type: 'button',
                      className: 'xhk-btn xhk-btn-primary xhk-split-main',
                      onClick: () => { setMenuOpen(false); setCreateOpen(true) },
                    }, h(PlusIcon), '新建'),
                    h('button', {
                      type: 'button',
                      className: 'xhk-btn xhk-btn-primary xhk-split-more',
                      'aria-label': '更多技能操作',
                      'aria-expanded': menuOpen,
                      onClick: () => setMenuOpen((v) => !v),
                    }, h(ChevronDownIcon)),
                  ),
                  menuOpen
                    ? h(
                      'div',
                      { className: 'xhk-menu', role: 'menu' },
                      h('button', {
                        type: 'button',
                        role: 'menuitem',
                        className: 'xhk-menu-item',
                        disabled: importing,
                        onClick: () => { setMenuOpen(false); fileInputRef.current?.click() },
                      }, h(UploadIcon), h('span', null, importing ? '正在导入…' : '导入 .zip 技能包')),
                      h('button', {
                        type: 'button',
                        role: 'menuitem',
                        className: 'xhk-menu-item',
                        onClick: () => handleOpenDir('user'),
                      }, h(FolderIcon), h('span', null, '打开用户技能目录')),
                      h('button', {
                        type: 'button',
                        role: 'menuitem',
                        className: 'xhk-menu-item',
                        onClick: handleRefresh,
                      }, h(RefreshIcon), h('span', null, '重新扫描目录')),
                    )
                    : null,
                ),
              ),

              // ── 2. 无框筛选标签（对齐「自动化任务」的 已开启 / 已暂停 / 已结束 / 全部） ──
              h(
                'div',
                { className: 'xhk-filters', role: 'tablist' },
                tabs.map((tab) =>
                  h('button', {
                    key: tab.id,
                    type: 'button',
                    role: 'tab',
                    'aria-selected': filter === tab.id,
                    className: `xhk-filter-tab ${filter === tab.id ? 'is-active' : ''}`,
                    onClick: () => setFilter(tab.id),
                  }, tab.label),
                ),
              ),

              // ── 3. 通栏极简搜索框（对齐「自动化任务」的 搜索自动化任务） ──
              h(
                'div',
                { className: 'xhk-search-row' },
                h(
                  'div',
                  { className: 'xhk-search-field' },
                  h(SearchIcon),
                  h('input', {
                    type: 'search',
                    className: 'xhk-search-input',
                    placeholder: '搜索技能',
                    value: query,
                    onChange: (e) => setQuery(e.target.value),
                  }),
                  query
                    ? h('button', {
                      type: 'button',
                      className: 'xhk-search-clear',
                      'aria-label': '清空搜索',
                      onClick: () => setQuery(''),
                    }, h(CloseIcon, { size: 12 }))
                    : null,
                ),
              ),

              // ── 4. 轻量通知条 / 覆盖确认条 ──
              snap.error ? h('div', { className: 'xhk-notice is-err' }, `加载失败：${snap.error}`) : null,
              feedback.text
                ? h(
                  'div',
                  { className: `xhk-notice ${feedback.kind === 'err' ? 'is-err' : ''}` },
                  h('span', null, feedback.text),
                  h('button', { type: 'button', className: 'xhk-notice-close', onClick: () => setFeedback({ kind: '', text: '' }) }, '×'),
                )
                : null,

              pendingOverwrite
                ? h(
                  'div',
                  { className: 'xhk-notice xhk-overwrite-bar' },
                  h('span', null, `已存在同名自定义技能「${pendingOverwrite.skillName}」，是否覆盖安装？`),
                  h(
                    'div',
                    { className: 'xhk-overwrite-actions' },
                    h('button', { type: 'button', className: 'xhk-btn xhk-btn-sm', onClick: () => setPendingOverwrite(null) }, '取消'),
                    h('button', {
                      type: 'button',
                      className: 'xhk-btn xhk-btn-sm xhk-btn-primary',
                      disabled: importing,
                      onClick: () => performZipImport(pendingOverwrite.fileName, pendingOverwrite.dataBase64, true),
                    }, '覆盖'),
                  ),
                )
                : null,

              // ── 5. 极简无框技能列表（对齐「自动化任务」行样式） ──
              !snap.loaded && snap.loading
                ? h('div', { className: 'xhk-empty' }, '正在加载技能…')
                : filteredSkills.length === 0
                  ? h(
                    'div',
                    { className: 'xhk-empty' },
                    h('p', { className: 'xhk-empty-title' }, snap.skills.length === 0 ? '暂无技能' : '没有匹配的技能'),
                    h(
                      'p',
                      { className: 'xhk-empty-desc' },
                      snap.skills.length === 0
                        ? '点击右上角「新建」或导入 .zip 技能包即可使用。'
                        : '可尝试更换关键词或切换筛选条件。',
                    ),
                  )
                  : h(
                    'ul',
                    { className: 'xhk-list', 'data-testid': 'xiahua-skills-list' },
                    filteredSkills.map((skill) => {
                      const isBusy = busyId === skill.id
                      const isDimmed = skill.status === 'disabled'
                      const isInvalid = skill.status === 'invalid'
                      const isWarning = skill.status === 'warning'
                      const manualOnly = !skill.modelInvocable

                      return h(
                        'li',
                        { key: skill.id, className: 'xhk-list-item' },
                        h(
                          'div',
                          {
                            className: `xhk-row ${isDimmed ? 'is-dimmed' : ''} ${selectedId === skill.id ? 'is-selected' : ''}`,
                            role: 'button',
                            tabIndex: 0,
                            onClick: () => setSelectedId(skill.id),
                            onKeyDown: (e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault()
                                setSelectedId(skill.id)
                              }
                            },
                          },
                          h(
                            'span',
                            { className: 'xhk-row-glyph', 'aria-hidden': 'true' },
                            h(DshSpriteIcon, { symbolId: 'dsw-icon-skill-outline-regular', size: 16 }),
                          ),
                          h(
                            'div',
                            { className: 'xhk-row-content' },
                            h(
                              'div',
                              { className: 'xhk-row-head' },
                              h('span', { className: 'xhk-row-title', title: skill.name }, skill.name),
                              h('span', { className: 'xhk-row-meta-tag' }, skill.origin === 'builtin' ? '内置' : '自定义'),
                              manualOnly ? h('span', { className: 'xhk-row-meta-tag' }, '仅手动') : null,
                              skill.overriddenByUser ? h('span', { className: 'xhk-row-meta-tag' }, '已被覆盖') : null,
                              isInvalid ? h('span', { className: 'xhk-row-alert-tag is-err' }, '校验失败') : null,
                              isWarning ? h('span', { className: 'xhk-row-alert-tag is-warn' }, '有告警') : null,
                            ),
                            h(
                              'div',
                              { className: 'xhk-row-summary', title: skill.description || '' },
                              skill.description || '未填写技能简介',
                            ),
                          ),
                          h(
                            'div',
                            { className: 'xhk-row-trailing', onClick: (e) => e.stopPropagation() },
                            h(Switch, {
                              checked: skill.enabled && skill.valid,
                              disabled: isBusy || !skill.valid,
                              ariaLabel: skill.enabled ? `停用 ${skill.name}` : `启用 ${skill.name}`,
                              onChange: (next) => handleToggleEnabled(skill, next),
                            }),
                          ),
                        ),
                      )
                    }),
                  ),
            ),
          ),

          selectedId
            ? h(SkillDetailDrawer, {
              skillId: selectedId,
              store,
              onClose: () => setSelectedId(''),
              onFeedback: showFeedback,
              onToggleEnabled: handleToggleEnabled,
              onToggleManualOnly: handleToggleManualOnly,
            })
            : null,

          createOpen
            ? h(CreateSkillModal, {
              store,
              onClose: () => setCreateOpen(false),
              onCreated: (createdId, createdName) => {
                setCreateOpen(false)
                showFeedback('ok', `已创建并启用「${createdName}」`)
                if (createdId) setSelectedId(createdId)
              },
            })
            : null,
        )
      }
    }

    // ─── Plugin Apply ────────────────────────────────────────────────────────

    function apply(ctx) {
      const store = createSkillsStore()
      const SkillManagerPage = createSkillManagerPage(store)

      ctx.effect(() => ctx.slots.inject('main', () => ctx.slots.register({
        name: 'main',
        key: PANEL_ID,
      }, SkillManagerPage)), 'xiahua-skill-manager: main panel')

      ctx.effect(() => ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist',
        id: PANEL_ID,
        order: 5,
        label: () => '技能',
      }, SkillPanelIcon)), 'xiahua-skill-manager: sidebar entry')

      ctx.effect(() => {
        const bridge = {
          openPanel() {
            ctx.layout.selectPanel(PANEL_ID)
            return { ok: true, panelId: PANEL_ID }
          },
          getSnapshot() {
            return store.getSnapshot()
          },
          reload() {
            return store.load()
          },
        }
        window.__XIAHUA_SKILLS_BRIDGE__ = bridge
        return () => {
          if (window.__XIAHUA_SKILLS_BRIDGE__ === bridge) {
            delete window.__XIAHUA_SKILLS_BRIDGE__
          }
        }
      }, 'xiahua-skill-manager: bridge')
    }

    exports.inject = inject
    exports.apply = apply
    return module.exports
  },
  meta: () => ({
    stylesheets: {
      'xiahua-skill-manager.css': {
        text: () => `
/* 1:1 对齐 DSH 原生 TaskManagerPage / PluginManagerPage 视觉与节奏 */
.xhk-page {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  font-size: 14px;
  line-height: 1.6;
}
.xhk-scroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
  scrollbar-gutter: stable;
}
.xhk-content {
  max-width: calc(960px + 2 * clamp(24px, 4vw, 48px));
  margin: 0 auto;
  padding: 0 clamp(24px, 4vw, 48px) 48px;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  min-height: 100%;
}
@media (max-width: 767px) {
  .xhk-content {
    padding-inline: 20px;
  }
}

/* 1. 顶部标题与分裂式主操作按钮 */
.xhk-heading {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding-top: 28px;
  margin-bottom: 24px;
}
.xhk-heading h1 {
  margin: 0;
  font-size: 20px;
  line-height: 28px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary);
}
.xhk-actions {
  position: relative;
  display: flex;
  align-items: center;
  flex: none;
}
.xhk-split-group {
  display: inline-flex;
  align-items: stretch;
}
.xhk-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 32px;
  padding: 0 12px;
  border-radius: var(--dsw-radius-md);
  border: 0.5px solid var(--dsw-alias-border-l2);
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
  line-height: 20px;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.14s ease, border-color 0.14s ease;
}
.xhk-btn:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover);
}
.xhk-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.xhk-btn-sm {
  height: 28px;
  padding: 0 10px;
  font-size: 12.5px;
  border-radius: var(--dsw-radius-sm);
}
.xhk-btn-primary {
  background: var(--dsw-alias-button-primary-fill);
  color: var(--dsw-alias-label-primary-foreground);
  border-color: transparent;
}
.xhk-btn-primary:hover:not(:disabled) {
  background: var(--dsw-alias-button-primary-hover);
  border-color: transparent;
}
.xhk-btn-danger {
  color: var(--dsw-alias-state-error-primary);
  border-color: transparent;
}
.xhk-btn-danger:hover:not(:disabled) {
  background: var(--dsw-alias-state-error-tertiary);
}
.xhk-btn-danger-solid {
  background: var(--dsw-alias-state-error-primary);
  color: #ffffff;
  border-color: transparent;
}
.xhk-split-main {
  border-top-right-radius: 0;
  border-bottom-right-radius: 0;
}
.xhk-split-more {
  width: 30px;
  padding: 0;
  border-top-left-radius: 0;
  border-bottom-left-radius: 0;
  border-left: 0.5px solid color-mix(in srgb, var(--dsw-alias-label-primary-foreground) 28%, transparent);
}

/* 弹出菜单 */
.xhk-menu {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 30;
  min-width: 184px;
  padding: 4px;
  border-radius: var(--dsw-radius-lg);
  background: var(--dsw-specific-card-fill, var(--dsw-alias-bg-layer-1));
  border: 0.5px solid var(--dsw-alias-border-l2);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.12);
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.xhk-menu-item {
  display: flex;
  align-items: center;
  gap: 9px;
  width: 100%;
  height: 32px;
  padding: 0 10px;
  border: 0;
  border-radius: var(--dsw-radius-sm);
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}
.xhk-menu-item:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover);
}
.xhk-menu-item:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.xhk-menu-item svg {
  color: var(--dsw-alias-label-secondary);
  flex-shrink: 0;
}

/* 2. 无框筛选标签（1:1 对齐 TaskManagerPage .filterTabs） */
.xhk-filters {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  margin-bottom: 14px;
}
.xhk-filter-tab {
  display: inline-flex;
  flex: none;
  align-items: center;
  height: 28px;
  padding: 0 10px;
  border: 0;
  border-radius: var(--dsw-radius-sm);
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  font-family: inherit;
  font-size: 14px;
  line-height: 22px;
  white-space: nowrap;
  cursor: pointer;
  transition: background 0.12s ease, color 0.12s ease;
}
.xhk-filter-tab:hover {
  background: var(--dsw-alias-interactive-bg-hover);
}
.xhk-filter-tab.is-active {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}

/* 3. 通栏极简搜索框（1:1 对齐 TaskManagerPage .searchField） */
.xhk-search-row {
  display: flex;
  align-items: center;
  margin-bottom: 16px;
}
.xhk-search-field {
  box-sizing: border-box;
  display: flex;
  flex: 1;
  min-width: 0;
  align-items: center;
  gap: 8px;
  height: 36px;
  padding: 0 10px;
  border: 0.5px solid var(--dsw-alias-border-l3);
  border-radius: var(--dsw-radius-md);
  color: var(--dsw-alias-label-tertiary);
  transition: border-color 0.15s ease;
}
.xhk-search-field:hover {
  border-color: var(--dsw-alias-border-l2);
}
.xhk-search-field:focus-within {
  border-color: var(--dsw-alias-state-business-primary);
}
.xhk-search-input {
  flex: 1;
  min-width: 0;
  height: 100%;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
  font-size: 13.5px;
}
.xhk-search-input::placeholder {
  color: var(--dsw-alias-label-tertiary);
}
.xhk-search-input::-webkit-search-cancel-button {
  display: none;
}
.xhk-search-clear {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border: 0;
  border-radius: var(--dsw-radius-sm);
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  cursor: pointer;
}
.xhk-search-clear:hover {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}

/* 4. 轻量通知条 */
.xhk-notice {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 14px;
  padding: 9px 12px;
  border-radius: var(--dsw-radius-lg);
  background: var(--dsw-specific-sidebar-fill);
  color: var(--dsw-alias-label-secondary);
  font-size: 12.5px;
  line-height: 1.5;
}
.xhk-notice.is-err {
  color: var(--dsw-alias-state-error-primary);
}
.xhk-notice-close {
  border: 0;
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  cursor: pointer;
  font-size: 15px;
  line-height: 1;
  padding: 0 2px;
}
.xhk-overwrite-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

/* 5. 极简无框技能列表（1:1 对齐 TaskManagerPage .listRows / .row） */
.xhk-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.xhk-list-item {
  margin: 0;
  padding: 0;
}
.xhk-row {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  box-sizing: border-box;
  padding: 10px 8px;
  border-radius: var(--dsw-radius-lg);
  cursor: pointer;
  transition: background 0.12s ease;
}
.xhk-row:hover,
.xhk-row.is-selected {
  background: var(--dsw-alias-interactive-bg-hover);
}
.xhk-row-glyph {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  align-self: flex-start;
  flex: none;
  width: 16px;
  height: 22px;
  margin-top: 1px;
  color: var(--dsw-alias-label-tertiary);
}
.xhk-row-content {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}
.xhk-row-head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.xhk-row-title {
  font-size: 14px;
  font-weight: 500;
  line-height: 22px;
  color: var(--dsw-alias-label-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.xhk-row-meta-tag {
  flex: none;
  font-size: 11.5px;
  line-height: 18px;
  color: var(--dsw-alias-label-caption);
}
.xhk-row-alert-tag {
  flex: none;
  font-size: 11.5px;
  line-height: 18px;
  padding: 0 6px;
  border-radius: var(--dsw-radius-xs, 4px);
}
.xhk-row-alert-tag.is-warn {
  color: var(--dsw-alias-state-warning-primary, #b45309);
  background: var(--dsw-alias-state-warning-tertiary, rgba(245, 158, 11, 0.12));
}
.xhk-row-alert-tag.is-err {
  color: var(--dsw-alias-state-error-primary);
  background: var(--dsw-alias-state-error-tertiary);
}
.xhk-row-summary {
  margin-top: 2px;
  font-size: 13px;
  line-height: 21px;
  color: var(--dsw-alias-label-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.xhk-row.is-dimmed .xhk-row-title {
  color: var(--dsw-alias-label-tertiary);
}
.xhk-row.is-dimmed .xhk-row-summary {
  color: var(--dsw-alias-label-caption);
}
.xhk-row.is-dimmed:hover .xhk-row-title {
  color: var(--dsw-alias-label-primary);
}
.xhk-row.is-dimmed:hover .xhk-row-summary {
  color: var(--dsw-alias-label-tertiary);
}
.xhk-row-trailing {
  display: inline-flex;
  align-items: center;
  flex: none;
  padding-left: 8px;
}

/* 空态 */
.xhk-empty {
  padding: 48px 16px;
  text-align: center;
  color: var(--dsw-alias-label-tertiary);
}
.xhk-empty-title {
  margin: 0;
  font-size: 14px;
  font-weight: 500;
  color: var(--dsw-alias-label-secondary);
}
.xhk-empty-desc {
  margin: 6px 0 0;
  font-size: 13px;
  color: var(--dsw-alias-label-tertiary);
}

/* DSH 原生单色胶囊开关（告别刺眼蓝色） */
.xhk-switch {
  position: relative;
  flex: none;
  width: 34px;
  height: 19px;
  border: none;
  border-radius: 9999px;
  corner-shape: round;
  background: var(--dsw-alias-border-l3);
  cursor: pointer;
  padding: 2px;
  transition: background 0.16s ease;
}
.xhk-switch.is-on {
  background: var(--dsw-alias-button-primary-fill);
}
.xhk-switch:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.xhk-switch-thumb {
  display: block;
  width: 15px;
  height: 15px;
  border-radius: 9999px;
  background: var(--dsw-alias-label-primary-foreground, #ffffff);
  transform: translateX(0);
  transition: transform 0.16s ease;
}
.xhk-switch.is-on .xhk-switch-thumb {
  transform: translateX(15px);
}

/* 6. 详情抽屉与新建弹窗 */
.xhk-overlay {
  position: fixed;
  inset: 0;
  z-index: 60;
  background: rgba(0, 0, 0, 0.28);
  display: flex;
  justify-content: flex-end;
  align-items: stretch;
}
.xhk-drawer {
  width: min(640px, 92vw);
  height: 100%;
  background: var(--dsw-alias-bg-base);
  border-left: 0.5px solid var(--dsw-alias-border-l2);
  display: flex;
  flex-direction: column;
  box-shadow: -8px 0 32px rgba(0, 0, 0, 0.12);
}
.xhk-modal {
  margin: auto;
  width: min(520px, 92vw);
  max-height: 86vh;
  background: var(--dsw-alias-bg-base);
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-xl, 16px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  box-shadow: 0 16px 48px rgba(0, 0, 0, 0.16);
}
.xhk-drawer-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 18px 20px 14px;
  border-bottom: 0.5px solid var(--dsw-alias-border-l1);
}
.xhk-drawer-title-wrap {
  min-width: 0;
  flex: 1;
}
.xhk-drawer-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.xhk-drawer-title {
  margin: 0;
  font-size: 16px;
  font-weight: 500;
  line-height: 24px;
  color: var(--dsw-alias-label-primary);
}
.xhk-tag-muted {
  font-size: 11.5px;
  padding: 1px 7px;
  border-radius: 9999px;
  background: var(--dsw-alias-bg-module-platform);
  color: var(--dsw-alias-label-secondary);
}
.xhk-drawer-sub {
  margin-top: 3px;
  font-size: 12px;
  color: var(--dsw-alias-label-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.xhk-drawer-head-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
.xhk-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: 0;
  border-radius: var(--dsw-radius-sm);
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  cursor: pointer;
}
.xhk-icon-btn:hover {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}
.xhk-drawer-loading {
  padding: 40px 20px;
  text-align: center;
  font-size: 13px;
  color: var(--dsw-alias-label-tertiary);
}
.xhk-drawer-body,
.xhk-modal-body {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 16px 20px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.xhk-drawer-controls {
  display: flex;
  flex-direction: column;
  border: 0.5px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-lg);
  padding: 2px 14px;
}
.xhk-control-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 0;
}
.xhk-control-row + .xhk-control-row {
  border-top: 0.5px solid var(--dsw-alias-border-l1);
}
.xhk-modal-switch-row {
  padding: 6px 0;
}
.xhk-control-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.xhk-control-label {
  font-size: 13px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary);
}
.xhk-control-desc {
  font-size: 12px;
  color: var(--dsw-alias-label-tertiary);
}
.xhk-diag-box {
  padding: 10px 12px;
  border-radius: var(--dsw-radius-md);
  font-size: 12.5px;
  background: var(--dsw-specific-sidebar-fill);
  border: 0.5px solid var(--dsw-alias-border-l2);
}
.xhk-diag-box.is-err {
  color: var(--dsw-alias-state-error-primary);
}
.xhk-diag-box.is-warn {
  color: var(--dsw-alias-state-warning-primary, #b45309);
}
.xhk-diag-title {
  font-weight: 500;
  margin-bottom: 4px;
}
.xhk-diag-list {
  margin: 0;
  padding-left: 16px;
}
.xhk-files-strip {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.xhk-files-label {
  font-size: 12px;
  color: var(--dsw-alias-label-tertiary);
}
.xhk-files-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.xhk-file-chip {
  font-family: var(--ds-font-family-code);
  font-size: 11.5px;
  padding: 2px 7px;
  border-radius: var(--dsw-radius-xs, 4px);
  background: var(--dsw-specific-sidebar-fill);
  color: var(--dsw-alias-label-secondary);
}
.xhk-editor-section {
  flex: 1;
  min-height: 260px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.xhk-editor-label-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.xhk-editor-label {
  font-size: 12.5px;
  font-weight: 500;
  color: var(--dsw-alias-label-secondary);
}
.xhk-editor-hint {
  font-size: 12px;
  color: var(--dsw-alias-label-tertiary);
}
.xhk-editor-textarea,
.xhk-modal-textarea {
  flex: 1;
  min-height: 240px;
  width: 100%;
  box-sizing: border-box;
  padding: 12px;
  border-radius: var(--dsw-radius-md);
  border: 0.5px solid var(--dsw-alias-border-l2);
  background: var(--dsw-specific-sidebar-fill);
  color: var(--dsw-alias-label-primary);
  font-family: var(--ds-font-family-code);
  font-size: 12.5px;
  line-height: 1.6;
  resize: vertical;
  outline: none;
}
.xhk-modal-textarea {
  min-height: 120px;
}
.xhk-editor-textarea:focus,
.xhk-modal-textarea:focus,
.xhk-input:focus {
  border-color: var(--dsw-alias-state-business-primary);
}
.xhk-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.xhk-field-label {
  font-size: 12.5px;
  font-weight: 500;
  color: var(--dsw-alias-label-secondary);
}
.xhk-input {
  height: 34px;
  padding: 0 10px;
  border-radius: var(--dsw-radius-md);
  border: 0.5px solid var(--dsw-alias-border-l2);
  background: var(--dsw-specific-input-major, transparent);
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
  font-size: 13px;
  outline: none;
}
.xhk-drawer-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 20px;
  border-top: 0.5px solid var(--dsw-alias-border-l1);
}
.xhk-drawer-footer-left,
.xhk-drawer-footer-right {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.xhk-footer-note {
  font-size: 12px;
  color: var(--dsw-alias-label-tertiary);
}
.xhk-confirm-inline {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.xhk-confirm-text {
  font-size: 12.5px;
  color: var(--dsw-alias-state-error-primary);
}
`,
      },
    },
  }),
})
