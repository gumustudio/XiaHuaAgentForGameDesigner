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

    // ─── Icons & Shared UI Primitives (1px DSH Regular Weight) ───────────────

    function DshSpriteIcon({ symbolId, size = 16, className }) {
      return h(
        'svg',
        { width: size, height: size, className, 'data-icon': symbolId, 'aria-hidden': 'true' },
        h('use', { href: `#${symbolId}` }),
      )
    }

    function ProjectNavIcon({ size = 16 }) {
      return h(DshSpriteIcon, { symbolId: 'dsw-icon-folder-open-outline-regular', size })
    }

    function TablesNavIcon({ size = 16 }) {
      return h(
        'svg',
        {
          width: size, height: size, viewBox: '0 0 16 16', fill: 'none',
          stroke: 'currentColor', strokeWidth: 1, strokeLinecap: 'round', strokeLinejoin: 'round',
          'aria-hidden': 'true',
        },
        h('rect', { x: '2', y: '2.5', width: '12', height: '11', rx: '1.8', vectorEffect: 'non-scaling-stroke' }),
        h('path', { d: 'M2 6h12M2 9.75h12M6.25 6v7.5M10.25 6v7.5', vectorEffect: 'non-scaling-stroke' }),
      )
    }

    function ChevronIcon({ expanded }) {
      return h(
        'svg',
        {
          width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none',
          stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round',
          className: expanded ? 'xhs-chevron is-open' : 'xhs-chevron',
          'aria-hidden': 'true',
        },
        h('path', { d: 'M6 4.5 10 8l-4 3.5' }),
      )
    }

    /** 轻量悬浮/聚焦小感叹号提示：将冗长备注收纳到 ⓘ 图标，保持主界面清爽 */
    function InfoTip({ text, align = 'left', placement = 'top' }) {
      if (!text) return null
      return h(
        'span',
        {
          className: `xhs-info-tip ${align === 'right' ? 'is-right' : ''} ${placement === 'bottom' ? 'is-bottom' : ''}`,
          tabIndex: 0,
          role: 'note',
          'aria-label': text,
          onClick: (e) => e.stopPropagation(),
        },
        h(DshSpriteIcon, { symbolId: 'dsw-icon-info-outline-regular', size: 13.5 }),
        h('span', { className: 'xhs-info-popover', role: 'tooltip' }, text),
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

    function Switch({ checked, onChange, disabled, ariaLabel, testId }) {
      return h(
        'button',
        {
          type: 'button',
          role: 'switch',
          'aria-checked': Boolean(checked),
          'aria-label': ariaLabel,
          'data-testid': testId,
          disabled: Boolean(disabled),
          className: checked ? 'xhs-switch is-on' : 'xhs-switch',
          onClick: () => { if (!disabled) onChange(!checked) },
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
        const [knowledgeFolder, setKnowledgeFolder] = useState('')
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
        const [showEngineGuide, setShowEngineGuide] = useState(false)
        const [showLegacyPanel, setShowLegacyPanel] = useState(false)

        useEffect(() => {
          if (!snap.legacy?.loaded && !snap.legacy?.loading) {
            void store.inspectLegacy()
          }
        }, [snap.legacy?.loaded, snap.legacy?.loading])

        useEffect(() => {
          if (!profile) return
          setExcelFolder(profile.excelFolder || '')
          setProjectFolder(profile.projectFolder || '')
          setKnowledgeFolder(profile.knowledgeFolder || '')
          setProbeResult(null)
        }, [profile?.id, profile?.updatedAt])

        const notify = useCallback((kind, text) => {
          setFeedback({ kind, text })
        }, [])

        const dirDirty = Boolean(
          profile && (
            excelFolder.trim() !== (profile.excelFolder || '')
            || projectFolder.trim() !== (profile.projectFolder || '')
            || knowledgeFolder.trim() !== (profile.knowledgeFolder || '')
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
                knowledgeFolder: knowledgeFolder.trim(),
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
                knowledgeFolder: knowledgeFolder.trim(),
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
              if (field === 'knowledge') setKnowledgeFolder(res.path)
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

        const renderDirDot = (val, existsFlag) => {
          if (!val.trim()) return h('span', { className: 'xhs-dot is-muted', title: '未配置' })
          if (dirDirty) return h('span', { className: 'xhs-dot is-warn', title: '有未保存的修改' })
          return existsFlag
            ? h('span', { className: 'xhs-dot is-ok', title: '目录有效' })
            : h('span', { className: 'xhs-dot is-err', title: '路径不存在' })
        }

        if (!profile) {
          return h(
            'div',
            { className: 'xhs-page' },
            h('div', { className: 'xhs-loading' }, snap.error ? `加载设置失败：${snap.error}` : '正在加载游戏项目设置...'),
          )
        }

        const storageTip = `本地持久化文件：${snap.storagePath || '%APPDATA%\\XiaHua\\xiahua-settings.json'}\n保存在系统用户数据目录，不入 Git 仓库，升级安装包不丢失。`

        return h(
          'div',
          { className: 'xhs-page', 'data-xiahua-settings-page': SECTION_PROJECT_ID },

          h(
            'div',
            { className: 'xhs-page-title-row' },
            h('h2', { className: 'xhs-page-title' }, '游戏项目'),
            h(InfoTip, { text: storageTip, placement: 'bottom' }),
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
                h('div', { className: 'xhs-legacy-callout-title' }, '检测到老版虾滑配置'),
                h(
                  'div',
                  { className: 'xhs-legacy-callout-desc' },
                  `可只读导入 ${legacyInfo.profiles?.count || 0} 套项目环境、表格偏好与 ${legacyInfo.recentFiles?.count || 0} 条最近表格，不影响老版文件。`,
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
                }, importingLegacy ? '导入中…' : '一键导入'),
                h('button', {
                  type: 'button',
                  className: 'xhs-btn xhs-btn-sm',
                  onClick: () => {
                    setShowLegacyPanel(true)
                    setTimeout(() => {
                      const card = document.querySelector('[data-testid="xiahua-legacy-import-card"]')
                      if (card && typeof card.scrollIntoView === 'function') {
                        card.scrollIntoView({ behavior: 'smooth', block: 'center' })
                      }
                    }, 40)
                  },
                }, '自定义'),
                h('button', {
                  type: 'button',
                  className: 'xhs-banner-close',
                  title: '稍后处理',
                  onClick: () => setBannerDismissed(true),
                }, '×'),
              ),
            )
            : null,

          // ── 分组 1：项目环境与核心目录（合并为单张 DSH 原生卡片） ──
          h(
            'div',
            { className: 'xhs-group' },
            h(
              'div',
              { className: 'xhs-group-head' },
              h('span', { className: 'xhs-group-title' }, '项目环境与目录'),
              h(InfoTip, { text: `当前共 ${profiles.length} 套环境。每套分支环境会自动同步并置顶到左侧「工作区」，防止跨分支串表。` }),
            ),
            h(
              'section',
              { className: 'xhs-card' },

              // 行 1：环境切换与管理
              h(
                'div',
                { className: 'xhs-block' },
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
                      className: actionMode === 'create' ? 'xhs-btn xhs-btn-sm is-active' : 'xhs-btn xhs-btn-sm',
                      disabled: busy,
                      onClick: () => {
                        setActionMode(actionMode === 'create' ? '' : 'create')
                        setActionName('')
                        setCopyFromCurrent(false)
                      },
                    }, '+ 新建'),
                    h('button', {
                      type: 'button',
                      className: actionMode === 'rename' ? 'xhs-btn xhs-btn-sm is-active' : 'xhs-btn xhs-btn-sm',
                      disabled: busy,
                      onClick: () => {
                        setActionMode(actionMode === 'rename' ? '' : 'rename')
                        setActionName(profile.name)
                      },
                    }, '改名'),
                    h('button', {
                      type: 'button',
                      className: actionMode === 'overwrite' ? 'xhs-btn xhs-btn-sm is-active' : 'xhs-btn xhs-btn-sm',
                      disabled: busy,
                      onClick: () => {
                        setActionMode(actionMode === 'overwrite' ? '' : 'overwrite')
                        setOverwriteTargetId(profile.id)
                      },
                    }, '覆盖'),
                    h('button', {
                      type: 'button',
                      className: actionMode === 'delete' ? 'xhs-btn xhs-btn-sm xhs-btn-danger is-active' : 'xhs-btn xhs-btn-sm xhs-btn-danger',
                      disabled: busy || profiles.length <= 1,
                      title: profiles.length <= 1 ? '至少保留 1 套项目环境' : '删除当前项目环境',
                      onClick: () => setActionMode(actionMode === 'delete' ? '' : 'delete'),
                    }, '删除'),
                  ),
                ),

                actionMode === 'create'
                  ? h(
                    'div',
                    { className: 'xhs-inline-panel' },
                    h('input', {
                      type: 'text',
                      className: 'xhs-input',
                      placeholder: '新环境名称（如：主线分支 / 海外服）',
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
                      h('button', { type: 'button', className: 'xhs-btn xhs-btn-sm', onClick: () => setActionMode('') }, '取消'),
                      h('button', { type: 'button', className: 'xhs-btn xhs-btn-sm xhs-btn-primary', disabled: busy, onClick: handleCreate }, '新建'),
                    ),
                  )
                  : null,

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
                      h('button', { type: 'button', className: 'xhs-btn xhs-btn-sm', onClick: () => setActionMode('') }, '取消'),
                      h('button', { type: 'button', className: 'xhs-btn xhs-btn-sm xhs-btn-primary', disabled: busy, onClick: handleRename }, '保存'),
                    ),
                  )
                  : null,

                actionMode === 'overwrite'
                  ? h(
                    'div',
                    { className: 'xhs-inline-panel' },
                    h('div', { className: 'xhs-inline-tip' }, '将当前目录与表格配置覆盖写入目标环境：'),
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
                      h('button', { type: 'button', className: 'xhs-btn xhs-btn-sm', onClick: () => setActionMode('') }, '取消'),
                      h('button', { type: 'button', className: 'xhs-btn xhs-btn-sm xhs-btn-primary', disabled: busy, onClick: handleOverwrite }, '覆盖'),
                    ),
                  )
                  : null,

                actionMode === 'delete'
                  ? h(
                    'div',
                    { className: 'xhs-inline-panel is-danger' },
                    h('div', { className: 'xhs-inline-tip' }, `确认删除「${profile.name}」？仅移除配置，不删除磁盘文件。`),
                    h(
                      'div',
                      { className: 'xhs-inline-actions' },
                      h('button', { type: 'button', className: 'xhs-btn xhs-btn-sm', onClick: () => setActionMode('') }, '取消'),
                      h('button', { type: 'button', className: 'xhs-btn xhs-btn-sm xhs-btn-danger-solid', disabled: busy, onClick: handleDelete }, '确认删除'),
                    ),
                  )
                  : null,
              ),

              // 行 2：表格文件夹
              h(
                'div',
                { className: 'xhs-block xhs-divided' },
                h(
                  'div',
                  { className: 'xhs-label-line' },
                  renderDirDot(excelFolder, snap.dirStatus?.excelExists),
                  h('label', { className: 'xhs-field-label' }, '表格文件夹'),
                  h(InfoTip, { text: '核心目录：用于右侧策划表格树、跨表毫秒级检索与安全改表。' }),
                ),
                h(
                  'div',
                  { className: 'xhs-path-row' },
                  h('input', {
                    type: 'text',
                    className: 'xhs-input',
                    placeholder: 'D:\\Projects\\MyGame\\Config\\Tables',
                    value: excelFolder,
                    onChange: (e) => setExcelFolder(e.target.value),
                  }),
                  h('button', {
                    type: 'button',
                    className: 'xhs-btn',
                    disabled: Boolean(pickingField),
                    onClick: () => handlePickDir('excel', '选择策划表格文件夹', excelFolder),
                  }, pickingField === 'excel' ? '选择中…' : '浏览'),
                ),
              ),

              // 行 3：项目根目录 + 底部保存动作
              h(
                'div',
                { className: 'xhs-block xhs-divided' },
                h(
                  'div',
                  { className: 'xhs-label-line' },
                  renderDirDot(projectFolder, snap.dirStatus?.projectExists),
                  h('label', { className: 'xhs-field-label' }, '项目根目录'),
                  h(InfoTip, { text: '可选：用于同步左侧工作区、供 AI 理解项目结构并自动识别游戏引擎。' }),
                ),
                h(
                  'div',
                  { className: 'xhs-path-row' },
                  h('input', {
                    type: 'text',
                    className: 'xhs-input',
                    placeholder: 'D:\\Projects\\MyGame（可选）',
                    value: projectFolder,
                    onChange: (e) => setProjectFolder(e.target.value),
                  }),
                  h('button', {
                    type: 'button',
                    className: 'xhs-btn',
                    disabled: Boolean(pickingField),
                    onClick: () => handlePickDir('project', '选择项目根目录（可选）', projectFolder),
                  }, pickingField === 'project' ? '选择中…' : '浏览'),
                ),
              ),

              // 行 4：分支策划文档目录（知识库挂载，可选）+ 底部保存动作
              h(
                'div',
                { className: 'xhs-block xhs-divided' },
                h(
                  'div',
                  { className: 'xhs-label-line' },
                  renderDirDot(knowledgeFolder, snap.dirStatus?.knowledgeExists),
                  h('label', { className: 'xhs-field-label' }, '项目文档目录'),
                  h(InfoTip, { text: '可选：挂载到左侧「知识库」并随分支自动切换，索引缓存仅写入系统用户目录，不污染工程仓库。' }),
                ),
                h(
                  'div',
                  { className: 'xhs-path-row' },
                  h('input', {
                    type: 'text',
                    className: 'xhs-input',
                    placeholder: 'D:\\Projects\\MyGame\\Docs\\Design（可选）',
                    value: knowledgeFolder,
                    onChange: (e) => setKnowledgeFolder(e.target.value),
                  }),
                  h('button', {
                    type: 'button',
                    className: 'xhs-btn',
                    disabled: Boolean(pickingField),
                    onClick: () => handlePickDir('knowledge', '选择当前分支项目策划文档目录（可选）', knowledgeFolder),
                  }, pickingField === 'knowledge' ? '选择中…' : '浏览'),
                ),
                dirDirty
                  ? h(
                    'div',
                    { className: 'xhs-save-bar' },
                    h('button', {
                      type: 'button',
                      className: 'xhs-btn xhs-btn-sm',
                      onClick: () => {
                        setExcelFolder(profile.excelFolder || '')
                        setProjectFolder(profile.projectFolder || '')
                      },
                    }, '还原'),
                    h('button', {
                      type: 'button',
                      className: 'xhs-btn xhs-btn-sm xhs-btn-primary',
                      disabled: busy,
                      onClick: handleSaveDirs,
                    }, '保存目录'),
                  )
                  : null,
              ),
            ),
          ),

          // ── 分组 2：游戏引擎与 MCP 连接（单行摘要 + 胶囊开关 + 折叠指引） ──
          (() => {
            const eng = snap.engineInfo
            const engineTypeVal = profile.engineType || 'auto'
            const activeMcp = eng?.mcp || null
            const detection = eng?.detection || null
            const effectiveKey = eng?.effectiveEngine || 'none'
            const isAuto = engineTypeVal === 'auto'

            let detectedBrief = '未识别'
            if (effectiveKey !== 'none' && activeMcp) {
              const verText = detection && detection.detectedEngine === effectiveKey && detection.version
                ? ` ${detection.version}`
                : ''
              detectedBrief = `${activeMcp.shortName}${verText}`
            } else if (engineTypeVal === 'none') {
              detectedBrief = '不绑定'
            }

            const detectTipLines = []
            if (detection?.summary) detectTipLines.push(detection.summary)
            if (detection?.markerFile) detectTipLines.push(`特征文件：${detection.markerFile}`)
            if (detection?.uprojectPlugins?.hasModelContextProtocol) {
              detectTipLines.push('已检测到 .uproject 勾选 ModelContextProtocol 插件')
            }
            const detectTip = detectTipLines.join('\n') || '支持自动识别 UE 5.8/5.9、Unity、Godot 4 与 Cocos Creator 工程目录。'

            const mcpDotCls = !activeMcp
              ? 'is-muted'
              : activeMcp.connectionState === 'connected'
                ? 'is-ok'
                : activeMcp.connectionState === 'failed'
                  ? 'is-err'
                  : activeMcp.connectionState === 'connecting'
                    ? 'is-warn'
                    : 'is-muted'

            const mcpTipLines = activeMcp
              ? [
                `连接器：${activeMcp.serverName}（${activeMcp.toolLoading} 按需加载防 Token 膨胀）`,
                `端点 / 命令：${activeMcp.endpoint}`,
                ...(activeMcp.engineKey === 'godot'
                  ? [activeMcp.godotPath ? `GODOT_PATH：${activeMcp.godotPath}` : 'GODOT_PATH 未填写，可在「插件 → 连接器」设置']
                  : []),
                `配套技能：/${activeMcp.recommendedSkill}`,
                '需修改端口或环境变量可随时前往左侧「插件 → 连接器」。',
              ]
              : []

            return h(
              'div',
              { className: 'xhs-group', 'data-testid': 'xiahua-engine-mcp-card' },
              h(
                'div',
                { className: 'xhs-group-head' },
                h('span', { className: 'xhs-group-title' }, '游戏引擎与 MCP'),
                h(InfoTip, { text: '根据项目根目录自动识别游戏引擎，按需联动「插件 → 连接器」中的预置引擎 MCP 服务（on-demand 按需加载）。' }),
              ),
              h(
                'section',
                { className: 'xhs-card' },

                // 行 1：引擎选择
                h(
                  'div',
                  { className: 'xhs-row' },
                  h(
                    'div',
                    { className: 'xhs-row-main' },
                    h(
                      'div',
                      { className: 'xhs-label-line' },
                      h('span', { className: 'xhs-row-label' }, '项目游戏引擎'),
                      h(InfoTip, { text: detectTip }),
                    ),
                    h(
                      'div',
                      { className: 'xhs-row-meta', 'data-testid': 'xiahua-engine-detected-badge' },
                      isAuto ? `自动识别：${detectedBrief}` : `手动指定：${detectedBrief}`,
                    ),
                  ),
                  h(
                    'select',
                    {
                      className: 'xhs-select xhs-select-compact',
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
                ),

                // 行 2：MCP 连接状态 + 检测按钮 + 胶囊开关
                activeMcp
                  ? h(
                    'div',
                    { className: 'xhs-block xhs-divided' },
                    h(
                      'div',
                      { className: 'xhs-row-inner' },
                      h(
                        'div',
                        { className: 'xhs-row-main' },
                        h(
                          'div',
                          { className: 'xhs-label-line' },
                          h('span', { className: `xhs-dot ${mcpDotCls}` }),
                          h('span', { className: 'xhs-row-label' }, activeMcp.serverName),
                          h('span', { className: 'xhs-row-status', 'data-testid': 'xiahua-engine-conn-badge' }, activeMcp.connectionLabel),
                          h(InfoTip, { text: mcpTipLines.join('\n') }),
                        ),
                        h('div', { className: 'xhs-row-meta xhs-mono' }, activeMcp.endpoint),
                      ),
                      h(
                        'div',
                        { className: 'xhs-row-controls' },
                        h('button', {
                          type: 'button',
                          className: 'xhs-btn xhs-btn-sm',
                          'data-testid': 'xiahua-engine-probe-mcp',
                          disabled: engineBusy || probingEngine,
                          onClick: () => void handleProbeEngineMcp(activeMcp.engineKey),
                        }, probingEngine ? '检测中…' : '检测连接'),
                        h(Switch, {
                          checked: Boolean(activeMcp.enabled),
                          disabled: engineBusy || probingEngine,
                          ariaLabel: activeMcp.enabled ? '停用引擎 MCP' : '启用引擎 MCP',
                          testId: 'xiahua-engine-toggle-mcp',
                          onChange: (next) => void handleToggleEngineMcp(activeMcp.engineKey, next),
                        }),
                      ),
                    ),
                    probeResult
                      ? h(
                        'div',
                        {
                          className: `xhs-probe-line ${probeResult.connected ? 'is-ok' : 'is-warn'}`,
                          'data-testid': 'xiahua-engine-probe-result',
                        },
                        probeResult.message,
                      )
                      : null,
                  )
                  : null,

                // 行 3：引擎端开启指引（默认折叠，告别长篇教程占屏）
                activeMcp
                  ? h(
                    'div',
                    { className: 'xhs-disclosure xhs-divided' },
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'xhs-disclosure-trigger',
                        'aria-expanded': showEngineGuide,
                        onClick: () => setShowEngineGuide((v) => !v),
                      },
                      h('span', null, activeMcp.guideTitle || '引擎端开启指引'),
                      h(ChevronIcon, { expanded: showEngineGuide }),
                    ),
                    showEngineGuide
                      ? h(
                        'div',
                        { className: 'xhs-disclosure-body' },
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
                                  }, copiedCmd === step.copyCommand ? '已复制' : '复制'),
                                )
                                : null,
                            ),
                          ),
                        ),
                      )
                      : null,
                  )
                  : null,
              ),
            )
          })(),

          // ── 分组 3：历史配置迁移（仅在本机实际检测到历史配置目录时显示，全新用户界面保持零干扰） ──
          legacyInfo?.detected
            ? h(
            'div',
            { className: 'xhs-group', 'data-testid': 'xiahua-legacy-import-card' },
            h(
              'section',
              { className: 'xhs-card' },
              h(
                'div',
                {
                  className: 'xhs-accordion-head',
                  role: 'button',
                  tabIndex: 0,
                  'aria-expanded': showLegacyPanel,
                  onClick: () => setShowLegacyPanel((v) => !v),
                  onKeyDown: (e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      setShowLegacyPanel((v) => !v)
                    }
                  },
                },
                h(
                  'div',
                  { className: 'xhs-row-main' },
                  h(
                    'div',
                    { className: 'xhs-label-line' },
                    h('span', { className: 'xhs-row-label' }, '导入历史本地配置'),
                    h(InfoTip, {
                      text: `只读检测 ${legacyInfo.legacyDir}，绝不修改或删除原目录文件；仅导入通用目录与偏好设置。`,
                    }),
                  ),
                  h(
                    'div',
                    { className: 'xhs-row-meta' },
                    `已检测到历史配置 · ${legacyInfo.profiles?.count || 0} 套环境 · ${legacyInfo.skills?.count || 0} 个技能`,
                  ),
                ),
                h(ChevronIcon, { expanded: showLegacyPanel }),
              ),

              showLegacyPanel
                ? h(
                  'div',
                  { className: 'xhs-disclosure-body xhs-divided' },
                  snap.legacy?.error
                    ? h('div', { className: 'xhs-inline-tip' }, `检测失败：${snap.legacy.error}`)
                    : !legacyInfo?.detected
                      ? h(
                        'div',
                        { className: 'xhs-row-inner' },
                        h('span', { className: 'xhs-row-meta' }, '未检测到老版配置目录。'),
                        h('button', {
                          type: 'button',
                          className: 'xhs-btn xhs-btn-sm',
                          disabled: Boolean(snap.legacy?.loading),
                          onClick: () => void store.inspectLegacy(),
                        }, '重新检测'),
                      )
                      : h(
                        'div',
                        { className: 'xhs-legacy-body' },
                        h(
                          'div',
                          { className: 'xhs-legacy-list' },
                          // 选项 1
                          h(
                            'div',
                            { className: 'xhs-legacy-row' },
                            h(
                              'div',
                              { className: 'xhs-row-main' },
                              h(
                                'div',
                                { className: 'xhs-label-line' },
                                h('span', { className: 'xhs-sub-label' }, '项目环境与表格偏好'),
                                h(InfoTip, {
                                  text: [
                                    `环境 ${legacyInfo.profiles?.count || 0} 套 · 使用者 ${legacyInfo.tablePrefs?.userName || '未设置'} · 最近表格 ${legacyInfo.recentFiles?.count || 0} 条`,
                                    ...(legacyInfo.strippedLegacyFields?.length
                                      ? [`自动剔除废弃字段：${legacyInfo.strippedLegacyFields.join('、')}`]
                                      : []),
                                  ].join('\n'),
                                }),
                              ),
                              h(
                                'div',
                                { className: 'xhs-row-meta' },
                                `${legacyInfo.profiles?.count || 0} 套环境 · ${legacyInfo.tablePrefs?.warmupCount || 0} 预热表 · ${legacyInfo.recentFiles?.count || 0} 最近记录`,
                              ),
                            ),
                            h(Switch, {
                              checked: optProfilesAndPrefs,
                              disabled: importingLegacy,
                              ariaLabel: '导入项目环境与表格偏好',
                              onChange: setOptProfilesAndPrefs,
                            }),
                          ),
                          // 选项 2
                          h(
                            'div',
                            { className: 'xhs-legacy-row' },
                            h(
                              'div',
                              { className: 'xhs-row-main' },
                              h(
                                'div',
                                { className: 'xhs-label-line' },
                                h('span', { className: 'xhs-sub-label' }, '用户自装 Skill'),
                                h(InfoTip, { text: '安全校验后拷入新版用户技能目录，自动跳过老版内置 innerskill。' }),
                              ),
                              h(
                                'div',
                                { className: 'xhs-row-meta' },
                                (legacyInfo.skills?.count || 0) > 0
                                  ? `检测到 ${legacyInfo.skills.count} 个（${legacyInfo.skills.validNames.slice(0, 4).join('、')}）`
                                  : '未检测到可导入的自装技能',
                              ),
                            ),
                            h(Switch, {
                              checked: optSkills,
                              disabled: importingLegacy || (legacyInfo.skills?.count || 0) === 0,
                              ariaLabel: '导入用户自装 Skill',
                              onChange: setOptSkills,
                            }),
                          ),
                          // 选项 3
                          h(
                            'div',
                            { className: 'xhs-legacy-row' },
                            h(
                              'div',
                              { className: 'xhs-row-main' },
                              h(
                                'div',
                                { className: 'xhs-label-line' },
                                h('span', { className: 'xhs-sub-label' }, '历史长期记忆'),
                                h(InfoTip, { text: '默认关闭以防混入旧项目数据；开启后将去重合并到新版 memory 目录。' }),
                              ),
                              h(
                                'div',
                                { className: 'xhs-row-meta' },
                                (legacyInfo.memory?.entryCount || 0) > 0
                                  ? `检测到 ${legacyInfo.memory.entryCount} 条记录（默认不勾选）`
                                  : '未检测到可导入的记忆记录',
                              ),
                            ),
                            h(Switch, {
                              checked: optMemory,
                              disabled: importingLegacy || (legacyInfo.memory?.entryCount || 0) === 0,
                              ariaLabel: '导入历史长期记忆',
                              onChange: setOptMemory,
                            }),
                          ),
                        ),

                        legacyReport
                          ? h(
                            'div',
                            { className: 'xhs-probe-line is-ok', 'data-testid': 'xiahua-legacy-import-report' },
                            `已导入：环境 +${legacyReport.profilesImported}（合并 ${legacyReport.profilesUpdated}）· 最近表格 +${legacyReport.recentFilesImported} · Skill +${legacyReport.skillsImported?.length || 0} · 记忆 +${legacyReport.memoryEntriesImported || 0}`,
                          )
                          : null,

                        h(
                          'div',
                          { className: 'xhs-save-bar' },
                          h('button', {
                            type: 'button',
                            className: 'xhs-btn xhs-btn-sm',
                            disabled: Boolean(snap.legacy?.loading) || importingLegacy,
                            onClick: () => void store.inspectLegacy(),
                          }, '重新检测'),
                          h('button', {
                            type: 'button',
                            className: 'xhs-btn xhs-btn-sm xhs-btn-primary',
                            'data-testid': 'xiahua-legacy-import-btn',
                            disabled: importingLegacy || !legacyInfo.hasImportableData || (!optProfilesAndPrefs && !optSkills && !optMemory),
                            onClick: () => handleRunLegacyImport(),
                          }, importingLegacy ? '导入中…' : '开始导入'),
                        ),
                      ),
                )
                : null,
            ),
          )
            : null,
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
        const [showWarmupList, setShowWarmupList] = useState(false)
        const [showHeaderHeights, setShowHeaderHeights] = useState(false)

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
            { className: 'xhs-page-title-row' },
            h('h2', { className: 'xhs-page-title' }, '策划表格'),
            h('span', { className: 'xhs-title-pill' }, profile.name),
          ),

          feedback.text
            ? h(
              'div',
              { className: `xhs-banner ${feedback.kind === 'err' ? 'is-err' : 'is-ok'}` },
              h('span', null, feedback.text),
              h('button', { type: 'button', className: 'xhs-banner-close', onClick: () => setFeedback({ kind: '', text: '' }) }, '×'),
            )
            : null,

          // ── 分组 1：快搜预热与索引 ──
          h(
            'div',
            { className: 'xhs-group' },
            h(
              'div',
              { className: 'xhs-group-head' },
              h('span', { className: 'xhs-group-title' }, '快搜预热与索引'),
              h(InfoTip, { text: '勾选核心策划表在后台预建单元格级持久化索引，实现毫秒级跨表查询。' }),
            ),
            h(
              'section',
              { className: 'xhs-card' },

              // 行 1：开关 + 刷新索引
              h(
                'div',
                { className: 'xhs-row' },
                h(
                  'div',
                  { className: 'xhs-row-main' },
                  h('div', { className: 'xhs-row-label' }, '开启快搜预热'),
                  h(
                    'div',
                    { className: 'xhs-row-meta' },
                    warmupMeta.lastRefreshedAt
                      ? `上次刷新 ${formatTime(warmupMeta.lastRefreshedAt)} · 已校验 ${warmupMeta.lastIndexedCount || 0}/${warmupMeta.lastTotalTables || 0} 张`
                      : (profile.excelFolder ? '尚未手动刷新索引' : '尚未绑定表格文件夹'),
                  ),
                ),
                h(
                  'div',
                  { className: 'xhs-row-controls' },
                  h('button', {
                    type: 'button',
                    className: 'xhs-btn xhs-btn-sm',
                    disabled: refreshingIndex || saving,
                    onClick: handleRefreshIndex,
                  }, refreshingIndex ? '刷新中…' : '刷新索引'),
                  h(Switch, {
                    checked: warmupEnabled,
                    onChange: setWarmupEnabled,
                    ariaLabel: '开启快搜预热索引',
                  }),
                ),
              ),

              // 行 2：核心预热表清单（可折叠收纳）
              h(
                'div',
                { className: 'xhs-disclosure xhs-divided' },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'xhs-disclosure-trigger',
                    'aria-expanded': showWarmupList,
                    onClick: () => setShowWarmupList((v) => !v),
                  },
                  h('span', null, `预热核心表清单（已勾选 ${warmupSelected.length} 张）`),
                  h(ChevronIcon, { expanded: showWarmupList }),
                ),
                showWarmupList
                  ? h(
                    'div',
                    { className: 'xhs-disclosure-body' },
                    h(
                      'div',
                      { className: 'xhs-checklist-toolbar' },
                      h('input', {
                        type: 'text',
                        className: 'xhs-input xhs-input-sm',
                        placeholder: '筛选核心表…',
                        value: warmupSearch,
                        onChange: (e) => setWarmupSearch(e.target.value),
                      }),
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
                        ? h('div', { className: 'xhs-checklist-empty' }, '正在扫描表格目录…')
                        : filteredCandidates.length === 0
                          ? h(
                            'div',
                            { className: 'xhs-checklist-empty' },
                            profile.excelFolder
                              ? (warmupSearch ? `未找到「${warmupSearch}」` : '目录内暂无 .xlsx / .csv 文件')
                              : '尚未在「游戏项目」绑定表格文件夹',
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
                        placeholder: '手动添加相对路径（如 Skill/SkillConfig.xlsx）',
                        value: manualWarmupFile,
                        onChange: (e) => setManualWarmupFile(e.target.value),
                        onKeyDown: (e) => { if (e.key === 'Enter') addManualWarmup() },
                      }),
                      h('button', { type: 'button', className: 'xhs-btn xhs-btn-sm', onClick: addManualWarmup }, '添加'),
                    ),
                  )
                  : null,
              ),
            ),
          ),

          // ── 分组 2：视图与简洁模式 ──
          h(
            'div',
            { className: 'xhs-group' },
            h(
              'div',
              { className: 'xhs-group-head' },
              h('span', { className: 'xhs-group-title' }, '表格简洁模式'),
              h(InfoTip, { text: '配置策划日常读表与改表的个人视图偏好（使用者归属、高亮色、Sheet 过滤与行高）。' }),
            ),
            h(
              'section',
              { className: 'xhs-card' },

              // 行 1：使用者名称
              h(
                'div',
                { className: 'xhs-row' },
                h(
                  'div',
                  { className: 'xhs-label-line' },
                  h('label', { className: 'xhs-row-label' }, '使用者名称'),
                  h(InfoTip, { text: '用于表格工作台「只看自己」自动筛选、负责人行高亮以及 AI 上下文识别。' }),
                ),
                h('input', {
                  type: 'text',
                  className: 'xhs-input xhs-input-inline',
                  placeholder: '输入策划署名',
                  value: userName,
                  onChange: (e) => setUserName(e.target.value),
                }),
              ),

              // 行 2：负责行高亮色
              h(
                'div',
                { className: 'xhs-row xhs-divided' },
                h('label', { className: 'xhs-row-label' }, '负责行高亮色'),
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
                    title: '自定义颜色',
                    onChange: (e) => setPresetColor(e.target.value.toUpperCase()),
                  }),
                  h('span', { className: 'xhs-color-code' }, presetColor),
                ),
              ),

              // 行 3：禁用行列宽高拖拽
              h(
                'div',
                { className: 'xhs-row xhs-divided' },
                h(
                  'div',
                  { className: 'xhs-label-line' },
                  h('span', { className: 'xhs-row-label' }, '禁用行列宽高拖拽'),
                  h(InfoTip, { text: '防止在表头边缘点击筛选或复制时误触改变列宽与行高。' }),
                ),
                h(Switch, {
                  checked: disableResize,
                  onChange: setDisableResize,
                  ariaLabel: '禁用行列宽高拖拽',
                }),
              ),

              // 行 4：忽略 Sheet 关键词
              h(
                'div',
                { className: 'xhs-block xhs-divided' },
                h(
                  'div',
                  { className: 'xhs-label-line' },
                  h('label', { className: 'xhs-row-label' }, '忽略 Sheet 关键词'),
                  h(InfoTip, { text: '查表与建索引时自动忽略名称包含这些关键词的说明/备份工作表。' }),
                ),
                h(
                  'div',
                  { className: 'xhs-tag-list' },
                  ignoredSheetKeywords.length === 0
                    ? h('span', { className: 'xhs-tag-empty' }, '暂无')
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
                    placeholder: '添加关键词（如 注释、Template）',
                    value: newKeyword,
                    onChange: (e) => setNewKeyword(e.target.value),
                    onKeyDown: (e) => { if (e.key === 'Enter') addKeyword() },
                  }),
                  h('button', { type: 'button', className: 'xhs-btn xhs-btn-sm', onClick: addKeyword }, '添加'),
                ),
              ),

              // 行 5：自动「只看自己」表格清单
              h(
                'div',
                { className: 'xhs-block xhs-divided' },
                h(
                  'div',
                  { className: 'xhs-label-line' },
                  h('label', { className: 'xhs-row-label' }, '自动「只看自己」清单'),
                  h(InfoTip, { text: '打开此清单中的表格时，自动激活「只看自己」视图筛选（不修改原表数据）。' }),
                ),
                h(
                  'div',
                  { className: 'xhs-tag-list' },
                  autoOnlyMineFiles.length === 0
                    ? h('span', { className: 'xhs-tag-empty' }, '未指定（打开时默认显示全部行）')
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
                      h('option', { value: '' }, '从目录选择…'),
                      tablesScan.files.slice(0, 300).map((f) =>
                        h('option', { key: f.relPath, value: f.relPath }, f.relPath),
                      ),
                    )
                    : null,
                  h('input', {
                    type: 'text',
                    className: 'xhs-input xhs-input-sm',
                    placeholder: '或输入表路径（如 Item/ItemConfig.xlsx）',
                    value: manualOnlyMineFile,
                    onChange: (e) => setManualOnlyMineFile(e.target.value),
                    onKeyDown: (e) => { if (e.key === 'Enter') addOnlyMineFile(manualOnlyMineFile) },
                  }),
                  h('button', {
                    type: 'button',
                    className: 'xhs-btn xhs-btn-sm',
                    onClick: () => addOnlyMineFile(manualOnlyMineFile),
                  }, '添加'),
                ),
              ),

              // 行 6：高级表头行高设置（低频项默认折叠）
              h(
                'div',
                { className: 'xhs-disclosure xhs-divided' },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'xhs-disclosure-trigger',
                    'aria-expanded': showHeaderHeights,
                    onClick: () => setShowHeaderHeights((v) => !v),
                  },
                  h('span', null, `表头行高设置（第 1 行 ${firstHeaderRowHeight}px · 2-5 行 ${compactHeaderRowHeight}px）`),
                  h(ChevronIcon, { expanded: showHeaderHeights }),
                ),
                showHeaderHeights
                  ? h(
                    'div',
                    { className: 'xhs-disclosure-body' },
                    h(
                      'div',
                      { className: 'xhs-grid-2' },
                      h(
                        'div',
                        { className: 'xhs-field' },
                        h('label', { className: 'xhs-sub-label' }, '表头第 1 行 (px)'),
                        h('input', {
                          type: 'number',
                          className: 'xhs-input xhs-input-sm',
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
                        h('label', { className: 'xhs-sub-label' }, '表头 2-5 行 (px)'),
                        h('input', {
                          type: 'number',
                          className: 'xhs-input xhs-input-sm',
                          min: 16,
                          max: 120,
                          step: 1,
                          value: compactHeaderRowHeight,
                          onChange: (e) => setCompactHeaderRowHeight(Number(e.target.value)),
                        }),
                      ),
                    ),
                    h(
                      'div',
                      { className: 'xhs-save-bar' },
                      h('button', {
                        type: 'button',
                        className: 'xhs-btn xhs-btn-sm',
                        onClick: () => {
                          setPresetColor('#D6E4F0')
                          setFirstHeaderRowHeight(130)
                          setCompactHeaderRowHeight(20)
                          setIgnoredSheetKeywords(['readme', '说明'])
                          setDisableResize(true)
                        },
                      }, '恢复默认值'),
                    ),
                  )
                  : null,
              ),
            ),
          ),

          h(
            'div',
            { className: 'xhs-page-footer' },
            h('button', {
              type: 'button',
              className: 'xhs-btn xhs-btn-primary',
              disabled: saving,
              onClick: saveAllTableSettings,
            }, saving ? '保存中…' : '保存设置'),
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
          getProfilesState() {
            const snap = store.getSnapshot()
            const active = snap.activeProfile
            const list = Array.isArray(snap.settings?.profiles) ? snap.settings.profiles : []
            return {
              loaded: Boolean(snap.loaded),
              activeProfileId: active?.id || snap.settings?.activeProfileId || '',
              activeProfile: active
                ? {
                  id: active.id,
                  name: active.name,
                  excelFolder: active.excelFolder || '',
                  projectFolder: active.projectFolder || '',
                }
                : null,
              profiles: list.map((p) => ({
                id: p.id,
                name: p.name,
                excelFolder: p.excelFolder || '',
                projectFolder: p.projectFolder || '',
              })),
            }
          },
          async switchProfile(profileId) {
            const targetId = String(profileId || '').trim()
            if (!targetId) return { ok: false, error: '缺少分支 ID' }
            try {
              const res = await store.mutate('profile/switch', { profileId: targetId })
              return {
                ok: true,
                activeProfile: res?.activeProfile
                  ? {
                    id: res.activeProfile.id,
                    name: res.activeProfile.name,
                    excelFolder: res.activeProfile.excelFolder || '',
                    projectFolder: res.activeProfile.projectFolder || '',
                  }
                  : null,
              }
            } catch (err) {
              return { ok: false, error: err instanceof Error ? err.message : String(err) }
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
/* 1:1 对齐 DSH 原生 GeneralSection 设置页风格：大留白分组 + 极简 0.5px 卡片 + ⓘ 悬浮提示 + 单色胶囊开关 */
.xhs-page {
  display: flex;
  flex-direction: column;
  gap: 24px;
  padding: 8px 0 28px;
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

/* 页面标题行（对齐 GeneralSection .title：18px / 500） */
.xhs-page-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: -4px;
}
.xhs-page-title {
  margin: 0;
  font-size: 18px;
  line-height: 28px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary);
}
.xhs-title-pill {
  font-size: 12px;
  line-height: 20px;
  padding: 1px 8px;
  border-radius: 9999px;
  corner-shape: round;
  background: var(--dsw-alias-bg-module-platform);
  color: var(--dsw-alias-label-secondary);
}

/* 轻量 ⓘ 小感叹号悬浮/聚焦提示（收纳全部备注文案） */
.xhs-info-tip {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border-radius: 9999px;
  color: var(--dsw-alias-label-caption);
  cursor: help;
  outline: none;
  flex-shrink: 0;
  transition: color 0.12s ease, background 0.12s ease;
}
.xhs-info-tip:hover,
.xhs-info-tip:focus-visible {
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-interactive-bg-hover);
}
.xhs-info-popover {
  position: absolute;
  left: 0;
  bottom: calc(100% + 7px);
  z-index: 80;
  width: max-content;
  max-width: 280px;
  padding: 8px 10px;
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-specific-card-fill, var(--dsw-alias-bg-base));
  border: 0.5px solid var(--dsw-alias-border-l2);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.14);
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  font-weight: 400;
  line-height: 1.5;
  white-space: pre-line;
  word-break: break-word;
  pointer-events: none;
  opacity: 0;
  transform: translateY(3px);
  transition: opacity 0.14s ease, transform 0.14s ease;
}
.xhs-info-tip.is-right .xhs-info-popover {
  left: auto;
  right: 0;
}
.xhs-info-tip.is-bottom .xhs-info-popover {
  bottom: auto;
  top: calc(100% + 7px);
  transform: translateY(-3px);
}
.xhs-info-tip:hover .xhs-info-popover,
.xhs-info-tip:focus-visible .xhs-info-popover {
  opacity: 1;
  transform: translateY(0);
}

/* 顶部反馈条与首启老版导入轻提示 */
.xhs-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 12px;
  border-radius: var(--dsw-radius-md);
  font-size: 12.5px;
  background: var(--dsw-specific-sidebar-fill);
  border: 0.5px solid var(--dsw-alias-border-l2);
}
.xhs-banner.is-ok {
  color: var(--dsw-alias-state-success-primary);
}
.xhs-banner.is-err {
  color: var(--dsw-alias-state-error-primary);
}
.xhs-banner-close {
  border: none;
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  font-size: 15px;
  line-height: 1;
  cursor: pointer;
  padding: 0 4px;
}
.xhs-banner-close:hover {
  color: var(--dsw-alias-label-primary);
}
.xhs-legacy-callout {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 14px;
  border-radius: var(--dsw-radius-xl, 16px);
  background: var(--dsw-specific-sidebar-fill);
  border: 0.5px solid var(--dsw-alias-border-l2);
}
.xhs-legacy-callout-body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.xhs-legacy-callout-title {
  font-size: 13px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary);
}
.xhs-legacy-callout-desc {
  font-size: 12px;
  line-height: 1.45;
  color: var(--dsw-alias-label-tertiary);
}

/* 分组与卡片（1:1 对齐 GeneralSection .group / .groupTitle / .card） */
.xhs-group {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}
.xhs-group-head {
  display: flex;
  align-items: center;
  gap: 5px;
}
.xhs-group-title {
  font-size: 13px;
  line-height: 22px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary);
}
.xhs-card {
  display: flex;
  flex-direction: column;
  min-width: 0;
  padding: 0 16px;
  border: 0.5px solid var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l2));
  border-radius: var(--dsw-radius-xl, 16px);
  background: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-1));
}
.xhs-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 13px 0;
}
.xhs-row-inner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.xhs-block {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 13px 0;
}
.xhs-divided {
  border-top: 0.5px solid var(--dsw-alias-border-l2);
}
.xhs-row-main {
  min-width: 0;
  flex: 1 1 auto;
}
.xhs-row-label,
.xhs-field-label {
  font-size: 13.5px;
  font-weight: 400;
  color: var(--dsw-alias-label-primary);
}
.xhs-sub-label {
  font-size: 13px;
  font-weight: 400;
  color: var(--dsw-alias-label-primary);
}
.xhs-row-meta {
  margin-top: 2px;
  font-size: 12px;
  line-height: 1.45;
  color: var(--dsw-alias-label-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.xhs-row-status {
  font-size: 12px;
  color: var(--dsw-alias-label-tertiary);
}
.xhs-row-controls {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}
.xhs-label-line {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.xhs-mono {
  font-family: var(--ds-font-family-code);
  font-size: 11.5px;
}

/* 极简状态小圆点（替代满屏绿色/蓝色胶囊标签） */
.xhs-dot {
  width: 7px;
  height: 7px;
  border-radius: 9999px;
  flex-shrink: 0;
  background: var(--dsw-alias-border-l3);
}
.xhs-dot.is-ok {
  background: var(--dsw-alias-state-success-primary);
}
.xhs-dot.is-warn {
  background: var(--dsw-alias-state-warning-primary, #d97706);
}
.xhs-dot.is-err {
  background: var(--dsw-alias-state-error-primary);
}
.xhs-dot.is-muted {
  background: var(--dsw-alias-label-caption);
}

/* 表单控件与按钮（严格沿用 DSH 单色克制风格） */
.xhs-profile-row,
.xhs-path-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.xhs-btn-group {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
.xhs-select,
.xhs-input {
  height: 32px;
  padding: 0 10px;
  border-radius: var(--dsw-radius-md);
  border: 0.5px solid var(--dsw-alias-border-l2);
  background: var(--dsw-specific-input-major, var(--dsw-alias-bg-base));
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
  font-size: 13px;
  outline: none;
  min-width: 0;
  flex: 1 1 auto;
  transition: border-color 0.14s ease;
}
.xhs-select-compact {
  flex: 0 1 220px;
  max-width: 240px;
}
.xhs-input-inline {
  flex: 0 1 200px;
  max-width: 220px;
  height: 30px;
  font-size: 13px;
}
.xhs-input-sm,
.xhs-select-sm {
  height: 29px;
  font-size: 12.5px;
  border-radius: var(--dsw-radius-sm);
}
.xhs-select:focus,
.xhs-input:focus {
  border-color: var(--dsw-alias-state-business-primary);
}
.xhs-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 32px;
  padding: 0 12px;
  border-radius: var(--dsw-radius-md);
  border: 0.5px solid var(--dsw-alias-border-l2);
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.12s ease, border-color 0.12s ease;
}
.xhs-btn:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover);
  border-color: var(--dsw-alias-border-l3);
}
.xhs-btn:disabled {
  opacity: 0.42;
  cursor: not-allowed;
}
.xhs-btn.is-active {
  background: var(--dsw-alias-interactive-bg-hover);
  border-color: var(--dsw-alias-border-l3);
}
.xhs-btn-sm {
  height: 28px;
  padding: 0 10px;
  font-size: 12px;
  border-radius: var(--dsw-radius-sm);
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
.xhs-save-bar {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 4px;
}
.xhs-page-footer {
  display: flex;
  justify-content: flex-end;
  padding-bottom: 8px;
}

/* Profile 内联操作区 */
.xhs-inline-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-specific-sidebar-fill);
  border: 0.5px solid var(--dsw-alias-border-l2);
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

/* DSH 原生单色胶囊开关（告别蓝色开关） */
.xhs-switch {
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
.xhs-switch.is-on {
  background: var(--dsw-alias-button-primary-fill);
}
.xhs-switch:disabled {
  opacity: 0.42;
  cursor: not-allowed;
}
.xhs-switch-thumb {
  display: block;
  width: 15px;
  height: 15px;
  border-radius: 9999px;
  background: var(--dsw-alias-label-primary-foreground, #ffffff);
  transform: translateX(0);
  transition: transform 0.16s ease;
}
.xhs-switch.is-on .xhs-switch-thumb {
  transform: translateX(15px);
}

/* 渐进式披露折叠区 */
.xhs-disclosure-trigger,
.xhs-accordion-head {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 0;
  border: none;
  background: transparent;
  font-family: inherit;
  font-size: 12.5px;
  color: var(--dsw-alias-label-secondary);
  cursor: pointer;
  text-align: left;
  user-select: none;
  transition: color 0.12s ease;
}
.xhs-disclosure-trigger:hover {
  color: var(--dsw-alias-label-primary);
}
.xhs-disclosure-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 10px 0 14px;
}
.xhs-chevron {
  flex-shrink: 0;
  color: var(--dsw-alias-label-tertiary);
  transition: transform 0.16s ease;
}
.xhs-chevron.is-open {
  transform: rotate(90deg);
}

/* 引擎检测与折叠指引 */
.xhs-probe-line {
  font-size: 12px;
  line-height: 1.5;
  padding: 7px 10px;
  border-radius: var(--dsw-radius-sm);
  background: var(--dsw-specific-sidebar-fill);
  color: var(--dsw-alias-label-secondary);
}
.xhs-probe-line.is-ok {
  color: var(--dsw-alias-state-success-primary);
}
.xhs-probe-line.is-warn {
  color: var(--dsw-alias-state-warning-primary, #b45309);
}
.xhs-engine-guide-list {
  margin: 0;
  padding: 0 0 0 16px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.xhs-engine-guide-step-title {
  font-size: 12.5px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary);
}
.xhs-engine-guide-step-desc {
  margin-top: 2px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--dsw-alias-label-tertiary);
}
.xhs-engine-cmd-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 6px;
  flex-wrap: wrap;
}
.xhs-engine-cmd-code {
  font-family: var(--ds-font-family-code);
  font-size: 12px;
  padding: 3px 9px;
  border-radius: var(--dsw-radius-sm);
  background: var(--dsw-specific-sidebar-fill);
  border: 0.5px solid var(--dsw-alias-border-l2);
  color: var(--dsw-alias-label-primary);
  user-select: all;
}

/* 老版导入折叠内行 */
.xhs-legacy-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.xhs-legacy-list {
  display: flex;
  flex-direction: column;
}
.xhs-legacy-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 0;
}
.xhs-legacy-row + .xhs-legacy-row {
  border-top: 0.5px solid var(--dsw-alias-border-l1);
}

/* 策划表格：核心表清单、色板与标签 */
.xhs-checklist-toolbar {
  display: flex;
  align-items: center;
  gap: 6px;
}
.xhs-checklist-box {
  max-height: 168px;
  overflow-y: auto;
  border-radius: var(--dsw-radius-md);
  border: 0.5px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-base);
  padding: 4px;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.xhs-checklist-box.is-dimmed {
  opacity: 0.5;
}
.xhs-checklist-empty {
  padding: 16px 10px;
  text-align: center;
  font-size: 12px;
  color: var(--dsw-alias-label-tertiary);
}
.xhs-checklist-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 8px;
  border-radius: var(--dsw-radius-sm);
  cursor: pointer;
  font-size: 12.5px;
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
  color: var(--dsw-alias-label-primary);
}
.xhs-ext-tag {
  font-size: 10.5px;
  color: var(--dsw-alias-label-caption);
  flex-shrink: 0;
}
.xhs-grid-2 {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.xhs-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.xhs-color-row {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
}
.xhs-swatch {
  width: 20px;
  height: 20px;
  border-radius: 9999px;
  border: 1px solid var(--dsw-alias-border-l2);
  cursor: pointer;
  padding: 0;
  transition: transform 0.12s ease, box-shadow 0.12s ease;
}
.xhs-swatch:hover {
  transform: scale(1.08);
}
.xhs-swatch.is-selected {
  box-shadow: 0 0 0 2px var(--dsw-alias-bg-base), 0 0 0 3.5px var(--dsw-alias-label-primary);
}
.xhs-color-picker {
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: 5px;
  background: transparent;
  cursor: pointer;
}
.xhs-color-code {
  font-family: var(--ds-font-family-code);
  font-size: 11.5px;
  color: var(--dsw-alias-label-tertiary);
}
.xhs-tag-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  min-height: 24px;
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
`,
      },
    },
  }),
})
