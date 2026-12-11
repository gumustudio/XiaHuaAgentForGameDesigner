/* global window, document, fetch, FileReader */
/**
 * 虾滑 V2 原生技能管理插件 — DeepSeek Harness 客户端模块（./client）。
 *
 * 原生挂入 DeepSeek Harness 左侧边栏（sidebar.panellist，位于「插件」与「自动化任务」之间）
 * 与主区域面板（main），样式完全沿用 DSH 原生 --dsw-* Design Tokens，自动适配浅色/深色主题。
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

    // ─── Icons ───────────────────────────────────────────────────────────────

    /** 左侧边栏入口图标：直接返回 svg，不额外包 span，保持与原生行基线一致 */
    function SkillPanelIcon({ size = 16 }) {
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 16 16',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.4,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': 'true',
        },
        h('path', { d: 'M8 1.8 9.6 5.6 13.7 6.1 10.6 8.8 11.5 12.9 8 10.8 4.5 12.9 5.4 8.8 2.3 6.1 6.4 5.6 8 1.8Z' }),
      )
    }

    function SearchIcon() {
      return h(
        'svg',
        { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' },
        h('circle', { cx: 7.2, cy: 7.2, r: 4.5 }),
        h('path', { d: 'm10.7 10.7 3 3' }),
      )
    }

    function UploadIcon() {
      return h(
        'svg',
        { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' },
        h('path', { d: 'M8 10.5V2.8M5.2 5.4 8 2.6l2.8 2.8' }),
        h('path', { d: 'M2.6 10.4v2.1a1.1 1.1 0 0 0 1.1 1.1h8.6a1.1 1.1 0 0 0 1.1-1.1v-2.1' }),
      )
    }

    function FolderIcon() {
      return h(
        'svg',
        { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' },
        h('path', { d: 'M2 4.3A1.4 1.4 0 0 1 3.4 2.9h3l1.2 1.4h5a1.4 1.4 0 0 1 1.4 1.4v6a1.4 1.4 0 0 1-1.4 1.4H3.4A1.4 1.4 0 0 1 2 11.7V4.3Z' }),
      )
    }

    function RefreshIcon() {
      return h(
        'svg',
        { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' },
        h('path', { d: 'M13.2 8A5.2 5.2 0 1 1 11.7 4.3' }),
        h('path', { d: 'M12.2 2.2v2.4H9.8' }),
      )
    }

    function PlusIcon() {
      return h(
        'svg',
        { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' },
        h('path', { d: 'M8 3.2v9.6M3.2 8h9.6' }),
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

    // ─── Status Helpers ──────────────────────────────────────────────────────

    function statusMeta(skill) {
      if (skill.status === 'invalid') return { label: '校验失败', cls: 'is-err' }
      if (skill.status === 'disabled') return { label: '已停用', cls: 'is-off' }
      if (skill.status === 'warning') return { label: '有告警', cls: 'is-warn' }
      return { label: '已启用', cls: 'is-ok' }
    }

    // ─── Detail / Editor Drawer ──────────────────────────────────────────────

    function SkillDetailDrawer({ skillId, store, onClose, onFeedback }) {
      const [loading, setLoading] = useState(true)
      const [error, setError] = useState('')
      const [skill, setSkill] = useState(null)
      const [content, setContent] = useState('')
      const [originalContent, setOriginalContent] = useState('')
      const [saving, setSaving] = useState(false)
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
          onFeedback('ok', `已保存「${skill.name}」，模型与 / 补全已实时生效`)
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
          onFeedback('ok', `已删除自定义技能「${skill.name}」`)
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

      const meta = skill ? statusMeta(skill) : null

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
                  ? h('span', { className: `xhk-origin-tag ${skill.origin === 'builtin' ? 'is-builtin' : 'is-user'}` }, skill.origin === 'builtin' ? '内置 · 只读' : '自定义')
                  : null,
                meta ? h('span', { className: `xhk-status-badge ${meta.cls}` }, meta.label) : null,
              ),
              skill
                ? h('div', { className: 'xhk-drawer-sub' }, `聊天框输入 /${skill.name} 可手动调用 · 路径：${skill.dirPath}`)
                : null,
            ),
            h(
              'div',
              { className: 'xhk-drawer-head-actions' },
              skill
                ? h('button', { type: 'button', className: 'xhk-btn xhk-btn-sm', onClick: handleOpenSkillDir }, h(FolderIcon), '打开文件夹')
                : null,
              h('button', { type: 'button', className: 'xhk-icon-close', onClick: onClose, title: '关闭' }, '×'),
            ),
          ),

          loading
            ? h('div', { className: 'xhk-drawer-loading' }, '正在读取 SKILL.md 与校验信息...')
            : h(
              'div',
              { className: 'xhk-drawer-body' },
              error ? h('div', { className: 'xhk-banner is-err' }, error) : null,

              skill && skill.issues && skill.issues.length > 0
                ? h(
                  'div',
                  { className: 'xhk-diag-box is-err' },
                  h('div', { className: 'xhk-diag-title' }, '校验未通过（当前不会上报给模型与 / 补全）'),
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

              skill && skill.files && skill.files.length > 0
                ? h(
                  'div',
                  { className: 'xhk-files-strip' },
                  h('span', { className: 'xhk-files-label' }, `包内文件 (${skill.files.length})：`),
                  h(
                    'div',
                    { className: 'xhk-files-tags' },
                    skill.files.slice(0, 24).map((f) => h('span', { key: f, className: 'xhk-file-chip' }, f)),
                    skill.files.length > 24 ? h('span', { className: 'xhk-file-chip' }, `+${skill.files.length - 24}`) : null,
                  ),
                )
                : null,

              skill && skill.readonly
                ? h('div', { className: 'xhk-readonly-tip' }, '内置技能存放在仓库只读目录，不支持直接修改或删除；你可以一键启停，或新建同名自定义技能进行覆盖定制。')
                : null,

              h(
                'div',
                { className: 'xhk-editor-section' },
                h(
                  'div',
                  { className: 'xhk-editor-label-row' },
                  h('span', { className: 'xhk-editor-label' }, 'SKILL.md 内容'),
                  skill && !skill.readonly
                    ? h('span', { className: 'xhk-editor-hint' }, isDirty ? '有未保存的修改' : '支持直接编辑 YAML frontmatter 与指令正文')
                    : null,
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
                        h('span', { className: 'xhk-confirm-text' }, `确认彻底删除「${skill.name}」？`),
                        h('button', { type: 'button', className: 'xhk-btn xhk-btn-sm', onClick: () => setConfirmDelete(false) }, '取消'),
                        h('button', {
                          type: 'button',
                          className: 'xhk-btn xhk-btn-sm xhk-btn-danger-solid',
                          disabled: deleting,
                          onClick: handleDelete,
                        }, deleting ? '删除中...' : '确认删除'),
                      )
                      : h('button', {
                        type: 'button',
                        className: 'xhk-btn xhk-btn-danger',
                        onClick: () => setConfirmDelete(true),
                      }, '删除技能')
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
                  }, saving ? '保存中...' : '保存并实时生效')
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
          setError('请填写简短清晰的技能描述（供 AI 识别触发场景与 / 菜单提示）')
          return
        }
        setSubmitting(true)
        setError('')
        try {
          let customContent = ''
          if (bodyText.trim()) {
            const fm = [
              '---',
              `name: ${cleanName}`,
              `description: ${cleanDesc}`,
              ...(manualOnly ? ['disable-model-invocation: true'] : []),
              '---',
              '',
              bodyText.trim(),
              '',
            ].join('\n')
            customContent = fm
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
            h('h3', { className: 'xhk-drawer-title' }, '新建自定义技能'),
            h('button', { type: 'button', className: 'xhk-icon-close', onClick: onClose }, '×'),
          ),
          h(
            'div',
            { className: 'xhk-modal-body' },
            error ? h('div', { className: 'xhk-banner is-err' }, error) : null,

            h(
              'div',
              { className: 'xhk-field' },
              h('label', { className: 'xhk-field-label' }, '技能标识（name，用于 / 调用）'),
              h('input', {
                type: 'text',
                className: 'xhk-input',
                placeholder: '例如：item-balance-audit（小写字母、数字、连字符）',
                value: skillName,
                autoFocus: true,
                onChange: (e) => setSkillName(e.target.value),
              }),
            ),

            h(
              'div',
              { className: 'xhk-field' },
              h('label', { className: 'xhk-field-label' }, '技能简介（description）'),
              h('input', {
                type: 'text',
                className: 'xhk-input',
                placeholder: '例如：检查道具配置表价格、叠加上限与品质字段一致性',
                value: description,
                onChange: (e) => setDescription(e.target.value),
              }),
            ),

            h(
              'label',
              { className: 'xhk-checkbox-row' },
              h('input', {
                type: 'checkbox',
                checked: manualOnly,
                onChange: (e) => setManualOnly(e.target.checked),
              }),
              h('span', null, '仅允许通过聊天框 / 手动触发（关闭 AI 自动路由调用）'),
            ),

            h(
              'div',
              { className: 'xhk-field' },
              h('label', { className: 'xhk-field-label' }, '技能指令正文（可选，留空自动生成模板）'),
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
            h('span', { className: 'xhk-footer-note' }, '将保存在本地用户技能目录，创建后立即可用'),
            h(
              'div',
              { className: 'xhk-drawer-footer-right' },
              h('button', { type: 'button', className: 'xhk-btn', onClick: onClose }, '取消'),
              h('button', {
                type: 'submit',
                className: 'xhk-btn xhk-btn-primary',
                disabled: submitting,
              }, submitting ? '创建中...' : '创建并启用'),
            ),
          ),
        ),
      )
    }

    // ─── Main Panel Page ─────────────────────────────────────────────────────

    function createSkillManagerPage(store) {
      return function SkillManagerPage() {
        const snap = useSkillsStore(store)
        const [query, setQuery] = useState('')
        const [filter, setFilter] = useState('all') // 'all' | 'enabled' | 'disabled' | 'warning'
        const [selectedId, setSelectedId] = useState('')
        const [createOpen, setCreateOpen] = useState(false)
        const [busyId, setBusyId] = useState('')
        const [importing, setImporting] = useState(false)
        const [pendingOverwrite, setPendingOverwrite] = useState(null) // { fileName, dataBase64, skillName }
        const [feedback, setFeedback] = useState({ kind: '', text: '' })
        const fileInputRef = useRef(null)

        const showFeedback = useCallback((kind, text) => {
          setFeedback({ kind, text })
        }, [])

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
            showFeedback(
              'ok',
              nextEnabled
                ? `已启用「${skill.name}」，聊天框 / 补全与模型目录已即时更新`
                : `已停用「${skill.name}」，已从 / 补全与模型目录移除`,
            )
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
            showFeedback(
              'ok',
              manualOnly
                ? `「${skill.name}」已切换为仅 / 手动触发`
                : `「${skill.name}」已允许 AI 自动触发与 / 手动触发`,
            )
          } catch (err) {
            showFeedback('err', err instanceof Error ? err.message : String(err))
          } finally {
            setBusyId('')
          }
        }

        const handleRefresh = async () => {
          try {
            await store.mutate('refresh', {})
            showFeedback('ok', '已重新扫描技能目录并刷新模型技能缓存')
          } catch (err) {
            showFeedback('err', err instanceof Error ? err.message : String(err))
          }
        }

        const handleOpenDir = async (scope = 'user') => {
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
              ? `（含 ${res.warnings.length} 条依赖告警，可点卡片查看）`
              : ''
            showFeedback('ok', `已成功导入技能「${res.importedName}」并立即启用${warnNote}`)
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

        return h(
          'div',
          { className: 'xhk-page' },
          h(
            'div',
            { className: 'xhk-scroll' },
            h(
              'div',
              { className: 'xhk-container' },

              // ── 顶部标题与操作栏 ──
              h(
                'header',
                { className: 'xhk-head' },
                h(
                  'div',
                  { className: 'xhk-head-text' },
                  h(
                    'div',
                    { className: 'xhk-title-row' },
                    h('h1', { className: 'xhk-title' }, '技能'),
                    snap.nativeSkills && snap.nativeSkills.length > 0
                      ? h(
                        'span',
                        { className: 'xhk-native-pill', title: '由 DeepSeek Harness 系统原生提供，不受本页目录增删影响' },
                        `系统原生可用：${snap.nativeSkills.map((s) => s.name).join(' · ')}`,
                      )
                      : null,
                  ),
                  h('p', { className: 'xhk-subtitle' }, '管理虾滑内置技能与本地自定义技能；开关启停、导入或编辑后无需重启，立即同步至模型与聊天框 / 补全。'),
                ),
                h(
                  'div',
                  { className: 'xhk-head-actions' },
                  h('input', {
                    ref: fileInputRef,
                    type: 'file',
                    accept: '.zip,application/zip',
                    style: { display: 'none' },
                    onChange: handleFilePicked,
                  }),
                  h('button', {
                    type: 'button',
                    className: 'xhk-btn',
                    disabled: importing,
                    onClick: () => fileInputRef.current?.click(),
                  }, h(UploadIcon), importing ? '导入中...' : '导入 .zip'),
                  h('button', {
                    type: 'button',
                    className: 'xhk-btn xhk-btn-primary',
                    onClick: () => setCreateOpen(true),
                  }, h(PlusIcon), '新建技能'),
                  h('button', {
                    type: 'button',
                    className: 'xhk-btn',
                    title: snap.userSkillsDir || '打开本地用户技能目录',
                    onClick: () => handleOpenDir('user'),
                  }, h(FolderIcon), '打开目录'),
                  h('button', {
                    type: 'button',
                    className: 'xhk-btn xhk-btn-icon',
                    title: '重新扫描并刷新技能目录',
                    onClick: handleRefresh,
                  }, h(RefreshIcon)),
                ),
              ),

              // ── 搜索与状态筛选栏 ──
              h(
                'div',
                { className: 'xhk-toolbar' },
                h(
                  'div',
                  { className: 'xhk-search-wrap' },
                  h(SearchIcon),
                  h('input', {
                    type: 'text',
                    className: 'xhk-search-input',
                    placeholder: '搜索技能名称、简介或标签...',
                    value: query,
                    onChange: (e) => setQuery(e.target.value),
                  }),
                  query
                    ? h('button', { type: 'button', className: 'xhk-search-clear', onClick: () => setQuery('') }, '×')
                    : null,
                ),
                h(
                  'div',
                  { className: 'xhk-filter-group', role: 'tablist' },
                  [
                    { id: 'all', label: `全部 (${summary.total})` },
                    { id: 'enabled', label: `已启用 (${summary.enabled})` },
                    { id: 'disabled', label: `已停用 (${summary.disabled})` },
                    { id: 'warning', label: `有告警 (${summary.warning})` },
                  ].map((tab) =>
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
              ),

              // ── 提示条 / 覆盖确认条 ──
              snap.error ? h('div', { className: 'xhk-banner is-err' }, `加载技能列表失败：${snap.error}`) : null,
              feedback.text
                ? h(
                  'div',
                  { className: `xhk-banner ${feedback.kind === 'err' ? 'is-err' : 'is-ok'}` },
                  h('span', null, feedback.text),
                  h('button', { type: 'button', className: 'xhk-banner-close', onClick: () => setFeedback({ kind: '', text: '' }) }, '×'),
                )
                : null,

              pendingOverwrite
                ? h(
                  'div',
                  { className: 'xhk-overwrite-bar' },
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
                    }, '确认覆盖'),
                  ),
                )
                : null,

              // ── 技能卡片列表 / 空态 ──
              !snap.loaded && snap.loading
                ? h('div', { className: 'xhk-empty-card' }, '正在扫描虾滑技能目录...')
                : filteredSkills.length === 0
                  ? h(
                    'div',
                    { className: 'xhk-empty-card' },
                    h('div', { className: 'xhk-empty-title' }, snap.skills.length === 0 ? '尚未添加虾滑技能' : '没有符合条件的技能'),
                    h(
                      'p',
                      { className: 'xhk-empty-desc' },
                      snap.skills.length === 0
                        ? '你可以点击下方按钮直接新建一个自定义技能，或导入标准 SKILL.md 结构的 .zip 技能包；系统原生的 office 文档处理技能已自动就绪。'
                        : '试试清空搜索关键词或切换上方的状态筛选条件。',
                    ),
                    snap.skills.length === 0
                      ? h(
                        'div',
                        { className: 'xhk-empty-actions' },
                        h('button', { type: 'button', className: 'xhk-btn xhk-btn-primary', onClick: () => setCreateOpen(true) }, h(PlusIcon), '新建第一个技能'),
                        h('button', { type: 'button', className: 'xhk-btn', onClick: () => fileInputRef.current?.click() }, h(UploadIcon), '导入 .zip 技能包'),
                      )
                      : null,
                  )
                  : h(
                    'div',
                    { className: 'xhk-grid' },
                    filteredSkills.map((skill) => {
                      const meta = statusMeta(skill)
                      const isBusy = busyId === skill.id
                      const manualOnly = !skill.modelInvocable
                      const alertText = skill.issues?.[0] || skill.warnings?.[0] || ''

                      return h(
                        'article',
                        {
                          key: skill.id,
                          className: `xhk-card ${skill.status === 'disabled' ? 'is-muted' : ''} ${skill.status === 'invalid' ? 'is-invalid' : ''}`,
                          onClick: () => setSelectedId(skill.id),
                        },
                        h(
                          'div',
                          { className: 'xhk-card-top' },
                          h(
                            'div',
                            { className: 'xhk-card-id-wrap' },
                            h('span', { className: 'xhk-card-name', title: skill.name }, skill.name),
                            h('span', { className: 'xhk-slash-code' }, `/${skill.name}`),
                          ),
                          h(
                            'div',
                            { className: 'xhk-card-badges' },
                            h('span', { className: `xhk-origin-tag ${skill.origin === 'builtin' ? 'is-builtin' : 'is-user'}` }, skill.origin === 'builtin' ? '内置' : '自定义'),
                            h('span', { className: `xhk-status-badge ${meta.cls}` }, meta.label),
                          ),
                        ),

                        h('p', { className: 'xhk-card-desc' }, skill.description || '（未填写技能描述）'),

                        alertText
                          ? h('div', { className: `xhk-card-alert ${skill.issues?.length ? 'is-err' : 'is-warn'}`, title: alertText }, alertText)
                          : null,

                        skill.overriddenByUser
                          ? h('div', { className: 'xhk-card-alert is-info' }, '当前由同名自定义技能覆盖生效')
                          : null,

                        h(
                          'div',
                          { className: 'xhk-card-footer', onClick: (e) => e.stopPropagation() },
                          h(
                            'label',
                            {
                              className: `xhk-manual-toggle ${manualOnly ? 'is-manual' : ''}`,
                              title: manualOnly ? '仅允许通过聊天框 / 手动调用' : '允许 AI 根据场景自动触发，也支持 / 手动调用',
                            },
                            h('input', {
                              type: 'checkbox',
                              checked: manualOnly,
                              disabled: isBusy || !skill.valid,
                              onChange: (e) => handleToggleManualOnly(skill, e.target.checked),
                            }),
                            h('span', null, '仅 / 手动'),
                          ),
                          h(
                            'div',
                            { className: 'xhk-card-controls' },
                            h('button', {
                              type: 'button',
                              className: 'xhk-link-btn',
                              onClick: () => setSelectedId(skill.id),
                            }, skill.readonly ? '查看' : '编辑'),
                            h(
                              'button',
                              {
                                type: 'button',
                                role: 'switch',
                                'aria-checked': skill.enabled && skill.valid,
                                'aria-label': skill.enabled ? `停用 ${skill.name}` : `启用 ${skill.name}`,
                                className: `xhk-switch ${skill.enabled && skill.valid ? 'is-on' : ''}`,
                                disabled: isBusy || !skill.valid,
                                onClick: () => handleToggleEnabled(skill, !skill.enabled),
                              },
                              h('span', { className: 'xhk-switch-thumb' }),
                            ),
                          ),
                        ),
                      )
                    }),
                  ),

              // ── 底部路径信息条 ──
              h(
                'footer',
                { className: 'xhk-path-footer' },
                h('span', { title: snap.userSkillsDir }, `自定义目录：${snap.userSkillsDir || '%APPDATA%\\XiaHua\\skills'}`),
                h('span', { className: 'xhk-path-sep' }, '·'),
                h('span', { title: snap.builtinSkillsDir }, `内置只读目录：${snap.builtinSkillsDir || 'xiahua/skills'}`),
              ),
            ),
          ),

          selectedId
            ? h(SkillDetailDrawer, {
              skillId: selectedId,
              store,
              onClose: () => setSelectedId(''),
              onFeedback: showFeedback,
            })
            : null,

          createOpen
            ? h(CreateSkillModal, {
              store,
              onClose: () => setCreateOpen(false),
              onCreated: (createdId, createdName) => {
                setCreateOpen(false)
                showFeedback('ok', `已创建并启用技能「${createdName}」，可直接在聊天框输入 /${createdName} 调用`)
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

      // 1. 注册主区域面板（key 必须与 sidebar.panellist 的 id 一致）
      ctx.effect(() => ctx.slots.inject('main', () => ctx.slots.register({
        name: 'main',
        key: PANEL_ID,
      }, SkillManagerPage)), 'xiahua-skill-manager: main panel')

      // 2. 注册左侧边栏「技能」入口（order: 5，排在「插件」0 与「自动化任务」10 之间）
      ctx.effect(() => ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist',
        id: PANEL_ID,
        order: 5,
        label: () => '技能',
      }, SkillPanelIcon)), 'xiahua-skill-manager: sidebar entry')

      // 3. 暴露轻量桥接供外部或验收脚本跳转至技能管理页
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
.xhk-page {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  color: var(--dsw-alias-label-primary);
  font-family: var(--dsw-font-family);
  background: var(--dsw-alias-bg-base);
}
.xhk-page,
.xhk-page *,
.xhk-page *::before,
.xhk-page *::after {
  box-sizing: border-box;
}
.xhk-scroll {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 28px clamp(24px, 4vw, 48px) 48px;
}
.xhk-container {
  width: 100%;
  max-width: 960px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 18px;
}
.xhk-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}
.xhk-head-text {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  flex: 1 1 320px;
}
.xhk-title-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.xhk-title {
  margin: 0;
  font-size: 22px;
  font-weight: 600;
  line-height: 1.25;
  color: var(--dsw-alias-label-primary);
}
.xhk-native-pill {
  font-size: 11px;
  font-weight: 500;
  padding: 2px 9px;
  border-radius: 9999px;
  corner-shape: round;
  background: var(--dsw-alias-state-success-tertiary);
  color: var(--dsw-alias-state-success-primary);
}
.xhk-subtitle {
  margin: 0;
  font-size: 13px;
  line-height: 1.5;
  color: var(--dsw-alias-label-tertiary);
}
.xhk-head-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.xhk-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 33px;
  padding: 0 12px;
  border-radius: var(--dsw-radius-sm);
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-specific-input-major);
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.12s var(--ds-ease-in-out), border-color 0.12s var(--ds-ease-in-out);
}
.xhk-btn:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover);
  border-color: var(--dsw-alias-border-l3);
}
.xhk-btn:disabled {
  opacity: 0.48;
  cursor: not-allowed;
}
.xhk-btn-sm {
  height: 29px;
  padding: 0 10px;
  font-size: 12px;
}
.xhk-btn-icon {
  width: 33px;
  padding: 0;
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
}
.xhk-btn-danger:hover:not(:disabled) {
  background: var(--dsw-alias-state-error-tertiary);
  border-color: transparent;
}
.xhk-btn-danger-solid {
  background: var(--dsw-alias-state-error-primary);
  color: #ffffff;
  border-color: transparent;
}
.xhk-btn-danger-solid:hover:not(:disabled) {
  opacity: 0.92;
  background: var(--dsw-alias-state-error-primary);
}
.xhk-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.xhk-search-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1 1 260px;
  max-width: 360px;
  height: 34px;
  padding: 0 11px;
  border-radius: var(--dsw-radius-md);
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-specific-input-major);
  color: var(--dsw-alias-label-tertiary);
}
.xhk-search-wrap:focus-within {
  border-color: var(--dsw-alias-state-business-primary);
}
.xhk-search-input {
  flex: 1 1 auto;
  min-width: 0;
  border: none;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
  font-size: 12.5px;
  outline: none;
}
.xhk-search-clear {
  border: none;
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  font-size: 15px;
  cursor: pointer;
  padding: 0 2px;
}
.xhk-filter-group {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 3px;
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-specific-sidebar-fill);
  border: 0.5px solid var(--dsw-alias-border-l2);
}
.xhk-filter-tab {
  height: 27px;
  padding: 0 10px;
  border: none;
  border-radius: var(--dsw-radius-sm);
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: background 0.12s var(--ds-ease-in-out), color 0.12s var(--ds-ease-in-out);
}
.xhk-filter-tab:hover {
  color: var(--dsw-alias-label-primary);
}
.xhk-filter-tab.is-active {
  background: var(--dsw-alias-card-fill);
  color: var(--dsw-alias-label-primary);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.06);
}
.xhk-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 13px;
  border-radius: var(--dsw-radius-md);
  font-size: 12.5px;
  line-height: 1.45;
}
.xhk-banner.is-ok {
  background: var(--dsw-alias-state-success-tertiary);
  color: var(--dsw-alias-state-success-primary);
}
.xhk-banner.is-err {
  background: var(--dsw-alias-state-error-tertiary);
  color: var(--dsw-alias-state-error-primary);
}
.xhk-banner-close {
  border: none;
  background: transparent;
  color: inherit;
  font-size: 15px;
  cursor: pointer;
}
.xhk-overwrite-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 14px;
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-state-warn-tertiary);
  color: var(--dsw-alias-state-warn-label);
  font-size: 12.5px;
}
.xhk-overwrite-actions {
  display: flex;
  gap: 6px;
}
.xhk-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(290px, 1fr));
  gap: 14px;
}
.xhk-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 15px 16px 13px;
  border-radius: var(--dsw-radius-lg);
  corner-shape: superellipse(1.5);
  border: 0.5px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-card-fill);
  cursor: pointer;
  transition: border-color 0.14s var(--ds-ease-in-out), background 0.14s var(--ds-ease-in-out), transform 0.14s var(--ds-ease-in-out);
}
.xhk-card:hover {
  border-color: var(--dsw-alias-border-l3);
  background: var(--dsw-alias-card-fill-hover);
}
.xhk-card.is-muted {
  opacity: 0.72;
}
.xhk-card.is-invalid {
  border-color: var(--dsw-alias-state-error-tertiary);
}
.xhk-card-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}
.xhk-card-id-wrap {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.xhk-card-name {
  font-size: 14px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.xhk-slash-code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
  color: var(--dsw-alias-label-caption);
}
.xhk-card-badges {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
}
.xhk-origin-tag,
.xhk-status-badge {
  font-size: 10.5px;
  font-weight: 500;
  padding: 2px 7px;
  border-radius: 9999px;
  corner-shape: round;
  white-space: nowrap;
}
.xhk-origin-tag.is-builtin {
  background: var(--dsw-alias-bg-module-platform);
  color: var(--dsw-alias-label-secondary);
}
.xhk-origin-tag.is-user {
  background: var(--dsw-alias-state-business-tertiary);
  color: var(--dsw-alias-state-business-primary);
}
.xhk-status-badge.is-ok {
  background: var(--dsw-alias-state-success-tertiary);
  color: var(--dsw-alias-state-success-primary);
}
.xhk-status-badge.is-off {
  background: var(--dsw-alias-bg-module-platform);
  color: var(--dsw-alias-label-tertiary);
}
.xhk-status-badge.is-warn {
  background: var(--dsw-alias-state-warn-tertiary);
  color: var(--dsw-alias-state-warn-label);
}
.xhk-status-badge.is-err {
  background: var(--dsw-alias-state-error-tertiary);
  color: var(--dsw-alias-state-error-primary);
}
.xhk-card-desc {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--dsw-alias-label-secondary);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  min-height: 38px;
}
.xhk-card-alert {
  font-size: 11.5px;
  padding: 5px 8px;
  border-radius: var(--dsw-radius-sm);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.xhk-card-alert.is-warn {
  background: var(--dsw-alias-state-warn-tertiary);
  color: var(--dsw-alias-state-warn-label);
}
.xhk-card-alert.is-err {
  background: var(--dsw-alias-state-error-tertiary);
  color: var(--dsw-alias-state-error-primary);
}
.xhk-card-alert.is-info {
  background: var(--dsw-alias-state-business-tertiary);
  color: var(--dsw-alias-state-business-primary);
}
.xhk-card-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: 9px;
  margin-top: auto;
  border-top: 0.5px solid var(--dsw-alias-border-l1);
}
.xhk-manual-toggle {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11.5px;
  color: var(--dsw-alias-label-tertiary);
  cursor: pointer;
  user-select: none;
}
.xhk-manual-toggle.is-manual {
  color: var(--dsw-alias-state-business-primary);
  font-weight: 500;
}
.xhk-card-controls {
  display: inline-flex;
  align-items: center;
  gap: 10px;
}
.xhk-link-btn {
  border: none;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  padding: 2px 4px;
  border-radius: var(--dsw-radius-xs);
}
.xhk-link-btn:hover {
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-interactive-bg-hover);
}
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
  transition: background 0.16s var(--ds-ease-in-out);
}
.xhk-switch.is-on {
  background: var(--dsw-alias-state-business-primary);
}
.xhk-switch:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.xhk-switch-thumb {
  display: block;
  width: 15px;
  height: 15px;
  border-radius: 50%;
  corner-shape: round;
  background: #ffffff;
  transition: transform 0.16s var(--ds-ease-in-out);
}
.xhk-switch.is-on .xhk-switch-thumb {
  transform: translateX(15px);
}
.xhk-empty-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  gap: 10px;
  padding: 46px 24px;
  border-radius: var(--dsw-radius-xl);
  corner-shape: superellipse(1.5);
  border: 1px dashed var(--dsw-alias-border-l3);
  background: var(--dsw-specific-sidebar-fill);
  color: var(--dsw-alias-label-tertiary);
}
.xhk-empty-title {
  font-size: 15px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
}
.xhk-empty-desc {
  margin: 0;
  max-width: 480px;
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--dsw-alias-label-tertiary);
}
.xhk-empty-actions {
  display: flex;
  gap: 8px;
  margin-top: 6px;
}
.xhk-path-footer {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  font-size: 11px;
  color: var(--dsw-alias-label-caption);
  padding-top: 4px;
}
.xhk-path-sep {
  opacity: 0.5;
}
.xhk-overlay {
  position: fixed;
  inset: 0;
  z-index: 60;
  background: var(--dsw-alias-bg-mask-1, rgba(0, 0, 0, 0.4));
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}
.xhk-drawer {
  width: min(760px, 100%);
  max-height: min(86vh, 780px);
  display: flex;
  flex-direction: column;
  border-radius: var(--dsw-radius-xl);
  corner-shape: superellipse(1.5);
  border: 0.5px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-base);
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.22);
  overflow: hidden;
}
.xhk-modal {
  width: min(560px, 100%);
  max-height: 86vh;
  display: flex;
  flex-direction: column;
  border-radius: var(--dsw-radius-xl);
  corner-shape: superellipse(1.5);
  border: 0.5px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-base);
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.22);
  overflow: hidden;
}
.xhk-drawer-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 20px;
  border-bottom: 0.5px solid var(--dsw-alias-border-l2);
}
.xhk-drawer-title-wrap {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.xhk-drawer-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.xhk-drawer-title {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
}
.xhk-drawer-sub {
  font-size: 11.5px;
  color: var(--dsw-alias-label-caption);
  word-break: break-all;
}
.xhk-drawer-head-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}
.xhk-icon-close {
  width: 28px;
  height: 28px;
  border: none;
  border-radius: var(--dsw-radius-sm);
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
}
.xhk-icon-close:hover {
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
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 16px 20px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.xhk-diag-box {
  padding: 10px 12px;
  border-radius: var(--dsw-radius-md);
  font-size: 12px;
}
.xhk-diag-box.is-err {
  background: var(--dsw-alias-state-error-tertiary);
  color: var(--dsw-alias-state-error-primary);
}
.xhk-diag-box.is-warn {
  background: var(--dsw-alias-state-warn-tertiary);
  color: var(--dsw-alias-state-warn-label);
}
.xhk-diag-title {
  font-weight: 600;
  margin-bottom: 4px;
}
.xhk-diag-list {
  margin: 0;
  padding-left: 18px;
  line-height: 1.55;
}
.xhk-files-strip {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  flex-wrap: wrap;
}
.xhk-files-label {
  font-size: 12px;
  color: var(--dsw-alias-label-tertiary);
  padding-top: 2px;
}
.xhk-files-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.xhk-file-chip {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
  padding: 2px 7px;
  border-radius: var(--dsw-radius-xs);
  background: var(--dsw-specific-sidebar-fill);
  color: var(--dsw-alias-label-secondary);
  border: 0.5px solid var(--dsw-alias-border-l2);
}
.xhk-readonly-tip {
  padding: 8px 12px;
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-specific-sidebar-fill);
  border: 0.5px solid var(--dsw-alias-border-l2);
  font-size: 12px;
  color: var(--dsw-alias-label-secondary);
}
.xhk-editor-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
  flex: 1 1 auto;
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
  color: var(--dsw-alias-label-primary);
}
.xhk-editor-hint {
  font-size: 11.5px;
  color: var(--dsw-alias-label-tertiary);
}
.xhk-editor-textarea {
  width: 100%;
  min-height: 300px;
  padding: 12px;
  border-radius: var(--dsw-radius-md);
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-specific-input-major);
  color: var(--dsw-alias-label-primary);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 1.6;
  resize: vertical;
  outline: none;
}
.xhk-editor-textarea:focus {
  border-color: var(--dsw-alias-state-business-primary);
}
.xhk-editor-textarea.is-readonly {
  background: var(--dsw-specific-sidebar-fill);
  color: var(--dsw-alias-label-secondary);
}
.xhk-drawer-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 13px 20px;
  border-top: 0.5px solid var(--dsw-alias-border-l2);
  background: var(--dsw-specific-sidebar-fill);
}
.xhk-drawer-footer-left,
.xhk-drawer-footer-right,
.xhk-confirm-inline {
  display: flex;
  align-items: center;
  gap: 8px;
}
.xhk-confirm-text {
  font-size: 12px;
  color: var(--dsw-alias-state-error-primary);
  font-weight: 500;
}
.xhk-footer-note {
  font-size: 11.5px;
  color: var(--dsw-alias-label-caption);
}
.xhk-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.xhk-field-label {
  font-size: 12.5px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary);
}
.xhk-input {
  width: 100%;
  height: 34px;
  padding: 0 11px;
  border-radius: var(--dsw-radius-sm);
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-specific-input-major);
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
  font-size: 12.5px;
  outline: none;
}
.xhk-input:focus {
  border-color: var(--dsw-alias-state-business-primary);
}
.xhk-checkbox-row {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
  color: var(--dsw-alias-label-secondary);
  cursor: pointer;
}
.xhk-modal-textarea {
  width: 100%;
  min-height: 130px;
  padding: 10px 11px;
  border-radius: var(--dsw-radius-sm);
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-specific-input-major);
  color: var(--dsw-alias-label-primary);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 1.55;
  resize: vertical;
  outline: none;
}
.xhk-modal-textarea:focus {
  border-color: var(--dsw-alias-state-business-primary);
}
`,
      },
    },
  }),
})
