/* global window, document, fetch, EventSource */
/**
 * 虾滑 V2 原生设置插件 — DeepSeek Harness 客户端模块（./client）。
 *
 * 在 DeepSeek Harness 原生设置面板（settings.section）中注册两个一等页签：
 * 1. 「游戏项目」（order: 2）：项目环境（Profile）管理 + 项目核心目录（表格文件夹 / 项目根目录）
 * 2. 「策划表格」（order: 3）：快搜预热与索引（核心表勾选 / 开关 / 手动刷新）+ 表格简洁模式
 */
window.__ModuleLoader__.load({
  id: 'xiahua-settings',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useCallback, useMemo } = React

    const SECTION_PROJECT_ID = 'xiahua-game-project'
    const SECTION_TABLES_ID = 'xiahua-design-tables'
    const API_BASE = '/xiahua/settings'
    const ENGINES_API_BASE = '/xiahua/engines'

    const ENGINE_TYPE_OPTIONS = [
      { value: 'auto', label: '自动识别（根据项目根目录特征）' },
      { value: 'unreal', label: 'Unreal Engine (5.8 / 5.9)' },
      { value: 'unity', label: 'Unity' },
      { value: 'godot', label: 'Godot 4' },
      { value: 'cocos', label: 'Cocos Creator (3.8+)' },
      { value: 'none', label: '不绑定游戏引擎' },
    ]

    const PRESET_COLORS = [
      { hex: '#D6E4F0', name: '淡蓝（默认）' },
      { hex: '#DCFCE7', name: '淡绿' },
      { hex: '#FEF3C7', name: '淡黄' },
      { hex: '#FCE7F3', name: '淡粉' },
      { hex: '#EDE9FE', name: '淡紫' },
    ]

    const inject = ['slots']

    // ─── Icons ───────────────────────────────────────────────────────────────

    function ProjectNavIcon({ size = 16 }) {
      return h(
        'svg',
        {
          width: size, height: size, viewBox: '0 0 16 16', fill: 'none',
          stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round',
          'aria-hidden': 'true',
        },
        h('path', { d: 'M2 4.3A1.5 1.5 0 0 1 3.5 2.8h3l1.3 1.5h4.7A1.5 1.5 0 0 1 14 5.8v5.9a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.7V4.3Z' }),
        h('path', { d: 'M5.3 8.6h5.4M8 6.4v4.4' }),
      )
    }

    function TablesNavIcon({ size = 16 }) {
      return h(
        'svg',
        {
          width: size, height: size, viewBox: '0 0 16 16', fill: 'none',
          stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round',
          'aria-hidden': 'true',
        },
        h('rect', { x: '2', y: '2.3', width: '12', height: '11.4', rx: '1.8' }),
        h('path', { d: 'M2 5.9h12M2 9.8h12M6.2 5.9v7.8M10.2 5.9v7.8' }),
      )
    }

    // ─── Shared Client Store over /api/xiahua/settings ───────────────────────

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

    async function engineApiRequest(subPath, options = {}) {
      const url = subPath ? `${ENGINES_API_BASE}/${subPath}` : ENGINES_API_BASE
      const res = await fetch(url, {
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json', ...(options.headers || {}) },
        ...options,
      })
      const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }))
      if (!res.ok || data.ok === false) {
        throw new Error(data.error || `引擎接口请求失败 (${res.status})`)
      }
      return data
    }

    function createSharedSettingsStore() {
      let state = {
        loaded: false,
        loading: false,
        error: '',
        dataDir: '',
        storagePath: '',
        settings: null,
        activeProfile: null,
        engineInfo: null,
        managedWorkspaces: { profileToWorkspace: {}, workspaceToProfile: {}, managedWorkspaceIds: [] },
        dirStatus: { excelExists: false, projectExists: false, flowchartExists: false },
        tablesScan: { folder: '', exists: false, loading: false, files: [], truncated: false },
        legacy: { loaded: false, loading: false, error: '', data: null },
      }
      const listeners = new Set()
      const managedListeners = new Set()
      let managedSignature = ''

      const emit = () => {
        for (const fn of listeners) {
          try { fn(state) } catch { /* ignore */ }
        }
      }
      const emitManaged = () => {
        for (const fn of [...managedListeners]) {
          try { fn() } catch { /* ignore */ }
        }
      }
      const setState = (patch) => {
        state = { ...state, ...patch }
        emit()
      }

      const applySnapshot = (data) => {
        const nextManaged = data.managedWorkspaces && typeof data.managedWorkspaces === 'object'
          ? {
            profileToWorkspace: { ...(data.managedWorkspaces.profileToWorkspace || {}) },
            workspaceToProfile: { ...(data.managedWorkspaces.workspaceToProfile || {}) },
            managedWorkspaceIds: Array.isArray(data.managedWorkspaces.managedWorkspaceIds)
              ? [...data.managedWorkspaces.managedWorkspaceIds]
              : [],
          }
          : state.managedWorkspaces
        const nextSig = JSON.stringify(nextManaged.workspaceToProfile)
        const managedChanged = nextSig !== managedSignature
        managedSignature = nextSig

        setState({
          loaded: true,
          loading: false,
          error: '',
          dataDir: data.dataDir || state.dataDir,
          storagePath: data.storagePath || state.storagePath,
          settings: data.settings,
          activeProfile: data.activeProfile,
          engineInfo: data.engineInfo !== undefined ? data.engineInfo : state.engineInfo,
          managedWorkspaces: nextManaged,
          dirStatus: data.dirStatus || state.dirStatus,
        })
        if (managedChanged) {
          emitManaged()
        }
        try {
          window.dispatchEvent(new window.CustomEvent('xiahua:settings-changed', { detail: data.activeProfile || null }))
        } catch { /* ignore */ }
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
        applySnapshot(data)
        return data
      }

      const scanTables = async (folderOverride) => {
        const folder = folderOverride !== undefined
          ? folderOverride
          : (state.activeProfile?.excelFolder || '')
        if (!folder) {
          setState({ tablesScan: { folder: '', exists: false, loading: false, files: [], truncated: false } })
          return
        }
        setState({ tablesScan: { ...state.tablesScan, folder, loading: true } })
        try {
          const data = await apiRequest(`tables?folder=${encodeURIComponent(folder)}`)
          setState({
            tablesScan: {
              folder: data.excelFolder || folder,
              exists: Boolean(data.exists),
              loading: false,
              files: Array.isArray(data.files) ? data.files : [],
              truncated: Boolean(data.truncated),
            },
          })
        } catch {
          setState({ tablesScan: { folder, exists: false, loading: false, files: [], truncated: false } })
        }
      }

      const pickDirectory = async (title, initialPath) => {
        return apiRequest('pick-directory', {
          method: 'POST',
          body: JSON.stringify({ title, initialPath }),
        })
      }

      const refreshEngineStatus = async (projectFolderOverride, engineTypeOverride) => {
        const params = new URLSearchParams()
        if (projectFolderOverride !== undefined) params.set('projectFolder', projectFolderOverride)
        if (engineTypeOverride !== undefined) params.set('engineType', engineTypeOverride)
        const qs = params.toString()
        const data = await engineApiRequest(qs ? `status?${qs}` : 'status')
        if (data.engineInfo !== undefined) {
          setState({ engineInfo: data.engineInfo })
        }
        return data.engineInfo || null
      }

      const toggleEngineMcp = async (engineKey, enabled) => {
        const res = await engineApiRequest('toggle', {
          method: 'POST',
          body: JSON.stringify({ engineKey, enabled: Boolean(enabled) }),
        })
        await refreshEngineStatus()
        return res
      }

      const probeEngineMcp = async (engineKey) => {
        const res = await engineApiRequest('probe', {
          method: 'POST',
          body: JSON.stringify({ engineKey }),
        })
        await refreshEngineStatus()
        return res
      }

      const inspectLegacy = async () => {
        setState({ legacy: { ...state.legacy, loading: true, error: '' } })
        try {
          const res = await apiRequest('legacy/inspect')
          setState({ legacy: { loaded: true, loading: false, error: '', data: res.legacy || null } })
          return res.legacy || null
        } catch (err) {
          setState({
            legacy: {
              loaded: true,
              loading: false,
              error: err instanceof Error ? err.message : String(err),
              data: state.legacy.data,
            },
          })
          return null
        }
      }

      const importLegacy = async (options) => {
        const res = await apiRequest('legacy/import', {
          method: 'POST',
          body: JSON.stringify(options || {}),
        })
        applySnapshot(res)
        if (res.legacy) {
          setState({ legacy: { loaded: true, loading: false, error: '', data: res.legacy } })
        }
        return res
      }

      const isManagedWorkspace = (workspaceId) => {
        const id = String(workspaceId || '').trim()
        if (!id) return false
        return Object.prototype.hasOwnProperty.call(state.managedWorkspaces.workspaceToProfile, id)
      }

      const getProfileIdForWorkspace = (workspaceId) => {
        const id = String(workspaceId || '').trim()
        if (!id) return ''
        return state.managedWorkspaces.workspaceToProfile[id] || ''
      }

      const managedObservable = {
        getSnapshot: () => managedSignature,
        subscribe: (fn) => {
          managedListeners.add(fn)
          return () => { managedListeners.delete(fn) }
        },
      }

      return {
        getSnapshot: () => state,
        subscribe: (fn) => {
          listeners.add(fn)
          return () => { listeners.delete(fn) }
        },
        applySnapshot,
        isManagedWorkspace,
        getProfileIdForWorkspace,
        managedObservable,
        load,
        mutate,
        scanTables,
        pickDirectory,
        refreshEngineStatus,
        toggleEngineMcp,
        probeEngineMcp,
        inspectLegacy,
        importLegacy,
      }
    }

    function useSharedSettings(store) {
      const [snap, setSnap] = useState(() => store.getSnapshot())
      useEffect(() => {
        setSnap(store.getSnapshot())
        const unsub = store.subscribe(setSnap)
        if (!store.getSnapshot().loaded && !store.getSnapshot().loading) {
          void store.load()
        }
        return unsub
      }, [store])
      return snap
    }

    function formatTime(iso) {
      if (!iso) return '尚未刷新'
      try {
        const d = new Date(iso)
        if (Number.isNaN(d.getTime())) return iso
        const pad = (n) => String(n).padStart(2, '0')
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
      } catch {
        return iso
      }
    }

    function Switch({ checked, onChange, disabled, ariaLabel }) {
      return h(
        'button',
        {
          type: 'button',
          role: 'switch',
          'aria-checked': Boolean(checked),
          'aria-label': ariaLabel,
          disabled: Boolean(disabled),
          className: checked ? 'xhs-switch is-on' : 'xhs-switch',
          onClick: () => onChange(!checked),
        },
        h('span', { className: 'xhs-switch-thumb' }),
      )
    }

    // ─── Tab 1: 游戏项目（项目环境 Profile + 项目核心目录） ────────────────────

    function createGameProjectSection(store) {
      return function GameProjectSection() {
        const snap = useSharedSettings(store)
        const profile = snap.activeProfile
        const profiles = snap.settings?.profiles || []

        const [excelFolder, setExcelFolder] = useState('')
        const [projectFolder, setProjectFolder] = useState('')
        const [busy, setBusy] = useState(false)
        const [pickingField, setPickingField] = useState('')
        const [feedback, setFeedback] = useState({ kind: '', text: '' })
        const [engineBusy, setEngineBusy] = useState(false)
        const [probingEngine, setProbingEngine] = useState(false)
        const [probeResult, setProbeResult] = useState(null)
        const [copiedCmd, setCopiedCmd] = useState('')

        // Profile 动作子面板：'' | 'create' | 'rename' | 'overwrite' | 'delete'
        const [actionMode, setActionMode] = useState('')
        const [actionName, setActionName] = useState('')
        const [copyFromCurrent, setCopyFromCurrent] = useState(false)
        const [overwriteTargetId, setOverwriteTargetId] = useState('')
        const [optProfilesAndPrefs, setOptProfilesAndPrefs] = useState(true)
        const [optSkills, setOptSkills] = useState(false)
        const [optMemory, setOptMemory] = useState(false)
        const [importingLegacy, setImportingLegacy] = useState(false)
        const [legacyReport, setLegacyReport] = useState(null)
        const [bannerDismissed, setBannerDismissed] = useState(false)

        useEffect(() => {
          if (!snap.legacy?.loaded && !snap.legacy?.loading) {
            void store.inspectLegacy()
          }
        }, [snap.legacy?.loaded, snap.legacy?.loading])

        useEffect(() => {
          if (!profile) return
          setExcelFolder(profile.excelFolder || '')
          setProjectFolder(profile.projectFolder || '')
          setProbeResult(null)
        }, [profile?.id, profile?.updatedAt])

        const notify = useCallback((kind, text) => {
          setFeedback({ kind, text })
        }, [])

        const dirDirty = Boolean(
          profile && (
            excelFolder.trim() !== (profile.excelFolder || '')
            || projectFolder.trim() !== (profile.projectFolder || '')
          ),
        )

        const handleSwitch = async (nextId) => {
          if (!nextId || nextId === profile?.id) return
          setBusy(true)
          setActionMode('')
          try {
            const res = await store.mutate('profile/switch', { profileId: nextId })
            notify('ok', `已切换至「${res.activeProfile.name}」`)
          } catch (err) {
            notify('err', err instanceof Error ? err.message : String(err))
          } finally {
            setBusy(false)
          }
        }

        const handleCreate = async () => {
          const name = actionName.trim()
          if (!name) {
            notify('err', '请输入新环境名称')
            return
          }
          setBusy(true)
          try {
            const res = await store.mutate('profile/create', { name, copyFromCurrent })
            setActionMode('')
            setActionName('')
            notify('ok', `已新建并切换至「${res.activeProfile.name}」`)
          } catch (err) {
            notify('err', err instanceof Error ? err.message : String(err))
          } finally {
            setBusy(false)
          }
        }

        const handleRename = async () => {
          const name = actionName.trim()
          if (!name || !profile) {
            notify('err', '请输入新的环境名称')
            return
          }
          setBusy(true)
          try {
            const res = await store.mutate('profile/rename', { profileId: profile.id, name })
            setActionMode('')
            setActionName('')
            notify('ok', `已重命名为「${res.activeProfile.name}」`)
          } catch (err) {
            notify('err', err instanceof Error ? err.message : String(err))
          } finally {
            setBusy(false)
          }
        }

        const handleOverwrite = async () => {
          const targetId = overwriteTargetId || profile?.id
          if (!targetId) return
          setBusy(true)
          try {
            const res = await store.mutate('profile/overwrite', {
              targetProfileId: targetId,
              source: {
                excelFolder: excelFolder.trim(),
                projectFolder: projectFolder.trim(),
                engineType: profile?.engineType || 'auto',
                quickSearchWarmup: profile?.quickSearchWarmup,
                simpleMode: profile?.simpleMode,
              },
            })
            setActionMode('')
            notify('ok', `已将当前配置覆盖保存到「${res.activeProfile.name}」`)
          } catch (err) {
            notify('err', err instanceof Error ? err.message : String(err))
          } finally {
            setBusy(false)
          }
        }

        const handleDelete = async () => {
          if (!profile || profiles.length <= 1) return
          setBusy(true)
          try {
            const oldName = profile.name
            const res = await store.mutate('profile/delete', { profileId: profile.id })
            setActionMode('')
            notify('ok', `已删除「${oldName}」，当前环境：${res.activeProfile.name}`)
          } catch (err) {
            notify('err', err instanceof Error ? err.message : String(err))
          } finally {
            setBusy(false)
          }
        }

        const handleSaveDirs = async () => {
          if (!profile) return
          setBusy(true)
          try {
            await store.mutate('profile/save', {
              profileId: profile.id,
              patch: {
                excelFolder: excelFolder.trim(),
                projectFolder: projectFolder.trim(),
              },
            })
            void store.scanTables(excelFolder.trim())
            notify('ok', '项目核心目录已保存到本地')
          } catch (err) {
            notify('err', err instanceof Error ? err.message : String(err))
          } finally {
            setBusy(false)
          }
        }

        const handlePickDir = async (field, title, currentVal) => {
          setPickingField(field)
          try {
            const res = await store.pickDirectory(title, currentVal)
            if (res && !res.canceled && res.path) {
              if (field === 'excel') setExcelFolder(res.path)
              if (field === 'project') setProjectFolder(res.path)
            } else if (res?.error) {
              notify('err', res.error)
            }
          } catch (err) {
            notify('err', err instanceof Error ? err.message : String(err))
          } finally {
            setPickingField('')
          }
        }

        const handleEngineTypeChange = async (nextEngineType) => {
          if (!profile) return
          setEngineBusy(true)
          setProbeResult(null)
          try {
            await store.mutate('profile/save', {
              profileId: profile.id,
              patch: { engineType: nextEngineType },
            })
            await store.refreshEngineStatus()
            notify('ok', '项目游戏引擎设置已更新')
          } catch (err) {
            notify('err', err instanceof Error ? err.message : String(err))
          } finally {
            setEngineBusy(false)
          }
        }

        const handleToggleEngineMcp = async (engineKey, nextEnabled) => {
          if (!engineKey) return
          setEngineBusy(true)
          setProbeResult(null)
          try {
            await store.toggleEngineMcp(engineKey, nextEnabled)
            notify('ok', nextEnabled ? `已启用 ${engineKey} MCP 连接器` : `已停用 ${engineKey} MCP 连接器（待命）`)
          } catch (err) {
            notify('err', err instanceof Error ? err.message : String(err))
          } finally {
            setEngineBusy(false)
          }
        }

        const handleProbeEngineMcp = async (engineKey) => {
          if (!engineKey) return
          setProbingEngine(true)
          setProbeResult(null)
          try {
            const res = await store.probeEngineMcp(engineKey)
            setProbeResult({
              connected: Boolean(res?.connected),
              message: res?.message || '检测完成',
            })
          } catch (err) {
            setProbeResult({
              connected: false,
              message: err instanceof Error ? err.message : String(err),
            })
          } finally {
            setProbingEngine(false)
          }
        }

        const handleCopyCommand = async (cmd) => {
          if (!cmd) return
          try {
            if (window.navigator?.clipboard?.writeText) {
              await window.navigator.clipboard.writeText(cmd)
            } else {
              const ta = document.createElement('textarea')
              ta.value = cmd
              ta.style.position = 'fixed'
              ta.style.opacity = '0'
              document.body.appendChild(ta)
              ta.select()
              document.execCommand('copy')
              document.body.removeChild(ta)
            }
            setCopiedCmd(cmd)
            setTimeout(() => setCopiedCmd((cur) => (cur === cmd ? '' : cur)), 2000)
          } catch {
            notify('err', '复制失败，请手动选中命令复制')
          }
        }

        const handleRunLegacyImport = async (overrideOpts) => {
          const opts = overrideOpts || {
            importProfilesAndPrefs: optProfilesAndPrefs,
            importSkills: optSkills,
            importMemory: optMemory,
          }
          if (!opts.importProfilesAndPrefs && !opts.importSkills && !opts.importMemory) {
            notify('err', '请至少勾选一项要导入的内容')
            return
          }
          setImportingLegacy(true)
          try {
            const res = await store.importLegacy(opts)
            const rep = res.importReport || null
            setLegacyReport(rep)
            setBannerDismissed(true)
            const parts = []
            if (rep?.profilesImported > 0) parts.push(`新增 ${rep.profilesImported} 套环境`)
            if (rep?.profilesUpdated > 0) parts.push(`合并 ${rep.profilesUpdated} 套环境`)
            if (rep?.prefsApplied) parts.push('已应用表格偏好')
            if (rep?.recentFilesImported > 0) parts.push(`导入 ${rep.recentFilesImported} 条最近表格`)
            if (rep?.skillsImported?.length > 0) parts.push(`导入 ${rep.skillsImported.length} 个自装技能`)
            if (rep?.memoryEntriesImported > 0) parts.push(`合并 ${rep.memoryEntriesImported} 条记忆`)
            notify('ok', parts.length > 0 ? `老版数据导入完成：${parts.join('，')}` : '已完成导入检测（无新增项需要写入）')
          } catch (err) {
            notify('err', err instanceof Error ? err.message : String(err))
          } finally {
            setImportingLegacy(false)
          }
        }

        const legacyInfo = snap.legacy?.data || null
        const hasAnyConfiguredDir = profiles.some((p) => Boolean((p.excelFolder || '').trim() || (p.projectFolder || '').trim()))
        const showFirstRunLegacyPrompt = Boolean(
          legacyInfo?.detected
          && legacyInfo?.hasImportableData
          && !hasAnyConfiguredDir
          && !bannerDismissed,
        )

        const renderDirBadge = (val, existsFlag) => {
          if (!val.trim()) return h('span', { className: 'xhs-badge' }, '未配置')
          if (dirDirty) return h('span', { className: 'xhs-badge is-warn' }, '待保存')
          return existsFlag
            ? h('span', { className: 'xhs-badge is-ok' }, '目录有效')
            : h('span', { className: 'xhs-badge is-err' }, '路径不存在')
        }

        if (!profile) {
          return h(
            'div',
            { className: 'xhs-page' },
            h('div', { className: 'xhs-loading' }, snap.error ? `加载设置失败：${snap.error}` : '正在加载游戏项目设置...'),
          )
        }

        return h(
          'div',
          { className: 'xhs-page', 'data-xiahua-settings-page': SECTION_PROJECT_ID },
          h(
            'div',
            { className: 'xhs-page-header' },
            h('h2', { className: 'xhs-page-title' }, '游戏项目'),
            h('p', { className: 'xhs-page-desc' }, '管理多项目 / 多分支环境及其核心目录配置，所有数据均保存在本地，不写入 Git 仓库。'),
          ),

          feedback.text
            ? h(
              'div',
              { className: `xhs-banner ${feedback.kind === 'err' ? 'is-err' : 'is-ok'}` },
              h('span', null, feedback.text),
              h('button', { type: 'button', className: 'xhs-banner-close', onClick: () => setFeedback({ kind: '', text: '' }) }, '×'),
            )
            : null,

          showFirstRunLegacyPrompt
            ? h(
              'div',
              { className: 'xhs-legacy-callout', 'data-testid': 'xiahua-legacy-first-run-banner' },
              h(
                'div',
                { className: 'xhs-legacy-callout-body' },
                h('div', { className: 'xhs-legacy-callout-title' }, '检测到老版虾滑（xiahua-excel-lite）配置'),
                h(
                  'div',
                  { className: 'xhs-legacy-callout-desc' },
                  `当前尚未配置项目目录。可从老版目录只读导入 ${legacyInfo.profiles?.count || 0} 套项目环境、表格偏好与 ${legacyInfo.recentFiles?.count || 0} 条最近表格（自动剔除废弃耦合字段，绝不修改老版文件）。`,
                ),
              ),
              h(
                'div',
                { className: 'xhs-btn-group' },
                h('button', {
                  type: 'button',
                  className: 'xhs-btn xhs-btn-primary xhs-btn-sm',
                  disabled: importingLegacy,
                  onClick: () => handleRunLegacyImport({ importProfilesAndPrefs: true, importSkills: false, importMemory: false }),
                }, importingLegacy ? '导入中...' : '一键导入项目与偏好'),
                h('button', {
                  type: 'button',
                  className: 'xhs-btn xhs-btn-sm',
                  onClick: () => {
                    const card = document.querySelector('[data-testid="xiahua-legacy-import-card"]')
                    if (card && typeof card.scrollIntoView === 'function') {
                      card.scrollIntoView({ behavior: 'smooth', block: 'center' })
                    }
                  },
                }, '自定义勾选'),
                h('button', {
                  type: 'button',
                  className: 'xhs-banner-close',
                  title: '稍后处理',
                  onClick: () => setBannerDismissed(true),
                }, '×'),
              ),
            )
            : null,

          // ── 卡片 1：项目环境 (Profile) ──
          h(
            'section',
            { className: 'xhs-card' },
            h(
              'div',
              { className: 'xhs-card-head' },
              h('div', { className: 'xhs-card-title' }, '项目环境（Profile）'),
              h('div', { className: 'xhs-card-sub' }, `共 ${profiles.length} 套环境 · 支持新建、切换、改名、覆盖保存与删除`),
            ),

            h(
              'div',
              { className: 'xhs-profile-row' },
              h(
                'select',
                {
                  className: 'xhs-select',
                  value: profile.id,
                  disabled: busy,
                  'aria-label': '选择当前项目环境',
                  onChange: (e) => handleSwitch(e.target.value),
                },
                profiles.map((p) =>
                  h('option', { key: p.id, value: p.id }, p.name),
                ),
              ),
              h(
                'div',
                { className: 'xhs-btn-group' },
                h('button', {
                  type: 'button',
                  className: actionMode === 'create' ? 'xhs-btn is-active' : 'xhs-btn',
                  disabled: busy,
                  onClick: () => {
                    setActionMode(actionMode === 'create' ? '' : 'create')
                    setActionName('')
                    setCopyFromCurrent(false)
                  },
                }, '+ 新建'),
                h('button', {
                  type: 'button',
                  className: actionMode === 'rename' ? 'xhs-btn is-active' : 'xhs-btn',
                  disabled: busy,
                  onClick: () => {
                    setActionMode(actionMode === 'rename' ? '' : 'rename')
                    setActionName(profile.name)
                  },
                }, '改名'),
                h('button', {
                  type: 'button',
                  className: actionMode === 'overwrite' ? 'xhs-btn is-active' : 'xhs-btn',
                  disabled: busy,
                  onClick: () => {
                    setActionMode(actionMode === 'overwrite' ? '' : 'overwrite')
                    setOverwriteTargetId(profile.id)
                  },
                }, '覆盖'),
                h('button', {
                  type: 'button',
                  className: actionMode === 'delete' ? 'xhs-btn xhs-btn-danger is-active' : 'xhs-btn xhs-btn-danger',
                  disabled: busy || profiles.length <= 1,
                  title: profiles.length <= 1 ? '至少保留 1 套项目环境' : '删除当前项目环境',
                  onClick: () => setActionMode(actionMode === 'delete' ? '' : 'delete'),
                }, '删除'),
              ),
            ),

            // 内联操作条：新建
            actionMode === 'create'
              ? h(
                'div',
                { className: 'xhs-inline-panel' },
                h('input', {
                  type: 'text',
                  className: 'xhs-input',
                  placeholder: '输入新环境名称（例如：主线分支 / 海外服 / 新项目）',
                  value: actionName,
                  maxLength: 60,
                  onChange: (e) => setActionName(e.target.value),
                  onKeyDown: (e) => { if (e.key === 'Enter') handleCreate() },
                }),
                h(
                  'label',
                  { className: 'xhs-checkbox-label' },
                  h('input', {
                    type: 'checkbox',
                    checked: copyFromCurrent,
                    onChange: (e) => setCopyFromCurrent(e.target.checked),
                  }),
                  h('span', null, `复制「${profile.name}」的目录与核心表清单`),
                ),
                h(
                  'div',
                  { className: 'xhs-inline-actions' },
                  h('button', { type: 'button', className: 'xhs-btn', onClick: () => setActionMode('') }, '取消'),
                  h('button', { type: 'button', className: 'xhs-btn xhs-btn-primary', disabled: busy, onClick: handleCreate }, '确认新建'),
                ),
              )
              : null,

            // 内联操作条：改名
            actionMode === 'rename'
              ? h(
                'div',
                { className: 'xhs-inline-panel' },
                h('input', {
                  type: 'text',
                  className: 'xhs-input',
                  placeholder: '输入新的环境名称',
                  value: actionName,
                  maxLength: 60,
                  onChange: (e) => setActionName(e.target.value),
                  onKeyDown: (e) => { if (e.key === 'Enter') handleRename() },
                }),
                h(
                  'div',
                  { className: 'xhs-inline-actions' },
                  h('button', { type: 'button', className: 'xhs-btn', onClick: () => setActionMode('') }, '取消'),
                  h('button', { type: 'button', className: 'xhs-btn xhs-btn-primary', disabled: busy, onClick: handleRename }, '保存名称'),
                ),
              )
              : null,

            // 内联操作条：覆盖保存
            actionMode === 'overwrite'
              ? h(
                'div',
                { className: 'xhs-inline-panel' },
                h('div', { className: 'xhs-inline-tip' }, '将下方当前的目录与表格配置覆盖写入指定环境：'),
                h(
                  'select',
                  {
                    className: 'xhs-select',
                    value: overwriteTargetId || profile.id,
                    onChange: (e) => setOverwriteTargetId(e.target.value),
                  },
                  profiles.map((p) =>
                    h('option', { key: p.id, value: p.id }, `${p.name}${p.id === profile.id ? '（当前）' : ''}`),
                  ),
                ),
                h(
                  'div',
                  { className: 'xhs-inline-actions' },
                  h('button', { type: 'button', className: 'xhs-btn', onClick: () => setActionMode('') }, '取消'),
                  h('button', { type: 'button', className: 'xhs-btn xhs-btn-primary', disabled: busy, onClick: handleOverwrite }, '确认覆盖保存'),
                ),
              )
              : null,

            // 内联操作条：删除确认
            actionMode === 'delete'
              ? h(
                'div',
                { className: 'xhs-inline-panel is-danger' },
                h('div', { className: 'xhs-inline-tip' }, `确认删除项目环境「${profile.name}」？此操作仅移除该环境配置，不会删除磁盘上的表格文件。`),
                h(
                  'div',
                  { className: 'xhs-inline-actions' },
                  h('button', { type: 'button', className: 'xhs-btn', onClick: () => setActionMode('') }, '取消'),
                  h('button', { type: 'button', className: 'xhs-btn xhs-btn-danger-solid', disabled: busy, onClick: handleDelete }, '确认删除'),
                ),
              )
              : null,

            h('div', { className: 'xhs-storage-note', title: snap.storagePath }, `本地持久化文件：${snap.storagePath || '%APPDATA%\\XiaHua\\xiahua-settings.json'}（位于系统用户数据目录，升级安装包不丢失）`),
          ),

          // ── 卡片 2：项目核心目录 ──
          h(
            'section',
            { className: 'xhs-card' },
            h(
              'div',
              { className: 'xhs-card-head' },
              h('div', { className: 'xhs-card-title' }, '项目核心目录'),
              h('div', { className: 'xhs-card-sub' }, `当前正在编辑「${profile.name}」绑定的目录，所有路径完全自由配置，不写死特定项目`),
            ),

            // 表格文件夹（核心）
            h(
              'div',
              { className: 'xhs-field' },
              h(
                'div',
                { className: 'xhs-field-label-row' },
                h('label', { className: 'xhs-field-label' }, '表格文件夹', h('span', { className: 'xhs-required-tag' }, '核心')),
                renderDirBadge(excelFolder, snap.dirStatus?.excelExists),
              ),
              h(
                'div',
                { className: 'xhs-path-row' },
                h('input', {
                  type: 'text',
                  className: 'xhs-input',
                  placeholder: '例如：D:\\Projects\\MyGame\\Config\\Tables',
                  value: excelFolder,
                  onChange: (e) => setExcelFolder(e.target.value),
                }),
                h('button', {
                  type: 'button',
                  className: 'xhs-btn',
                  disabled: Boolean(pickingField),
                  onClick: () => handlePickDir('excel', '选择策划表格文件夹（核心）', excelFolder),
                }, pickingField === 'excel' ? '选择中...' : '浏览...'),
              ),
            ),

            // 项目根目录（可选）
            h(
              'div',
              { className: 'xhs-field' },
              h(
                'div',
                { className: 'xhs-field-label-row' },
                h('label', { className: 'xhs-field-label' }, '项目根目录', h('span', { className: 'xhs-opt-tag' }, '可选')),
                renderDirBadge(projectFolder, snap.dirStatus?.projectExists),
              ),
              h(
                'div',
                { className: 'xhs-path-row' },
                h('input', {
                  type: 'text',
                  className: 'xhs-input',
                  placeholder: '例如：D:\\Projects\\MyGame（供 Agent 理解项目上下文）',
                  value: projectFolder,
                  onChange: (e) => setProjectFolder(e.target.value),
                }),
                h('button', {
                  type: 'button',
                  className: 'xhs-btn',
                  disabled: Boolean(pickingField),
                  onClick: () => handlePickDir('project', '选择项目根目录（可选）', projectFolder),
                }, pickingField === 'project' ? '选择中...' : '浏览...'),
              ),
            ),

            h(
              'div',
              { className: 'xhs-card-footer' },
              h('span', { className: 'xhs-footer-hint' }, dirDirty ? '有未保存的目录修改' : '已与本地配置同步'),
              h(
                'div',
                { className: 'xhs-btn-group' },
                dirDirty
                  ? h('button', {
                    type: 'button',
                    className: 'xhs-btn',
                    onClick: () => {
                      setExcelFolder(profile.excelFolder || '')
                      setProjectFolder(profile.projectFolder || '')
                    },
                  }, '还原')
                  : null,
                h('button', {
                  type: 'button',
                  className: 'xhs-btn xhs-btn-primary',
                  disabled: busy || !dirDirty,
                  onClick: handleSaveDirs,
                }, '保存目录配置'),
              ),
            ),
          ),

          // ── 卡片 3：游戏引擎与 MCP 连接 ──
          (() => {
            const eng = snap.engineInfo
            const engineTypeVal = profile.engineType || 'auto'
            const activeMcp = eng?.mcp || null
            const detection = eng?.detection || null
            const effectiveKey = eng?.effectiveEngine || 'none'
            const isAuto = engineTypeVal === 'auto'

            let headerBadgeText = '未绑定引擎'
            let headerBadgeCls = 'xhs-badge'
            if (effectiveKey !== 'none' && activeMcp) {
              const verText = detection && detection.detectedEngine === effectiveKey && detection.version
                ? ` ${detection.version}`
                : ''
              headerBadgeText = `${isAuto ? '自动识别' : '手动指定'}：${activeMcp.shortName}${verText}`
              headerBadgeCls = 'xhs-badge is-ok'
            } else if (isAuto && profile.projectFolder) {
              headerBadgeText = '未检测到引擎特征'
              headerBadgeCls = 'xhs-badge is-warn'
            }

            const connBadgeCls = !activeMcp
              ? 'xhs-badge'
              : activeMcp.connectionState === 'connected'
                ? 'xhs-badge is-ok'
                : activeMcp.connectionState === 'failed'
                  ? 'xhs-badge is-err'
                  : activeMcp.connectionState === 'connecting'
                    ? 'xhs-badge is-warn'
                    : 'xhs-badge'

            return h(
              'section',
              { className: 'xhs-card', 'data-testid': 'xiahua-engine-mcp-card' },
              h(
                'div',
                { className: 'xhs-card-head-row' },
                h(
                  'div',
                  { className: 'xhs-card-head' },
                  h(
                    'div',
                    { className: 'xhs-card-title-row' },
                    h('div', { className: 'xhs-card-title' }, '游戏引擎与 MCP 连接'),
                    h('span', { className: headerBadgeCls, 'data-testid': 'xiahua-engine-detected-badge' }, headerBadgeText),
                  ),
                  h(
                    'div',
                    { className: 'xhs-card-sub' },
                    '自动识别项目根目录引擎特征（UE / Unity / Godot 4 / Cocos Creator），按需联动「插件 → 连接器」中的预置引擎 MCP 服务（on-demand 按需加载）',
                  ),
                ),
                h('button', {
                  type: 'button',
                  className: 'xhs-btn xhs-btn-sm',
                  disabled: engineBusy || probingEngine,
                  onClick: () => void store.refreshEngineStatus(),
                }, '刷新状态'),
              ),

              h(
                'div',
                { className: 'xhs-field' },
                h(
                  'div',
                  { className: 'xhs-field-label-row' },
                  h('label', { className: 'xhs-field-label' }, '项目游戏引擎'),
                  detection?.markerFile
                    ? h('span', { className: 'xhs-footer-hint' }, `探测依据：${detection.markerFile}`)
                    : null,
                ),
                h(
                  'select',
                  {
                    className: 'xhs-select',
                    'data-testid': 'xiahua-engine-select',
                    value: engineTypeVal,
                    disabled: busy || engineBusy,
                    'aria-label': '选择项目游戏引擎类型',
                    onChange: (e) => void handleEngineTypeChange(e.target.value),
                  },
                  ENGINE_TYPE_OPTIONS.map((opt) =>
                    h('option', { key: opt.value, value: opt.value }, opt.label),
                  ),
                ),
                detection?.summary
                  ? h(
                    'div',
                    { className: 'xhs-engine-detect-summary' },
                    h('span', null, `自动探测结果：${detection.summary}`),
                    detection.uprojectPlugins?.hasModelContextProtocol
                      ? h('span', { className: 'xhs-badge is-ok' }, '.uproject 已勾选 ModelContextProtocol')
                      : null,
                  )
                  : null,
              ),

              activeMcp
                ? h(
                  'div',
                  { className: 'xhs-engine-mcp-box' },
                  h(
                    'div',
                    { className: 'xhs-engine-mcp-top' },
                    h(
                      'div',
                      { className: 'xhs-engine-mcp-meta' },
                      h(
                        'div',
                        { className: 'xhs-engine-mcp-name-row' },
                        h('span', { className: 'xhs-engine-mcp-name' }, `MCP 连接器：${activeMcp.serverName}`),
                        h('span', { className: activeMcp.enabled ? 'xhs-badge is-ok' : 'xhs-badge', 'data-testid': 'xiahua-engine-switch-badge' }, activeMcp.enabled ? '开关：已开启' : '开关：已停用'),
                        h('span', { className: connBadgeCls, 'data-testid': 'xiahua-engine-conn-badge' }, activeMcp.connectionLabel),
                        h('span', { className: 'xhs-badge' }, `工具加载：${activeMcp.toolLoading}`),
                      ),
                      h('div', { className: 'xhs-engine-mcp-endpoint' }, `端点 / 命令：${activeMcp.endpoint}`),
                      activeMcp.engineKey === 'godot'
                        ? h(
                          'div',
                          { className: 'xhs-engine-mcp-endpoint' },
                          activeMcp.godotPath
                            ? `GODOT_PATH：${activeMcp.godotPath}`
                            : 'GODOT_PATH：未填写（请前往「插件 → 连接器 → godot_engine」填入本机 Godot 4 路径）',
                        )
                        : null,
                      activeMcp.connectionDetail
                        ? h('div', { className: 'xhs-engine-mcp-detail' }, activeMcp.connectionDetail)
                        : null,
                    ),
                    h(
                      'div',
                      { className: 'xhs-btn-group' },
                      h('button', {
                        type: 'button',
                        className: activeMcp.enabled ? 'xhs-btn xhs-btn-sm' : 'xhs-btn xhs-btn-primary xhs-btn-sm',
                        'data-testid': 'xiahua-engine-toggle-mcp',
                        disabled: engineBusy || probingEngine,
                        onClick: () => void handleToggleEngineMcp(activeMcp.engineKey, !activeMcp.enabled),
                      }, engineBusy ? '切换中...' : (activeMcp.enabled ? '停用 MCP' : '一键启用 MCP')),
                      h('button', {
                        type: 'button',
                        className: 'xhs-btn xhs-btn-sm',
                        'data-testid': 'xiahua-engine-probe-mcp',
                        disabled: engineBusy || probingEngine,
                        onClick: () => void handleProbeEngineMcp(activeMcp.engineKey),
                      }, probingEngine ? '检测中...' : '检测连接'),
                    ),
                  ),

                  probeResult
                    ? h(
                      'div',
                      {
                        className: `xhs-engine-probe-result ${probeResult.connected ? 'is-ok' : 'is-warn'}`,
                        'data-testid': 'xiahua-engine-probe-result',
                      },
                      probeResult.message,
                    )
                    : null,

                  h(
                    'div',
                    { className: 'xhs-engine-guide' },
                    h('div', { className: 'xhs-engine-guide-title' }, activeMcp.guideTitle),
                    h(
                      'ol',
                      { className: 'xhs-engine-guide-list' },
                      (activeMcp.guideSteps || []).map((step, idx) =>
                        h(
                          'li',
                          { key: idx, className: 'xhs-engine-guide-step' },
                          h('div', { className: 'xhs-engine-guide-step-title' }, step.title),
                          h('div', { className: 'xhs-engine-guide-step-desc' }, step.detail),
                          step.copyCommand
                            ? h(
                              'div',
                              { className: 'xhs-engine-cmd-row' },
                              h('code', { className: 'xhs-engine-cmd-code' }, step.copyCommand),
                              h('button', {
                                type: 'button',
                                className: 'xhs-btn xhs-btn-sm',
                                'data-testid': 'xiahua-engine-copy-cmd',
                                onClick: () => void handleCopyCommand(step.copyCommand),
                              }, copiedCmd === step.copyCommand ? '已复制' : '一键复制'),
                            )
                            : null,
                        ),
                      ),
                    ),
                    h('div', { className: 'xhs-engine-guide-foot' }, `配套内置策划技能：/${activeMcp.recommendedSkill} · 需修改端口或环境变量可随时前往左侧「插件 → 连接器」调整。`),
                  ),
                )
                : h(
                  'div',
                  { className: 'xhs-legacy-empty' },
                  engineTypeVal === 'none'
                    ? '当前环境已设为「不绑定游戏引擎」。如需启用引擎 MCP 联动，可在上方下拉框选择「自动识别」或手动指定引擎。'
                    : '请在上方配置有效的项目根目录（含 *.uproject、ProjectSettings/ProjectVersion.txt、project.godot 或 Cocos 工程目录）以自动识别引擎，或手动在下拉框中指定目标引擎。',
                ),
            )
          })(),

          // ── 卡片 4：从老版虾滑导入数据（只读安全导入） ──
          h(
            'section',
            { className: 'xhs-card', 'data-testid': 'xiahua-legacy-import-card' },
            h(
              'div',
              { className: 'xhs-card-head-row' },
              h(
                'div',
                { className: 'xhs-card-head' },
                h(
                  'div',
                  { className: 'xhs-card-title-row' },
                  h('div', { className: 'xhs-card-title' }, '从老版虾滑导入数据'),
                  h('span', { className: 'xhs-badge is-ok' }, '只读安全 · 不改动老版'),
                ),
                h(
                  'div',
                  { className: 'xhs-card-sub' },
                  legacyInfo?.legacyDir
                    ? `检测目录：${legacyInfo.legacyDir}`
                    : '检测 %APPDATA%\\xiahua-excel-lite 中的历史配置与资产',
                ),
              ),
              h('button', {
                type: 'button',
                className: 'xhs-btn xhs-btn-sm',
                disabled: Boolean(snap.legacy?.loading) || importingLegacy,
                onClick: () => void store.inspectLegacy(),
              }, snap.legacy?.loading ? '检测中...' : '重新检测'),
            ),

            snap.legacy?.error
              ? h('div', { className: 'xhs-inline-tip' }, `检测失败：${snap.legacy.error}`)
              : !snap.legacy?.loaded
                ? h('div', { className: 'xhs-legacy-empty' }, '正在只读检测老版虾滑配置目录...')
                : !legacyInfo?.detected
                ? h(
                  'div',
                  { className: 'xhs-legacy-empty' },
                  '未在本机检测到老版虾滑（xiahua-excel-lite）配置目录。所有新版本数据均独立保存于系统用户数据目录，升级安装包不会丢失。',
                )
                : h(
                  'div',
                  { className: 'xhs-legacy-body' },
                  h(
                    'div',
                    { className: 'xhs-legacy-options' },
                    // 选项 1：项目环境与表格偏好（默认勾选）
                    h(
                      'label',
                      { className: 'xhs-legacy-option' },
                      h('input', {
                        type: 'checkbox',
                        checked: optProfilesAndPrefs,
                        disabled: importingLegacy,
                        onChange: (e) => setOptProfilesAndPrefs(e.target.checked),
                      }),
                      h(
                        'div',
                        { className: 'xhs-legacy-option-text' },
                        h(
                          'div',
                          { className: 'xhs-legacy-option-title' },
                          '项目环境与表格偏好',
                          h('span', { className: 'xhs-required-tag' }, '推荐默认'),
                        ),
                        h(
                          'div',
                          { className: 'xhs-legacy-option-desc' },
                          `检测到 ${legacyInfo.profiles?.count || 0} 套项目环境`
                          + (legacyInfo.profiles?.names?.length ? `（${legacyInfo.profiles.names.slice(0, 4).join('、')}${legacyInfo.profiles.names.length > 4 ? ' 等' : ''}）` : '')
                          + ` · 使用者：${legacyInfo.tablePrefs?.userName || '未设置'}`
                          + ` · 只看自己清单 ${legacyInfo.tablePrefs?.autoOnlyMineCount || 0} 项`
                          + ` · 快搜预热 ${legacyInfo.tablePrefs?.warmupCount || 0} 项`
                          + ` · 最近表格 ${legacyInfo.recentFiles?.count || 0} 条`,
                        ),
                        legacyInfo.strippedLegacyFields?.length
                          ? h(
                            'div',
                            { className: 'xhs-legacy-option-note' },
                            `导入时将自动剔除老版废弃/项目耦合字段：${legacyInfo.strippedLegacyFields.join('、')}`,
                          )
                          : null,
                      ),
                    ),

                    // 选项 2：用户自装 Skill（可选勾选）
                    h(
                      'label',
                      { className: 'xhs-legacy-option' },
                      h('input', {
                        type: 'checkbox',
                        checked: optSkills,
                        disabled: importingLegacy || (legacyInfo.skills?.count || 0) === 0,
                        onChange: (e) => setOptSkills(e.target.checked),
                      }),
                      h(
                        'div',
                        { className: 'xhs-legacy-option-text' },
                        h(
                          'div',
                          { className: 'xhs-legacy-option-title' },
                          '用户自装 Skill',
                          h('span', { className: 'xhs-opt-tag' }, '可选'),
                        ),
                        h(
                          'div',
                          { className: 'xhs-legacy-option-desc' },
                          (legacyInfo.skills?.count || 0) > 0
                            ? `检测到 ${legacyInfo.skills.count} 个有效自装技能（${legacyInfo.skills.validNames.slice(0, 5).join('、')}${legacyInfo.skills.validNames.length > 5 ? ' 等' : ''}），将安全校验后拷入新版用户技能目录，自动跳过老版内置 innerskill。`
                            : '老版 skills 目录中未检测到可导入的用户自定义技能（已自动跳过老版内置 innerskill）。',
                        ),
                        legacyInfo.skills?.invalidNames?.length
                          ? h(
                            'div',
                            { className: 'xhs-legacy-option-note' },
                            `已自动忽略 ${legacyInfo.skills.invalidNames.length} 个格式不完整目录：${legacyInfo.skills.invalidNames.join('、')}`,
                          )
                          : null,
                      ),
                    ),

                    // 选项 3：历史长期记忆（默认不勾）
                    h(
                      'label',
                      { className: 'xhs-legacy-option' },
                      h('input', {
                        type: 'checkbox',
                        checked: optMemory,
                        disabled: importingLegacy || (legacyInfo.memory?.entryCount || 0) === 0,
                        onChange: (e) => setOptMemory(e.target.checked),
                      }),
                      h(
                        'div',
                        { className: 'xhs-legacy-option-text' },
                        h(
                          'div',
                          { className: 'xhs-legacy-option-title' },
                          '历史长期记忆',
                          h('span', { className: 'xhs-opt-tag' }, '默认不勾选'),
                        ),
                        h(
                          'div',
                          { className: 'xhs-legacy-option-desc' },
                          (legacyInfo.memory?.entryCount || 0) > 0
                            ? `检测到 ${legacyInfo.memory.fileCount} 个记忆文件（约 ${legacyInfo.memory.entryCount} 条记录，将归类合并至 ${legacyInfo.memory.categories.join(' / ')}）。默认不勾选以防混入旧项目数据，请按需勾选。`
                            : '老版 memory 目录中未检测到可导入的个人偏好或经验记录。',
                        ),
                      ),
                    ),
                  ),

                  legacyReport
                    ? h(
                      'div',
                      { className: 'xhs-legacy-report', 'data-testid': 'xiahua-legacy-import-report' },
                      h('div', { className: 'xhs-legacy-report-title' }, '最近一次导入结果'),
                      h(
                        'div',
                        { className: 'xhs-legacy-report-line' },
                        `环境：新增 ${legacyReport.profilesImported} / 合并 ${legacyReport.profilesUpdated}`
                        + ` · 表格偏好：${legacyReport.prefsApplied ? '已应用' : '未变更'}`
                        + ` · 最近表格：+${legacyReport.recentFilesImported}`
                        + ` · 自装 Skill：+${legacyReport.skillsImported?.length || 0}`
                        + (legacyReport.skillsSkipped?.length ? `（跳过同名 ${legacyReport.skillsSkipped.length}）` : '')
                        + ` · 长期记忆：+${legacyReport.memoryEntriesImported || 0} 条`,
                      ),
                      legacyReport.strippedLegacyFields?.length
                        ? h(
                          'div',
                          { className: 'xhs-legacy-option-note' },
                          `已安全过滤废弃字段：${legacyReport.strippedLegacyFields.join('、')}`,
                        )
                        : null,
                    )
                    : null,

                  h(
                    'div',
                    { className: 'xhs-card-footer' },
                    h(
                      'span',
                      { className: 'xhs-footer-hint' },
                      legacyInfo.hasImportableData
                        ? '导入完成后将自动同步左侧项目工作区，并保持老版目录完全原样。'
                        : '老版配置文件中暂无可迁移项目或偏好数据。',
                    ),
                    h('button', {
                      type: 'button',
                      className: 'xhs-btn xhs-btn-primary',
                      'data-testid': 'xiahua-legacy-import-btn',
                      disabled: importingLegacy || !legacyInfo.hasImportableData || (!optProfilesAndPrefs && !optSkills && !optMemory),
                      onClick: () => handleRunLegacyImport(),
                    }, importingLegacy ? '正在导入...' : '开始导入所选项'),
                  ),
                ),
          ),
        )
      }
    }

    // ─── Tab 2: 策划表格（快搜预热与索引 + 表格简洁模式） ─────────────────────

    function createDesignTablesSection(store) {
      return function DesignTablesSection() {
        const snap = useSharedSettings(store)
        const profile = snap.activeProfile
        const tablesScan = snap.tablesScan

        // 快搜预热状态
        const [warmupEnabled, setWarmupEnabled] = useState(true)
        const [warmupSelected, setWarmupSelected] = useState([])
        const [warmupSearch, setWarmupSearch] = useState('')
        const [manualWarmupFile, setManualWarmupFile] = useState('')
        const [refreshingIndex, setRefreshingIndex] = useState(false)

        // 表格简洁模式状态
        const [userName, setUserName] = useState('')
        const [autoOnlyMineFiles, setAutoOnlyMineFiles] = useState([])
        const [manualOnlyMineFile, setManualOnlyMineFile] = useState('')
        const [presetColor, setPresetColor] = useState('#D6E4F0')
        const [firstHeaderRowHeight, setFirstHeaderRowHeight] = useState(130)
        const [compactHeaderRowHeight, setCompactHeaderRowHeight] = useState(20)
        const [ignoredSheetKeywords, setIgnoredSheetKeywords] = useState(['readme', '说明'])
        const [newKeyword, setNewKeyword] = useState('')
        const [disableResize, setDisableResize] = useState(true)

        const [saving, setSaving] = useState(false)
        const [feedback, setFeedback] = useState({ kind: '', text: '' })

        useEffect(() => {
          if (!profile) return
          const w = profile.quickSearchWarmup || {}
          const s = profile.simpleMode || {}
          setWarmupEnabled(w.enabled !== false)
          setWarmupSelected(Array.isArray(w.selectedFiles) ? w.selectedFiles : [])
          setUserName(s.userName || '')
          setAutoOnlyMineFiles(Array.isArray(s.autoOnlyMineFiles) ? s.autoOnlyMineFiles : [])
          setPresetColor(s.presetColor || '#D6E4F0')
          setFirstHeaderRowHeight(Number(s.firstHeaderRowHeight) || 130)
          setCompactHeaderRowHeight(Number(s.compactHeaderRowHeight) || 20)
          setIgnoredSheetKeywords(Array.isArray(s.ignoredSheetKeywords) ? s.ignoredSheetKeywords : ['readme', '说明'])
          setDisableResize(s.disableResize !== false)
        }, [profile?.id, profile?.updatedAt])

        // 自动扫描当前活跃环境的表格目录以填充勾选清单
        useEffect(() => {
          if (!profile) return
          if (tablesScan.folder !== (profile.excelFolder || '') && !tablesScan.loading) {
            void store.scanTables(profile.excelFolder || '')
          }
        }, [profile?.id, profile?.excelFolder])

        const allCandidateFiles = useMemo(() => {
          const map = new Map()
          for (const f of tablesScan.files || []) {
            map.set(f.relPath, f)
          }
          for (const rel of warmupSelected) {
            if (!map.has(rel)) {
              const slash = rel.lastIndexOf('/')
              const name = slash >= 0 ? rel.slice(slash + 1) : rel
              const dot = name.lastIndexOf('.')
              map.set(rel, { name, relPath: rel, ext: dot >= 0 ? name.slice(dot + 1).toUpperCase() : 'TBL', manual: true })
            }
          }
          return [...map.values()].sort((a, b) => a.relPath.localeCompare(b.relPath, 'zh-CN', { numeric: true }))
        }, [tablesScan.files, warmupSelected])

        const filteredCandidates = useMemo(() => {
          const q = warmupSearch.trim().toLowerCase()
          if (!q) return allCandidateFiles
          return allCandidateFiles.filter((f) => f.relPath.toLowerCase().includes(q) || f.name.toLowerCase().includes(q))
        }, [allCandidateFiles, warmupSearch])

        const warmupSelectedSet = useMemo(() => new Set(warmupSelected), [warmupSelected])

        const toggleWarmupFile = (relPath) => {
          setWarmupSelected((prev) =>
            prev.includes(relPath) ? prev.filter((item) => item !== relPath) : [...prev, relPath],
          )
        }

        const addManualWarmup = () => {
          const cleaned = manualWarmupFile.trim().replace(/\\/g, '/').replace(/^\/+/, '')
          if (!cleaned) return
          setWarmupSelected((prev) => (prev.includes(cleaned) ? prev : [...prev, cleaned]))
          setManualWarmupFile('')
        }

        const addKeyword = () => {
          const kw = newKeyword.trim()
          if (!kw) return
          setIgnoredSheetKeywords((prev) => (prev.includes(kw) ? prev : [...prev, kw]))
          setNewKeyword('')
        }

        const addOnlyMineFile = (filePath) => {
          const cleaned = String(filePath || '').trim().replace(/\\/g, '/').replace(/^\/+/, '')
          if (!cleaned) return
          setAutoOnlyMineFiles((prev) => (prev.includes(cleaned) ? prev : [...prev, cleaned]))
          setManualOnlyMineFile('')
        }

        const saveAllTableSettings = async () => {
          if (!profile) return
          setSaving(true)
          try {
            await store.mutate('profile/save', {
              profileId: profile.id,
              patch: {
                quickSearchWarmup: {
                  enabled: warmupEnabled,
                  selectedFiles: warmupSelected,
                },
                simpleMode: {
                  userName: userName.trim(),
                  autoOnlyMineFiles,
                  presetColor,
                  firstHeaderRowHeight: Math.max(40, Number(firstHeaderRowHeight) || 130),
                  compactHeaderRowHeight: Math.max(16, Number(compactHeaderRowHeight) || 20),
                  ignoredSheetKeywords,
                  disableResize,
                },
              },
            })
            setFeedback({ kind: 'ok', text: `已保存「${profile.name}」的策划表格设置` })
          } catch (err) {
            setFeedback({ kind: 'err', text: err instanceof Error ? err.message : String(err) })
          } finally {
            setSaving(false)
          }
        }

        const handleRefreshIndex = async () => {
          if (!profile) return
          setRefreshingIndex(true)
          try {
            // 先落盘当前勾选再刷新索引统计
            await store.mutate('profile/save', {
              profileId: profile.id,
              patch: { quickSearchWarmup: { enabled: warmupEnabled, selectedFiles: warmupSelected } },
            })
            const res = await store.mutate('index/refresh', {})
            void store.scanTables(profile.excelFolder || '')
            const r = res.refreshResult
            if (!r?.exists) {
              setFeedback({ kind: 'err', text: '当前环境尚未配置有效的「表格文件夹」，请先到「游戏项目」页签设置' })
            } else {
              setFeedback({
                kind: 'ok',
                text: `索引已刷新：已校验 ${r.indexedCount} 张核心表（目录共发现 ${r.totalTables} 张表）`,
              })
            }
          } catch (err) {
            setFeedback({ kind: 'err', text: err instanceof Error ? err.message : String(err) })
          } finally {
            setRefreshingIndex(false)
          }
        }

        if (!profile) {
          return h(
            'div',
            { className: 'xhs-page' },
            h('div', { className: 'xhs-loading' }, snap.error ? `加载设置失败：${snap.error}` : '正在加载策划表格设置...'),
          )
        }

        const warmupMeta = profile.quickSearchWarmup || {}

        return h(
          'div',
          { className: 'xhs-page', 'data-xiahua-settings-page': SECTION_TABLES_ID },
          h(
            'div',
            { className: 'xhs-page-header' },
            h('h2', { className: 'xhs-page-title' }, '策划表格'),
            h('p', { className: 'xhs-page-desc' }, `当前项目环境：「${profile.name}」 · 配置快搜预热索引与表格简洁浏览习惯`),
          ),

          feedback.text
            ? h(
              'div',
              { className: `xhs-banner ${feedback.kind === 'err' ? 'is-err' : 'is-ok'}` },
              h('span', null, feedback.text),
              h('button', { type: 'button', className: 'xhs-banner-close', onClick: () => setFeedback({ kind: '', text: '' }) }, '×'),
            )
            : null,

          // ── 卡片 1：快搜预热与索引 ──
          h(
            'section',
            { className: 'xhs-card' },
            h(
              'div',
              { className: 'xhs-row-between' },
              h(
                'div',
                null,
                h('div', { className: 'xhs-card-title' }, '快搜预热与索引'),
                h('div', { className: 'xhs-card-sub' }, '勾选需后台预建单元格级持久化索引的核心表，支持开关控制与手动刷新索引'),
              ),
              h(Switch, {
                checked: warmupEnabled,
                onChange: setWarmupEnabled,
                ariaLabel: '开启快搜预热索引',
              }),
            ),

            h(
              'div',
              { className: 'xhs-index-status-bar' },
              h(
                'span',
                { className: 'xhs-index-status-text' },
                warmupMeta.lastRefreshedAt
                  ? `上次刷新：${formatTime(warmupMeta.lastRefreshedAt)} · 已校验 ${warmupMeta.lastIndexedCount || 0} 张（目录共 ${warmupMeta.lastTotalTables || 0} 张）`
                  : (profile.excelFolder ? `已绑定目录：${profile.excelFolder}` : '尚未配置表格文件夹（可在「游戏项目」页签绑定）'),
              ),
              h('button', {
                type: 'button',
                className: 'xhs-btn',
                disabled: refreshingIndex || saving,
                onClick: handleRefreshIndex,
              }, refreshingIndex ? '刷新中...' : '手动刷新索引'),
            ),

            h(
              'div',
              { className: 'xhs-checklist-toolbar' },
              h('input', {
                type: 'text',
                className: 'xhs-input xhs-input-sm',
                placeholder: '筛选核心表...',
                value: warmupSearch,
                onChange: (e) => setWarmupSearch(e.target.value),
              }),
              h('span', { className: 'xhs-count-pill' }, `已勾选 ${warmupSelected.length} 张`),
              h('button', {
                type: 'button',
                className: 'xhs-btn xhs-btn-sm',
                disabled: filteredCandidates.length === 0,
                onClick: () => {
                  const merged = new Set(warmupSelected)
                  for (const f of filteredCandidates) merged.add(f.relPath)
                  setWarmupSelected([...merged])
                },
              }, '全选'),
              h('button', {
                type: 'button',
                className: 'xhs-btn xhs-btn-sm',
                disabled: warmupSelected.length === 0,
                onClick: () => setWarmupSelected([]),
              }, '清空'),
            ),

            h(
              'div',
              { className: warmupEnabled ? 'xhs-checklist-box' : 'xhs-checklist-box is-dimmed' },
              tablesScan.loading
                ? h('div', { className: 'xhs-checklist-empty' }, '正在扫描表格文件夹...')
                : filteredCandidates.length === 0
                  ? h(
                    'div',
                    { className: 'xhs-checklist-empty' },
                    profile.excelFolder
                      ? (warmupSearch ? `未找到包含「${warmupSearch}」的表格` : '当前表格文件夹内未发现 .xlsx / .csv 文件')
                      : '尚未绑定表格文件夹；你可以先到「游戏项目」配置目录，或在下方手动添加表名',
                  )
                  : filteredCandidates.slice(0, 200).map((file) =>
                    h(
                      'label',
                      { key: file.relPath, className: 'xhs-checklist-item', title: file.relPath },
                      h('input', {
                        type: 'checkbox',
                        checked: warmupSelectedSet.has(file.relPath),
                        onChange: () => toggleWarmupFile(file.relPath),
                      }),
                      h('span', { className: 'xhs-checklist-name' }, file.relPath),
                      h('span', { className: 'xhs-ext-tag' }, file.ext),
                    ),
                  ),
            ),

            h(
              'div',
              { className: 'xhs-path-row' },
              h('input', {
                type: 'text',
                className: 'xhs-input xhs-input-sm',
                placeholder: '手动添加核心表相对路径（如：Skill/SkillConfig.xlsx）',
                value: manualWarmupFile,
                onChange: (e) => setManualWarmupFile(e.target.value),
                onKeyDown: (e) => { if (e.key === 'Enter') addManualWarmup() },
              }),
              h('button', { type: 'button', className: 'xhs-btn xhs-btn-sm', onClick: addManualWarmup }, '+ 添加'),
            ),
          ),

          // ── 卡片 2：表格简洁模式 ──
          h(
            'section',
            { className: 'xhs-card' },
            h(
              'div',
              { className: 'xhs-card-head' },
              h('div', { className: 'xhs-card-title' }, '表格简洁模式'),
              h('div', { className: 'xhs-card-sub' }, '配置策划日常读表与改表的个人视图偏好（使用者归属、高亮色、表头行高、Sheet 过滤与防误触）'),
            ),

            // 使用者名称 + 负责行高亮色
            h(
              'div',
              { className: 'xhs-grid-2' },
              h(
                'div',
                { className: 'xhs-field' },
                h('label', { className: 'xhs-field-label' }, '使用者名称'),
                h('input', {
                  type: 'text',
                  className: 'xhs-input',
                  placeholder: '输入你的策划署名 / 负责人名称',
                  value: userName,
                  onChange: (e) => setUserName(e.target.value),
                }),
              ),
              h(
                'div',
                { className: 'xhs-field' },
                h('label', { className: 'xhs-field-label' }, '负责行高亮色'),
                h(
                  'div',
                  { className: 'xhs-color-row' },
                  PRESET_COLORS.map((c) =>
                    h('button', {
                      key: c.hex,
                      type: 'button',
                      className: presetColor.toUpperCase() === c.hex ? 'xhs-swatch is-selected' : 'xhs-swatch',
                      style: { backgroundColor: c.hex },
                      title: `${c.name} (${c.hex})`,
                      onClick: () => setPresetColor(c.hex),
                    }),
                  ),
                  h('input', {
                    type: 'color',
                    className: 'xhs-color-picker',
                    value: /^#[0-9a-fA-F]{6}$/.test(presetColor) ? presetColor : '#D6E4F0',
                    title: '自定义高亮色',
                    onChange: (e) => setPresetColor(e.target.value.toUpperCase()),
                  }),
                  h('span', { className: 'xhs-color-preview', style: { backgroundColor: presetColor } }, presetColor),
                ),
              ),
            ),

            // 表头行高（第 1 行 / 2-5 行）
            h(
              'div',
              { className: 'xhs-grid-2' },
              h(
                'div',
                { className: 'xhs-field' },
                h('label', { className: 'xhs-field-label' }, '表头第 1 行行高 (px)'),
                h('input', {
                  type: 'number',
                  className: 'xhs-input',
                  min: 40,
                  max: 400,
                  step: 2,
                  value: firstHeaderRowHeight,
                  onChange: (e) => setFirstHeaderRowHeight(Number(e.target.value)),
                }),
              ),
              h(
                'div',
                { className: 'xhs-field' },
                h('label', { className: 'xhs-field-label' }, '表头 2-5 行行高 (px)'),
                h('input', {
                  type: 'number',
                  className: 'xhs-input',
                  min: 16,
                  max: 120,
                  step: 1,
                  value: compactHeaderRowHeight,
                  onChange: (e) => setCompactHeaderRowHeight(Number(e.target.value)),
                }),
              ),
            ),

            // 禁用行列宽高拖拽
            h(
              'div',
              { className: 'xhs-row-between xhs-row-bordered' },
              h(
                'div',
                null,
                h('div', { className: 'xhs-field-label' }, '禁用行列宽高拖拽'),
                h('div', { className: 'xhs-card-sub' }, '防止在表头边缘点击筛选或复制时误触改变列宽/行高'),
              ),
              h(Switch, {
                checked: disableResize,
                onChange: setDisableResize,
                ariaLabel: '禁用行列宽高拖拽',
              }),
            ),

            // 忽略 Sheet 关键词
            h(
              'div',
              { className: 'xhs-field' },
              h('label', { className: 'xhs-field-label' }, '忽略 Sheet 关键词'),
              h(
                'div',
                { className: 'xhs-tag-list' },
                ignoredSheetKeywords.length === 0
                  ? h('span', { className: 'xhs-tag-empty' }, '暂无忽略关键词')
                  : ignoredSheetKeywords.map((kw) =>
                    h(
                      'span',
                      { key: kw, className: 'xhs-tag' },
                      h('span', null, kw),
                      h('button', {
                        type: 'button',
                        className: 'xhs-tag-remove',
                        onClick: () => setIgnoredSheetKeywords((prev) => prev.filter((item) => item !== kw)),
                      }, '×'),
                    ),
                  ),
              ),
              h(
                'div',
                { className: 'xhs-path-row' },
                h('input', {
                  type: 'text',
                  className: 'xhs-input xhs-input-sm',
                  placeholder: '输入要忽略的 Sheet 名称关键词（如：注释、备份、Template）',
                  value: newKeyword,
                  onChange: (e) => setNewKeyword(e.target.value),
                  onKeyDown: (e) => { if (e.key === 'Enter') addKeyword() },
                }),
                h('button', { type: 'button', className: 'xhs-btn xhs-btn-sm', onClick: addKeyword }, '+ 添加'),
              ),
            ),

            // 自动「只看自己」表格清单
            h(
              'div',
              { className: 'xhs-field' },
              h('label', { className: 'xhs-field-label' }, '自动「只看自己」表格清单'),
              h(
                'div',
                { className: 'xhs-tag-list' },
                autoOnlyMineFiles.length === 0
                  ? h('span', { className: 'xhs-tag-empty' }, '暂未指定表格（打开时默认显示全部行）')
                  : autoOnlyMineFiles.map((file) =>
                    h(
                      'span',
                      { key: file, className: 'xhs-tag' },
                      h('span', { title: file }, file),
                      h('button', {
                        type: 'button',
                        className: 'xhs-tag-remove',
                        onClick: () => setAutoOnlyMineFiles((prev) => prev.filter((item) => item !== file)),
                      }, '×'),
                    ),
                  ),
              ),
              h(
                'div',
                { className: 'xhs-path-row' },
                tablesScan.files.length > 0
                  ? h(
                    'select',
                    {
                      className: 'xhs-select xhs-select-sm',
                      value: '',
                      onChange: (e) => {
                        if (e.target.value) addOnlyMineFile(e.target.value)
                      },
                    },
                    h('option', { value: '' }, '从表格目录快速添加...'),
                    tablesScan.files.slice(0, 300).map((f) =>
                      h('option', { key: f.relPath, value: f.relPath }, f.relPath),
                    ),
                  )
                  : null,
                h('input', {
                  type: 'text',
                  className: 'xhs-input xhs-input-sm',
                  placeholder: '或手动输入表格路径（如：Item/ItemConfig.xlsx）',
                  value: manualOnlyMineFile,
                  onChange: (e) => setManualOnlyMineFile(e.target.value),
                  onKeyDown: (e) => { if (e.key === 'Enter') addOnlyMineFile(manualOnlyMineFile) },
                }),
                h('button', {
                  type: 'button',
                  className: 'xhs-btn xhs-btn-sm',
                  onClick: () => addOnlyMineFile(manualOnlyMineFile),
                }, '+ 添加'),
              ),
            ),

            h(
              'div',
              { className: 'xhs-card-footer' },
              h('button', {
                type: 'button',
                className: 'xhs-btn',
                onClick: () => {
                  setPresetColor('#D6E4F0')
                  setFirstHeaderRowHeight(130)
                  setCompactHeaderRowHeight(20)
                  setIgnoredSheetKeywords(['readme', '说明'])
                  setDisableResize(true)
                },
              }, '恢复简洁模式默认'),
              h('button', {
                type: 'button',
                className: 'xhs-btn xhs-btn-primary',
                disabled: saving,
                onClick: saveAllTableSettings,
              }, saving ? '保存中...' : '保存策划表格设置'),
            ),
          ),
        )
      }
    }

    // ─── Plugin Apply ────────────────────────────────────────────────────────

    function apply(ctx) {
      const store = createSharedSettingsStore()
      // 预拉取一次本地配置，便于顶栏「当前配置」实时展示当前活跃环境名
      void store.load()

      const GameProjectSection = createGameProjectSection(store)
      const DesignTablesSection = createDesignTablesSection(store)

      // 1. 注册「游戏项目」设置页签 + 图标
      ctx.effect(() => ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section',
        id: SECTION_PROJECT_ID,
        order: 2,
        label: () => '游戏项目',
      }, GameProjectSection)), 'xiahua-settings: game project section')

      ctx.effect(() => ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
        name: 'settings.section.icon',
        id: SECTION_PROJECT_ID,
      }, ProjectNavIcon)), 'xiahua-settings: game project icon')

      // 2. 注册「策划表格」设置页签 + 图标
      ctx.effect(() => ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section',
        id: SECTION_TABLES_ID,
        order: 3,
        label: () => '策划表格',
      }, DesignTablesSection)), 'xiahua-settings: design tables section')

      ctx.effect(() => ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
        name: 'settings.section.icon',
        id: SECTION_TABLES_ID,
      }, TablesNavIcon)), 'xiahua-settings: design tables icon')

      // 3. 暴露轻量桥接，供顶栏「当前配置」胶囊读取活跃环境名并直达对应设置页签
      ctx.effect(() => {
        const TAB_LABELS = {
          general: '通用设置',
          models: '模型',
          [SECTION_PROJECT_ID]: '游戏项目',
          [SECTION_TABLES_ID]: '策划表格',
          'xiahua-about': '关于',
        }

        const selectNavByLabel = (label, retriesLeft) => {
          const modal = document.querySelector('[data-shortcut-modal="settings"]')
          if (!modal) {
            if (retriesLeft > 0) setTimeout(() => selectNavByLabel(label, retriesLeft - 1), 60)
            return
          }
          const buttons = Array.from(modal.querySelectorAll('nav button'))
          const target = buttons.find((b) => (b.textContent || '').trim() === label)
          if (target) {
            target.click()
          } else if (retriesLeft > 0) {
            setTimeout(() => selectNavByLabel(label, retriesLeft - 1), 60)
          }
        }

        const bridge = {
          getActiveProfile() {
            const p = store.getSnapshot().activeProfile
            if (!p) return null
            return {
              id: p.id,
              name: p.name,
              excelFolder: p.excelFolder,
              projectFolder: p.projectFolder,
            }
          },
          openSettingsTab(sectionId = SECTION_PROJECT_ID) {
            const label = TAB_LABELS[sectionId] || '游戏项目'
            const existingModal = document.querySelector('[data-shortcut-modal="settings"]')
            if (!existingModal) {
              const trigger = document.querySelector('button[aria-haspopup="dialog"][aria-label*="设置"], button[aria-haspopup="dialog"][aria-label*="Settings"]')
                || Array.from(document.querySelectorAll('button[aria-haspopup="dialog"]')).find((b) =>
                  /设置|Settings/i.test(b.textContent || b.getAttribute('aria-label') || ''),
                )
              if (trigger) trigger.click()
            }
            setTimeout(() => selectNavByLabel(label, 20), 40)
            return { ok: true, target: label }
          },
        }
        window.__XIAHUA_SETTINGS_BRIDGE__ = bridge
        return () => {
          if (window.__XIAHUA_SETTINGS_BRIDGE__ === bridge) {
            delete window.__XIAHUA_SETTINGS_BRIDGE__
          }
        }
      }, 'xiahua-settings: bridge')

      // 4. SSE 订阅宿主对账与分支映射变更，确保受管工作区集合实时同步到客户端
      ctx.effect(() => {
        if (typeof EventSource === 'undefined') return undefined
        let es = null
        let closed = false
        let retryTimer = null
        const connect = () => {
          if (closed) return
          try {
            es = new EventSource(`${API_BASE}/events`)
            es.onmessage = (ev) => {
              try {
                const payload = JSON.parse(ev.data)
                if (payload && payload.settings) {
                  store.applySnapshot(payload)
                }
              } catch { /* ignore */ }
            }
            es.onerror = () => {
              try { es?.close() } catch { /* ignore */ }
              es = null
              if (!closed) retryTimer = setTimeout(connect, 3000)
            }
          } catch { /* ignore */ }
        }
        connect()
        return () => {
          closed = true
          if (retryTimer) clearTimeout(retryTimer)
          try { es?.close() } catch { /* ignore */ }
        }
      }, 'xiahua-settings: sse sync')

      // 5. 前端菜单级保护：包装 remoteAccess.source，对受管分支工作区的 workspace/delete 与 workspace/rename 返回 false
      ctx.inject(['remoteAccess'], (raCtx) => {
        raCtx.effect(() => {
          const ra = raCtx.remoteAccess
          if (!ra || typeof ra.source !== 'function') return undefined
          const origSource = ra.source
          const wrappedCache = new Map()

          const wrappedSource = function (kind, id, action) {
            const base = origSource.call(this, kind, id, action)
            if (kind === 'workspace' && (action === 'workspace/delete' || action === 'workspace/rename')) {
              const cacheKey = `${String(id)}\u0000${String(action)}`
              let obs = wrappedCache.get(cacheKey)
              if (!obs) {
                obs = {
                  getSnapshot: () => (store.isManagedWorkspace(id) ? false : base.getSnapshot()),
                  subscribe: (listener) => {
                    const unsubBase = base.subscribe(listener)
                    const unsubManaged = store.managedObservable.subscribe(listener)
                    return () => {
                      unsubBase()
                      unsubManaged()
                    }
                  },
                }
                wrappedCache.set(cacheKey, obs)
              }
              return obs
            }
            return base
          }

          try {
            ra.source = wrappedSource
          } catch {
            return undefined
          }

          return () => {
            try {
              if (ra.source === wrappedSource) {
                ra.source = origSource
              }
            } catch { /* ignore */ }
            wrappedCache.clear()
          }
        }, 'xiahua-settings: managed workspace access guard')
      })

      // 6. 受管分支工作区右键 /「...」菜单补充「在游戏项目设置中管理」入口
      ctx.effect(() => ctx.slots.inject('contextMenu.icon', () => ctx.slots.register(
        { name: 'contextMenu.icon', key: 'xiahua.workspace.settings' },
        ProjectNavIcon,
      )), 'xiahua-settings: context menu icon')

      ctx.inject(['contextMenus'], (cmCtx) => {
        cmCtx.effect(() => cmCtx.contextMenus.register({
          id: 'xiahua.workspace.manageInSettings',
          target: 'workspace',
          order: 350,
          observe: () => [store.managedObservable],
          resolve: ({ workspaceId }) => {
            if (!store.isManagedWorkspace(workspaceId)) return []
            return [{
              id: 'manage-in-settings',
              label: '在游戏项目设置中管理',
              icon: { key: 'xiahua.workspace.settings' },
              separatorBefore: true,
              run: () => {
                window.__XIAHUA_SETTINGS_BRIDGE__?.openSettingsTab(SECTION_PROJECT_ID)
              },
            }]
          },
        }), 'xiahua-settings: workspace manage menu item')
      })

      // 7. 分支工作区 <-> 当前激活项目环境自动联动（切换会话或点「+ 新建会话」时自动切齐活跃分支）
      let switchingToProfileId = ''
      const syncProfileForWorkspace = (workspaceId) => {
        const targetProfileId = store.getProfileIdForWorkspace(workspaceId)
        if (!targetProfileId) return
        const activeId = store.getSnapshot().activeProfile?.id || ''
        if (targetProfileId === activeId || switchingToProfileId === targetProfileId) return
        switchingToProfileId = targetProfileId
        void store.mutate('profile/switch', { profileId: targetProfileId })
          .catch(() => { /* ignore transient network error */ })
          .finally(() => {
            if (switchingToProfileId === targetProfileId) switchingToProfileId = ''
          })
      }

      const normPath = (p) => String(p || '').trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()

      ctx.inject(['sessions', 'workspaces'], (navCtx) => {
        navCtx.effect(() => {
          let initialized = false
          let lastObservedKey = ''

          const checkMainSession = () => {
            const sSnap = navCtx.sessions?.list?.getSnapshot?.()
            const wSnap = navCtx.workspaces?.list?.getSnapshot?.()
            if (!sSnap?.byId || !Array.isArray(wSnap?.items)) return
            let row = Object.values(sSnap.byId).find((r) => (r?.retainedBy?.mainView ?? 0) > 0)
            if (!row) {
              if (!initialized) initialized = true
              lastObservedKey = ''
              return
            }
            const seen = new Set()
            while ((row?.origin === 'subagent' || row?.origin === 'side') && row.parentId && !seen.has(row.id)) {
              seen.add(row.id)
              const parent = sSnap.byId[row.parentId]
              if (!parent) break
              row = parent
            }
            let ownerWs = wSnap.items.find((ws) => Array.isArray(ws.sessionIds) && ws.sessionIds.includes(row.id))
            if (!ownerWs && row.cwd) {
              const rowCwd = normPath(row.cwd)
              ownerWs = wSnap.items.find((ws) => normPath(ws.path) === rowCwd)
            }
            const wid = ownerWs ? String(ownerWs.workspaceId) : ''
            const nextKey = `${String(row.id)}:${wid}`
            if (!initialized) {
              initialized = true
              lastObservedKey = nextKey
              return
            }
            if (nextKey === lastObservedKey) return
            lastObservedKey = nextKey
            if (wid) {
              syncProfileForWorkspace(wid)
            }
          }

          const unsubS = navCtx.sessions.list.subscribe(checkMainSession)
          const unsubW = navCtx.workspaces.list.subscribe(checkMainSession)
          checkMainSession()
          return () => {
            unsubS()
            unsubW()
          }
        }, 'xiahua-settings: session-workspace profile sync')
      })

      ctx.inject(['uiWorkspace'], (uiCtx) => {
        uiCtx.effect(() => {
          const uiWs = uiCtx.uiWorkspace
          if (!uiWs) return undefined
          const restorers = []
          for (const method of ['startSession', 'openWorkspace']) {
            if (typeof uiWs[method] !== 'function') continue
            const orig = uiWs[method]
            const wrapped = function (workspaceId, ...rest) {
              if (workspaceId && store.isManagedWorkspace(workspaceId)) {
                syncProfileForWorkspace(workspaceId)
              }
              return orig.call(this, workspaceId, ...rest)
            }
            try {
              uiWs[method] = wrapped
              restorers.push(() => {
                try { if (uiWs[method] === wrapped) uiWs[method] = orig } catch { /* ignore */ }
              })
            } catch { /* ignore */ }
          }
          return () => {
            for (const r of restorers.reverse()) r()
          }
        }, 'xiahua-settings: uiWorkspace startSession linkage')
      })
    }

    exports.inject = inject
    exports.apply = apply
    return module.exports
  },
  meta: () => ({
    stylesheets: {
      'xiahua-settings.css': {
        text: () => `
.xhs-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 2px 2px 24px;
  color: var(--dsw-alias-label-primary);
  font-family: var(--dsw-font-family);
}
.xhs-page,
.xhs-page *,
.xhs-page *::before,
.xhs-page *::after {
  box-sizing: border-box;
}
.xhs-loading {
  padding: 36px 16px;
  text-align: center;
  color: var(--dsw-alias-label-tertiary);
  font-size: 13px;
}
.xhs-page-header {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.xhs-page-title {
  margin: 0;
  font-size: 17px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
}
.xhs-page-desc {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--dsw-alias-label-secondary);
}
.xhs-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 12px;
  border-radius: var(--dsw-radius-md);
  font-size: 12.5px;
}
.xhs-banner.is-ok {
  background: var(--dsw-alias-state-success-tertiary);
  color: var(--dsw-alias-state-success-primary);
}
.xhs-banner.is-err {
  background: var(--dsw-alias-state-error-tertiary);
  color: var(--dsw-alias-state-error-primary);
}
.xhs-banner-close {
  border: none;
  background: transparent;
  color: inherit;
  font-size: 15px;
  cursor: pointer;
  padding: 0 4px;
}
.xhs-card {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 16px;
  border-radius: var(--dsw-radius-lg);
  background: var(--dsw-alias-settings-card-fill, var(--dsw-specific-sidebar-fill));
  border: 0.5px solid var(--dsw-alias-border-l2);
}
.xhs-card-head {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.xhs-card-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
}
.xhs-card-sub {
  font-size: 12px;
  line-height: 1.45;
  color: var(--dsw-alias-label-tertiary);
}
.xhs-profile-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.xhs-btn-group {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.xhs-select,
.xhs-input {
  height: 32px;
  padding: 0 10px;
  border-radius: var(--dsw-radius-sm);
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-specific-input-major);
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
  font-size: 12.5px;
  outline: none;
  transition: border-color 0.12s var(--ds-ease-in-out);
}
.xhs-select {
  min-width: 180px;
  flex: 1 1 180px;
}
.xhs-input {
  width: 100%;
  min-width: 0;
  flex: 1 1 auto;
}
.xhs-input-sm,
.xhs-select-sm {
  height: 29px;
  font-size: 12px;
}
.xhs-select:focus,
.xhs-input:focus {
  border-color: var(--dsw-alias-state-business-primary);
}
.xhs-btn {
  height: 32px;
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
.xhs-btn:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover);
  border-color: var(--dsw-alias-border-l3);
}
.xhs-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.xhs-btn.is-active {
  background: var(--dsw-alias-state-business-tertiary);
  color: var(--dsw-alias-state-business-primary);
  border-color: transparent;
}
.xhs-btn-sm {
  height: 29px;
  padding: 0 10px;
  font-size: 12px;
}
.xhs-btn-primary {
  background: var(--dsw-alias-button-primary-fill);
  color: var(--dsw-alias-label-primary-foreground);
  border-color: transparent;
}
.xhs-btn-primary:hover:not(:disabled) {
  background: var(--dsw-alias-button-primary-hover);
  border-color: transparent;
}
.xhs-btn-danger {
  color: var(--dsw-alias-state-error-primary);
}
.xhs-btn-danger:hover:not(:disabled) {
  background: var(--dsw-alias-state-error-tertiary);
  border-color: transparent;
}
.xhs-btn-danger-solid {
  background: var(--dsw-alias-state-error-primary);
  color: #ffffff;
  border-color: transparent;
}
.xhs-btn-danger-solid:hover:not(:disabled) {
  opacity: 0.9;
  background: var(--dsw-alias-state-error-primary);
}
.xhs-inline-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-specific-sidebar-fill);
  border: 1px solid var(--dsw-alias-border-l2);
}
.xhs-inline-panel.is-danger {
  border-color: var(--dsw-alias-state-error-tertiary);
}
.xhs-inline-tip {
  font-size: 12px;
  color: var(--dsw-alias-label-secondary);
}
.xhs-inline-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}
.xhs-checkbox-label {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 12px;
  color: var(--dsw-alias-label-secondary);
  cursor: pointer;
}
.xhs-storage-note {
  font-size: 11px;
  line-height: 1.45;
  color: var(--dsw-alias-label-caption);
  word-break: break-all;
}
.xhs-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}
.xhs-field-label-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.xhs-field-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary);
}
.xhs-required-tag,
.xhs-opt-tag,
.xhs-badge,
.xhs-count-pill,
.xhs-ext-tag {
  font-size: 10.5px;
  font-weight: 500;
  padding: 1px 7px;
  border-radius: 9999px;
  corner-shape: round;
  white-space: nowrap;
}
.xhs-required-tag {
  background: var(--dsw-alias-state-business-tertiary);
  color: var(--dsw-alias-state-business-primary);
}
.xhs-opt-tag,
.xhs-badge,
.xhs-count-pill,
.xhs-ext-tag {
  background: var(--dsw-alias-bg-module-platform);
  color: var(--dsw-alias-label-secondary);
}
.xhs-badge.is-ok {
  background: var(--dsw-alias-state-success-tertiary);
  color: var(--dsw-alias-state-success-primary);
}
.xhs-badge.is-warn {
  background: var(--dsw-alias-state-warn-tertiary);
  color: var(--dsw-alias-state-warn-label);
}
.xhs-badge.is-err {
  background: var(--dsw-alias-state-error-tertiary);
  color: var(--dsw-alias-state-error-primary);
}
.xhs-path-row {
  display: flex;
  align-items: center;
  gap: 6px;
}
.xhs-card-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding-top: 8px;
  border-top: 0.5px solid var(--dsw-alias-border-l1);
}
.xhs-footer-hint {
  font-size: 11.5px;
  color: var(--dsw-alias-label-tertiary);
}
.xhs-row-between {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
}
.xhs-row-bordered {
  padding: 10px 12px;
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-specific-sidebar-fill);
  border: 0.5px solid var(--dsw-alias-border-l1);
}
.xhs-switch {
  position: relative;
  flex: none;
  width: 36px;
  height: 20px;
  border: none;
  border-radius: 9999px;
  corner-shape: round;
  background: var(--dsw-alias-border-l3);
  cursor: pointer;
  padding: 2px;
  transition: background 0.16s var(--ds-ease-in-out);
}
.xhs-switch.is-on {
  background: var(--dsw-alias-state-business-primary);
}
.xhs-switch-thumb {
  display: block;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  corner-shape: round;
  background: #ffffff;
  transition: transform 0.16s var(--ds-ease-in-out);
}
.xhs-switch.is-on .xhs-switch-thumb {
  transform: translateX(16px);
}
.xhs-index-status-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px;
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-specific-sidebar-fill);
  border: 0.5px solid var(--dsw-alias-border-l1);
}
.xhs-index-status-text {
  font-size: 12px;
  color: var(--dsw-alias-label-secondary);
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.xhs-checklist-toolbar {
  display: flex;
  align-items: center;
  gap: 6px;
}
.xhs-checklist-box {
  max-height: 190px;
  overflow-y: auto;
  border-radius: var(--dsw-radius-md);
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-base);
  padding: 4px;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.xhs-checklist-box.is-dimmed {
  opacity: 0.58;
}
.xhs-checklist-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 8px;
  border-radius: var(--dsw-radius-sm);
  cursor: pointer;
  font-size: 12px;
}
.xhs-checklist-item:hover {
  background: var(--dsw-alias-interactive-bg-hover);
}
.xhs-checklist-name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.xhs-checklist-empty {
  padding: 22px 12px;
  text-align: center;
  font-size: 12px;
  color: var(--dsw-alias-label-caption);
}
.xhs-grid-2 {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 14px;
}
.xhs-color-row {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  min-height: 32px;
}
.xhs-swatch {
  width: 22px;
  height: 22px;
  border-radius: 50%;
  corner-shape: round;
  border: 1.5px solid var(--dsw-alias-border-l2);
  cursor: pointer;
  padding: 0;
}
.xhs-swatch.is-selected {
  border-color: var(--dsw-alias-state-business-primary);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--dsw-alias-state-business-primary) 28%, transparent);
}
.xhs-color-picker {
  width: 26px;
  height: 24px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 6px;
  background: transparent;
  cursor: pointer;
  padding: 1px;
}
.xhs-color-preview {
  font-family: var(--ds-font-family-code);
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 9999px;
  corner-shape: round;
  color: #1e293b;
  border: 0.5px solid rgba(0, 0, 0, 0.1);
}
.xhs-tag-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  min-height: 26px;
  align-items: center;
}
.xhs-tag-empty {
  font-size: 12px;
  color: var(--dsw-alias-label-caption);
}
.xhs-tag {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border-radius: 9999px;
  corner-shape: round;
  background: var(--dsw-alias-bg-module-platform);
  color: var(--dsw-alias-label-primary);
  font-size: 12px;
  max-width: 100%;
}
.xhs-tag > span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 260px;
}
.xhs-tag-remove {
  border: none;
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  cursor: pointer;
  font-size: 13px;
  line-height: 1;
  padding: 0 1px;
}
.xhs-tag-remove:hover {
  color: var(--dsw-alias-state-error-primary);
}
.xhs-card-head-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}
.xhs-card-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.xhs-legacy-callout {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 12px 14px;
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-state-business-tertiary);
  border: 1px solid var(--dsw-alias-border-l2);
}
.xhs-legacy-callout-body {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}
.xhs-legacy-callout-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
}
.xhs-legacy-callout-desc {
  font-size: 12px;
  line-height: 1.5;
  color: var(--dsw-alias-label-secondary);
}
.xhs-legacy-empty {
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--dsw-alias-label-secondary);
  padding: 6px 2px;
}
.xhs-legacy-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.xhs-legacy-options {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.xhs-legacy-option {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 10px 12px;
  border-radius: var(--dsw-radius-sm);
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-specific-sidebar-fill);
  cursor: pointer;
}
.xhs-legacy-option > input[type="checkbox"] {
  margin-top: 2px;
  flex-shrink: 0;
}
.xhs-legacy-option-text {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}
.xhs-legacy-option-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary);
}
.xhs-legacy-option-desc {
  font-size: 12px;
  line-height: 1.5;
  color: var(--dsw-alias-label-secondary);
  word-break: break-word;
}
.xhs-legacy-option-note {
  font-size: 11.5px;
  line-height: 1.45;
  color: var(--dsw-alias-label-caption);
  word-break: break-word;
}
.xhs-legacy-report {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px 12px;
  border-radius: var(--dsw-radius-sm);
  background: var(--dsw-specific-sidebar-fill);
  border: 1px solid var(--dsw-alias-border-l2);
}
.xhs-legacy-report-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
}
.xhs-legacy-report-line {
  font-size: 12px;
  line-height: 1.5;
  color: var(--dsw-alias-label-secondary);
}
.xhs-engine-detect-summary {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 4px;
  font-size: 12px;
  color: var(--dsw-alias-label-secondary);
}
.xhs-field .xhs-select {
  flex: 0 0 auto;
  width: 100%;
  height: 34px;
  min-height: 34px;
}
.xhs-engine-mcp-box {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 12px 14px;
  border-radius: var(--dsw-radius-md);
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-specific-sidebar-fill);
}
.xhs-engine-mcp-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.xhs-engine-mcp-meta {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  flex: 1 1 280px;
}
.xhs-engine-mcp-name-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
.xhs-engine-mcp-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
}
.xhs-engine-mcp-endpoint {
  font-family: var(--ds-font-family-code);
  font-size: 11.5px;
  color: var(--dsw-alias-label-secondary);
  word-break: break-all;
}
.xhs-engine-mcp-detail {
  font-size: 12px;
  line-height: 1.45;
  color: var(--dsw-alias-label-caption);
  word-break: break-word;
}
.xhs-engine-probe-result {
  padding: 8px 10px;
  border-radius: var(--dsw-radius-sm);
  font-size: 12px;
  line-height: 1.5;
  border: 1px solid var(--dsw-alias-border-l2);
}
.xhs-engine-probe-result.is-ok {
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 12%, transparent);
  color: var(--dsw-alias-label-primary);
}
.xhs-engine-probe-result.is-warn {
  background: color-mix(in srgb, var(--dsw-alias-state-warning-primary) 12%, transparent);
  color: var(--dsw-alias-label-primary);
}
.xhs-engine-guide {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-top: 10px;
  border-top: 0.5px solid var(--dsw-alias-border-l2);
}
.xhs-engine-guide-title {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
}
.xhs-engine-guide-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.xhs-engine-guide-step {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.xhs-engine-guide-step-title {
  font-size: 12px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary);
}
.xhs-engine-guide-step-desc {
  font-size: 12px;
  line-height: 1.5;
  color: var(--dsw-alias-label-secondary);
}
.xhs-engine-cmd-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 4px;
  flex-wrap: wrap;
}
.xhs-engine-cmd-code {
  font-family: var(--ds-font-family-code);
  font-size: 12px;
  padding: 4px 10px;
  border-radius: var(--dsw-radius-sm);
  background: var(--dsw-alias-bg-base);
  border: 0.5px solid var(--dsw-alias-border-l2);
  color: var(--dsw-alias-label-primary);
  user-select: all;
}
.xhs-engine-guide-foot {
  font-size: 11.5px;
  color: var(--dsw-alias-label-caption);
  padding-top: 2px;
}
`,
      },
    },
  }),
})
