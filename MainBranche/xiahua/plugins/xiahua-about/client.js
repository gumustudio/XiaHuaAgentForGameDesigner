/* global window, document, fetch, EventSource, navigator */
/**
 * 虾滑 V2 原生「关于」设置页签 — DeepSeek Harness 客户端模块（./client）。
 *
 * 设计原则：对齐 DeepSeek Harness 原生设置页极简克制风格，采用渐进式披露减少视觉与信息过载：
 * 1. 顶部轻量产品头：名称、版本号、单行定位与克制文字外链；
 * 2. 软件更新主卡：单行状态 + 统一主按钮、单行自动检查开关与频率、低频项收纳至「更多选项」；
 * 3. 底部折叠信息卡：运行环境版本（支持一键复制，按需展开明细）与版权许可声明（默认单行摘要，按需展开条款）。
 */
window.__ModuleLoader__.load({
  id: 'xiahua-about',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useCallback } = React

    const SECTION_ID = 'xiahua-about'
    const API_BASE = '/xiahua/about'
    const inject = ['slots']

    function AboutNavIcon({ size = 16 }) {
      return h(
        'svg',
        {
          width: size, height: size, viewBox: '0 0 16 16', fill: 'none',
          stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round',
          'aria-hidden': 'true',
        },
        h('circle', { cx: '8', cy: '8', r: '6' }),
        h('path', { d: 'M8 7.2v3.6' }),
        h('circle', { cx: '8', cy: '5', r: '0.6', fill: 'currentColor', stroke: 'none' }),
      )
    }

    function ChevronIcon({ expanded }) {
      return h(
        'svg',
        {
          width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none',
          stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round',
          className: expanded ? 'xha-chevron is-open' : 'xha-chevron',
          'aria-hidden': 'true',
        },
        h('path', { d: 'M6 4.5 10 8l-4 3.5' }),
      )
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
          className: checked ? 'xha-switch is-on' : 'xha-switch',
          onClick: () => { if (!disabled) onChange(!checked) },
        },
        h('span', { className: 'xha-switch-thumb' }),
      )
    }

    function formatBytes(bytes) {
      const n = Number(bytes) || 0
      if (n <= 0) return '0 B'
      if (n < 1024) return `${n} B`
      if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
      return `${(n / (1024 * 1024)).toFixed(1)} MB`
    }

    function formatTimeShort(iso) {
      if (!iso) return ''
      const d = new Date(iso)
      if (Number.isNaN(d.getTime())) return iso
      const pad = (v) => String(v).padStart(2, '0')
      const now = new Date()
      const sameDay =
        d.getFullYear() === now.getFullYear()
        && d.getMonth() === now.getMonth()
        && d.getDate() === now.getDate()
      if (sameDay) return `今天 ${pad(d.getHours())}:${pad(d.getMinutes())}`
      return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`
    }

    function shortSemver(v) {
      if (!v || v === 'unknown') return '-'
      return String(v).replace(/^v/i, '').split('+')[0]
    }

    async function apiCall(subPath, options = {}) {
      const url = subPath ? `${API_BASE}/${subPath}` : `${API_BASE}/state`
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

    function AboutSection() {
      const [snap, setSnap] = useState(null)
      const [loading, setLoading] = useState(true)
      const [busyAction, setBusyAction] = useState('')
      const [toast, setToast] = useState(null)
      const [showNotes, setShowNotes] = useState(false)
      const [showAdvanced, setShowAdvanced] = useState(false)
      const [showEnvDetails, setShowEnvDetails] = useState(false)
      const [showLicenseDetails, setShowLicenseDetails] = useState(false)

      const notify = useCallback((kind, text) => {
        setToast({ kind, text })
      }, [])

      const loadState = useCallback(async () => {
        try {
          const data = await apiCall('state')
          setSnap(data)
        } catch (err) {
          notify('error', `读取关于信息失败：${err.message}`)
        } finally {
          setLoading(false)
        }
      }, [notify])

      useEffect(() => {
        void loadState()
        let es = null
        try {
          es = new EventSource(`${API_BASE}/events`)
          es.onmessage = (ev) => {
            try {
              const payload = JSON.parse(ev.data)
              if (payload && payload.runtime) setSnap(payload)
            } catch { /* ignore */ }
          }
        } catch { /* fallback */ }
        return () => {
          try { es?.close() } catch { /* ignore */ }
        }
      }, [loadState])

      useEffect(() => {
        if (!toast) return undefined
        const timer = setTimeout(() => setToast(null), 3600)
        return () => clearTimeout(timer)
      }, [toast])

      const handleCheck = async () => {
        setBusyAction('check')
        try {
          const data = await apiCall('check', { method: 'POST', body: JSON.stringify({ manual: true }) })
          setSnap(data)
          const st = data.state?.lastCheckStatus
          if (st === 'has-update') notify('success', `发现新版本 v${data.state.latestRelease?.version}`)
          else if (st === 'up-to-date') notify('success', '当前已是最新版本')
          else if (st === 'no-release') notify('info', '暂未发布正式 Release 版本')
          else if (st === 'error') notify('error', data.state?.lastError || '检查更新失败')
        } catch (err) {
          notify('error', err.message)
        } finally {
          setBusyAction('')
        }
      }

      const handleUpdatePrefs = async (patch) => {
        try {
          const data = await apiCall('preferences', { method: 'POST', body: JSON.stringify(patch) })
          setSnap(data)
        } catch (err) {
          notify('error', err.message)
        }
      }

      const handleDownload = async (assetName) => {
        setBusyAction('download')
        try {
          const data = await apiCall('download', {
            method: 'POST',
            body: JSON.stringify(assetName ? { assetName } : {}),
          })
          setSnap(data)
        } catch (err) {
          notify('error', err.message)
        } finally {
          setBusyAction('')
        }
      }

      const handleCancelDownload = async () => {
        try {
          const data = await apiCall('download/cancel', { method: 'POST', body: '{}' })
          setSnap(data)
          notify('info', '已取消下载')
        } catch (err) {
          notify('error', err.message)
        }
      }

      const handleInstall = async () => {
        setBusyAction('install')
        try {
          const data = await apiCall('install', { method: 'POST', body: '{}' })
          notify('success', data.message || '已启动安装程序')
        } catch (err) {
          notify('error', err.message)
        } finally {
          setBusyAction('')
        }
      }

      const handleOpenFolder = async () => {
        try {
          await apiCall('open-folder', { method: 'POST', body: '{}' })
        } catch (err) {
          notify('error', err.message)
        }
      }

      const handleSkip = async (version) => {
        try {
          const data = await apiCall('skip', { method: 'POST', body: JSON.stringify({ version }) })
          setSnap(data)
          notify('info', version ? `已跳过 v${version}` : '已恢复版本提醒')
        } catch (err) {
          notify('error', err.message)
        }
      }

      const handleOpenUrl = async (url) => {
        if (!url) return
        try {
          await apiCall('open-url', { method: 'POST', body: JSON.stringify({ url }) })
        } catch {
          try { window.open(url, '_blank', 'noopener,noreferrer') } catch { /* ignore */ }
        }
      }

      const handleCopyDiagnostics = async (ev) => {
        if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation()
        if (!snap?.runtime) return
        const r = snap.runtime
        const text = [
          `虾滑 v${r.appVersion}`,
          `DeepSeek Harness: ${r.dshVersion}`,
          `Electron: ${r.electronVersion} | Node: ${r.nodeVersion}`,
          `Univer: ${r.univerVersion} | ExcelJS: ${r.exceljsVersion}`,
          `平台: ${r.platform} (${r.arch})`,
        ].join('\n')
        try {
          await navigator.clipboard.writeText(text)
          notify('success', '已复制环境信息')
        } catch {
          notify('error', '复制失败')
        }
      }

      if (loading && !snap) {
        return h('div', { className: 'xha-root' }, h('div', { className: 'xha-loading' }, '正在加载...'))
      }

      const runtime = snap?.runtime || {}
      const st = snap?.state || {}
      const dl = snap?.download || {}
      const latest = st.latestRelease || null
      const checking = Boolean(snap?.checking || busyAction === 'check')
      const isDownloading = dl.status === 'downloading'
      const hasNewer = Boolean(snap?.hasNewer)
      const isDownloadedForLatest = Boolean(snap?.isDownloadedForLatest)
      const autoCheckOn = st.autoCheckEnabled !== false
      const lastCheckedShort = formatTimeShort(st.lastCheckedAt)

      const updateSummary = (() => {
        if (checking) {
          return { dot: 'info', title: '正在检查更新…', meta: '连接 GitHub Releases' }
        }
        if (st.lastCheckStatus === 'has-update' && latest) {
          return {
            dot: 'update',
            title: `发现新版本 ${latest.tagName}`,
            meta: latest.publishedAt ? `发布于 ${formatTimeShort(latest.publishedAt)}` : '可直接下载安装包更新',
          }
        }
        if (st.lastCheckStatus === 'skipped' && latest) {
          return {
            dot: 'muted',
            title: `新版本 ${latest.tagName}（已跳过提醒）`,
            meta: lastCheckedShort ? `上次检查 ${lastCheckedShort}` : '可手动下载安装',
          }
        }
        if (st.lastCheckStatus === 'up-to-date') {
          return {
            dot: 'success',
            title: '当前已是最新版本',
            meta: lastCheckedShort ? `上次检查 ${lastCheckedShort}` : '已与 GitHub Releases 同步',
          }
        }
        if (st.lastCheckStatus === 'no-release') {
          return {
            dot: 'muted',
            title: '更新通道就绪，暂未发布正式版本',
            meta: lastCheckedShort ? `上次检查 ${lastCheckedShort}` : '发布首个 Release 后将自动检测',
          }
        }
        if (st.lastCheckStatus === 'error') {
          return {
            dot: 'error',
            title: '检查更新失败',
            meta: st.lastError || '请检查网络连接后重试',
          }
        }
        return {
          dot: 'muted',
          title: 'GitHub Releases 自动更新已就绪',
          meta: '点击右侧按钮检查最新版本',
        }
      })()

      const envSummary = `DSH ${shortSemver(runtime.dshVersion)} · Electron ${shortSemver(runtime.electronVersion)} · Univer ${shortSemver(runtime.univerVersion)}`

      return h(
        'div',
        { className: 'xha-root', 'data-testid': 'xiahua-about-section' },

        toast
          ? h(
            'div',
            { className: `xha-toast is-${toast.kind}` },
            h('span', null, toast.text),
            h('button', { type: 'button', className: 'xha-toast-close', onClick: () => setToast(null) }, '×'),
          )
          : null,

        // ── 1. 极简产品头（对齐 DSH 原生设置页标题节奏，无冗余标签墙） ──
        h(
          'header',
          { className: 'xha-header' },
          h(
            'div',
            { className: 'xha-title-row' },
            h('h2', { className: 'xha-title' }, '虾滑'),
            h('span', { className: 'xha-version', 'data-testid': 'xha-app-version' }, `v${runtime.appVersion || '2.0.0'}`),
          ),
          h('p', { className: 'xha-subtitle' }, '面向游戏策划的 AI Agent 工作台'),
          h(
            'div',
            { className: 'xha-links' },
            h('button', { type: 'button', className: 'xha-link', onClick: () => handleOpenUrl(runtime.repoUrl) }, 'GitHub'),
            h('span', { className: 'xha-sep', 'aria-hidden': 'true' }, '·'),
            h('button', { type: 'button', className: 'xha-link', onClick: () => handleOpenUrl(runtime.releasesUrl) }, 'Releases'),
            h('span', { className: 'xha-sep', 'aria-hidden': 'true' }, '·'),
            h('button', { type: 'button', className: 'xha-link', onClick: () => handleOpenUrl(runtime.licenseUrl) }, '许可协议'),
            h('span', { className: 'xha-sep', 'aria-hidden': 'true' }, '·'),
            h('button', { type: 'button', className: 'xha-link', onClick: () => handleOpenUrl(runtime.commercialIssueUrl) }, '商业授权'),
          ),
        ),

        // ── 2. 软件更新（单行状态 + 单行自动检查 + 折叠低频选项） ──
        h(
          'section',
          { className: 'xha-card', 'data-testid': 'xha-update-card' },
          h(
            'div',
            { className: 'xha-row xha-update-head', 'data-testid': 'xha-update-status' },
            h(
              'div',
              { className: 'xha-row-main' },
              h(
                'div',
                { className: 'xha-status-line' },
                h('span', { className: `xha-dot is-${updateSummary.dot}`, 'aria-hidden': 'true' }),
                h('span', { className: 'xha-row-title' }, updateSummary.title),
              ),
              h('div', { className: 'xha-row-meta' }, updateSummary.meta),
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'xha-btn xha-btn-primary',
                disabled: checking || isDownloading,
                'data-testid': 'xha-check-update-btn',
                onClick: handleCheck,
              },
              checking ? '检查中…' : '检查更新',
            ),
          ),

          // 仅在检测到新版本或下载出错/进行中时按需展示操作区
          (hasNewer && latest) || isDownloading || (dl.status === 'error' && dl.error)
            ? h(
              'div',
              { className: 'xha-release-drawer' },
              hasNewer && latest
                ? h(
                  'div',
                  { className: 'xha-release-actions' },
                  isDownloadedForLatest
                    ? h('button', {
                      type: 'button',
                      className: 'xha-btn xha-btn-primary xha-btn-sm',
                      disabled: busyAction === 'install',
                      onClick: handleInstall,
                    }, busyAction === 'install' ? '正在启动…' : `立即安装 ${latest.tagName}`)
                    : latest.recommendedAsset
                      ? h('button', {
                        type: 'button',
                        className: 'xha-btn xha-btn-primary xha-btn-sm',
                        disabled: isDownloading || busyAction === 'download',
                        onClick: () => handleDownload(latest.recommendedAsset.name),
                      }, isDownloading
                        ? `下载中 ${dl.percent}%`
                        : `下载安装包（${formatBytes(latest.recommendedAsset.size)}）`)
                      : h('button', {
                        type: 'button',
                        className: 'xha-btn xha-btn-primary xha-btn-sm',
                        onClick: () => handleOpenUrl(latest.htmlUrl),
                      }, '前往下载'),
                  isDownloading
                    ? h('button', { type: 'button', className: 'xha-btn xha-btn-sm', onClick: handleCancelDownload }, '取消')
                    : null,
                  isDownloadedForLatest
                    ? h('button', { type: 'button', className: 'xha-btn xha-btn-sm', onClick: handleOpenFolder }, '打开文件夹')
                    : null,
                  st.skippedVersion === latest.version
                    ? h('button', { type: 'button', className: 'xha-btn xha-btn-sm', onClick: () => handleSkip('') }, '恢复提醒')
                    : h('button', { type: 'button', className: 'xha-btn xha-btn-sm', onClick: () => handleSkip(latest.version) }, '跳过此版本'),
                  latest.body
                    ? h('button', {
                      type: 'button',
                      className: 'xha-link',
                      onClick: () => setShowNotes((v) => !v),
                    }, showNotes ? '收起日志' : '更新日志')
                    : null,
                )
                : null,

              isDownloading
                ? h(
                  'div',
                  { className: 'xha-progress-wrap' },
                  h(
                    'div',
                    { className: 'xha-progress-bar' },
                    h('div', { className: 'xha-progress-fill', style: { width: `${Math.max(2, dl.percent || 0)}%` } }),
                  ),
                  h(
                    'div',
                    { className: 'xha-progress-meta' },
                    h('span', null, `${formatBytes(dl.receivedBytes)} / ${formatBytes(dl.totalBytes)}`),
                    h('span', null, dl.speedBps > 0 ? `${formatBytes(dl.speedBps)}/s` : '准备中…'),
                  ),
                )
                : null,

              dl.status === 'error' && dl.error
                ? h('div', { className: 'xha-inline-error' }, `下载失败：${dl.error}`)
                : null,

              hasNewer && latest?.body && showNotes
                ? h('pre', { className: 'xha-notes-pre' }, latest.body)
                : null,
            )
            : null,

          // 单行合并：自动检查更新 + 频率选择 + 胶囊开关
          h(
            'div',
            { className: 'xha-row xha-row-divided' },
            h('span', { className: 'xha-row-label' }, '自动检查更新'),
            h(
              'div',
              { className: 'xha-row-controls' },
              h(
                'select',
                {
                  className: 'xha-select',
                  value: String(st.checkIntervalHours || 6),
                  disabled: !autoCheckOn,
                  'aria-label': '自动检查频率',
                  'data-testid': 'xha-interval-select',
                  onChange: (e) => handleUpdatePrefs({ checkIntervalHours: Number(e.target.value) }),
                },
                h('option', { value: '1' }, '每 1 小时'),
                h('option', { value: '6' }, '每 6 小时'),
                h('option', { value: '12' }, '每 12 小时'),
                h('option', { value: '24' }, '每 24 小时'),
              ),
              h(Switch, {
                checked: autoCheckOn,
                ariaLabel: '自动检查更新',
                testId: 'xha-autocheck-toggle',
                onChange: (next) => handleUpdatePrefs({ autoCheckEnabled: next }),
              }),
            ),
          ),

          // 低频设置收纳到折叠区
          h(
            'div',
            { className: 'xha-disclosure-wrap' },
            h(
              'button',
              {
                type: 'button',
                className: 'xha-disclosure-trigger',
                'aria-expanded': showAdvanced,
                onClick: () => setShowAdvanced((v) => !v),
              },
              h('span', null, '更多更新选项'),
              h(ChevronIcon, { expanded: showAdvanced }),
            ),
            showAdvanced
              ? h(
                'div',
                { className: 'xha-disclosure-body' },
                h(
                  'div',
                  { className: 'xha-sub-row' },
                  h(
                    'div',
                    { className: 'xha-row-main' },
                    h('div', { className: 'xha-sub-label' }, '包含预发布测试版（Pre-release）'),
                    h('div', { className: 'xha-row-meta' }, '接收 Alpha / Beta / RC 测试构建推送'),
                  ),
                  h(Switch, {
                    checked: Boolean(st.includePrerelease),
                    ariaLabel: '包含预发布测试版',
                    testId: 'xha-prerelease-toggle',
                    onChange: (next) => handleUpdatePrefs({ includePrerelease: next }),
                  }),
                ),
                h(
                  'div',
                  { className: 'xha-sub-row' },
                  h(
                    'div',
                    { className: 'xha-row-main' },
                    h('div', { className: 'xha-sub-label' }, '安装包缓存目录'),
                    h('div', { className: 'xha-row-meta xha-mono', title: runtime.updatesDir || '' }, runtime.updatesDir || ''),
                  ),
                  h('button', { type: 'button', className: 'xha-btn xha-btn-sm', onClick: handleOpenFolder }, '打开'),
                ),
              )
              : null,
          ),
        ),

        // ── 3. 轻量折叠信息卡（运行环境 + 版权许可合并收纳，零视觉压力） ──
        h(
          'section',
          { className: 'xha-card xha-card-compact' },

          // 行 1：运行环境与版本
          h(
            'div',
            { className: 'xha-accordion-item' },
            h(
              'div',
              {
                className: 'xha-accordion-head',
                role: 'button',
                tabIndex: 0,
                'aria-expanded': showEnvDetails,
                onClick: () => setShowEnvDetails((v) => !v),
                onKeyDown: (e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    setShowEnvDetails((v) => !v)
                  }
                },
              },
              h(
                'div',
                { className: 'xha-row-main' },
                h('div', { className: 'xha-row-label' }, '运行环境与版本'),
                h('div', { className: 'xha-row-meta' }, envSummary),
              ),
              h(
                'div',
                { className: 'xha-row-controls' },
                h('button', {
                  type: 'button',
                  className: 'xha-btn xha-btn-sm',
                  onClick: handleCopyDiagnostics,
                }, '复制'),
                h(ChevronIcon, { expanded: showEnvDetails }),
              ),
            ),
            showEnvDetails
              ? h(
                'dl',
                { className: 'xha-kv-list' },
                [
                  ['虾滑客户端', `v${runtime.appVersion || '-'}`],
                  ['DeepSeek Harness', runtime.dshVersion || '-'],
                  ['Electron / Node', `${runtime.electronVersion || '-'} / ${runtime.nodeVersion || '-'}`],
                  ['表格引擎', `Univer ${runtime.univerVersion || '-'} · ExcelJS ${runtime.exceljsVersion || '-'}`],
                  ['系统平台', `${runtime.platform || '-'} (${runtime.arch || '-'})`],
                ].map(([k, v]) =>
                  h(
                    'div',
                    { key: k, className: 'xha-kv-row' },
                    h('dt', { className: 'xha-kv-key' }, k),
                    h('dd', { className: 'xha-kv-val', title: v }, v),
                  ),
                ),
              )
              : null,
          ),

          // 行 2：版权与许可
          h(
            'div',
            { className: 'xha-accordion-item xha-row-divided' },
            h(
              'div',
              {
                className: 'xha-accordion-head',
                role: 'button',
                tabIndex: 0,
                'aria-expanded': showLicenseDetails,
                onClick: () => setShowLicenseDetails((v) => !v),
                onKeyDown: (e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    setShowLicenseDetails((v) => !v)
                  }
                },
              },
              h(
                'div',
                { className: 'xha-row-main' },
                h('div', { className: 'xha-row-label' }, '版权与许可'),
                h('div', { className: 'xha-row-meta' }, `${runtime.copyright || 'Copyright © 2026 gumustudio'} · 非商用署名半开源，商用需授权`),
              ),
              h(ChevronIcon, { expanded: showLicenseDetails }),
            ),
            showLicenseDetails
              ? h(
                'ul',
                { className: 'xha-license-list' },
                h('li', null, '个人学习与非商用开源二开免费，须署名 gumustudio 并沿用相同非商用限制。'),
                h('li', null, '企业、工作室商业项目研发生产或闭源/付费集成，须先联系版权方获取商业授权。'),
                h('li', null, '致谢开源组件：DeepSeek Harness (MIT)、Univer (Apache-2.0)、React Flow & Dagre (MIT)。'),
              )
              : null,
          ),
        ),
      )
    }

    function apply(ctx) {
      ctx.effect(() => ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section',
        id: SECTION_ID,
        order: 99,
        label: () => '关于',
      }, AboutSection)), 'xiahua-about: settings section')

      ctx.effect(() => ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
        name: 'settings.section.icon',
        id: SECTION_ID,
      }, AboutNavIcon)), 'xiahua-about: settings icon')
    }

    exports.inject = inject
    exports.apply = apply
    return module.exports
  },
  meta: () => ({
    stylesheets: {
      'xiahua-about.css': {
        text: () => `
.xha-root {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding-bottom: 20px;
  color: var(--dsw-alias-label-primary);
}
.xha-loading {
  padding: 28px 16px;
  text-align: center;
  font-size: 13px;
  color: var(--dsw-alias-label-tertiary);
}
.xha-toast {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 12px;
  border-radius: var(--dsw-radius-md);
  font-size: 12.5px;
  background: var(--dsw-specific-sidebar-fill);
  border: 1px solid var(--dsw-alias-border-l2);
  color: var(--dsw-alias-label-primary);
}
.xha-toast.is-success {
  color: var(--dsw-alias-state-success-primary);
}
.xha-toast.is-error {
  color: var(--dsw-alias-state-error-primary);
}
.xha-toast-close {
  border: none;
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  cursor: pointer;
  font-size: 14px;
  line-height: 1;
  padding: 0 2px;
}

/* 1. 极简产品头 */
.xha-header {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 2px 2px 4px;
}
.xha-title-row {
  display: flex;
  align-items: baseline;
  gap: 8px;
}
.xha-title {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  letter-spacing: -0.01em;
  color: var(--dsw-alias-label-primary);
}
.xha-version {
  font-family: var(--ds-font-family-code);
  font-size: 12px;
  font-weight: 500;
  padding: 1px 7px;
  border-radius: 9999px;
  corner-shape: round;
  background: var(--dsw-alias-bg-module-platform);
  color: var(--dsw-alias-label-secondary);
}
.xha-subtitle {
  margin: 0;
  font-size: 13px;
  line-height: 1.5;
  color: var(--dsw-alias-label-secondary);
}
.xha-links {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 4px;
}
.xha-link {
  border: none;
  background: transparent;
  padding: 0;
  font-family: inherit;
  font-size: 12px;
  color: var(--dsw-alias-label-tertiary);
  cursor: pointer;
  transition: color 0.12s ease;
}
.xha-link:hover {
  color: var(--dsw-alias-label-primary);
  text-decoration: underline;
  text-underline-offset: 2px;
}
.xha-sep {
  font-size: 12px;
  color: var(--dsw-alias-border-l3);
  user-select: none;
}

/* 2. 卡片容器（对齐 DSH 原生卡片与边框体系） */
.xha-card {
  display: flex;
  flex-direction: column;
  padding: 4px 16px;
  border-radius: var(--dsw-radius-lg);
  background: var(--dsw-specific-card-fill, var(--dsw-alias-bg-layer-1));
  border: 1px solid var(--dsw-alias-border-l1);
}
.xha-card-compact {
  padding: 2px 16px;
}
.xha-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 12px 0;
}
.xha-row-divided {
  border-top: 1px solid var(--dsw-alias-border-l1);
}
.xha-row-main {
  min-width: 0;
  flex: 1 1 auto;
}
.xha-row-title {
  font-size: 13.5px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary);
}
.xha-row-label {
  font-size: 13px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary);
}
.xha-row-meta {
  margin-top: 2px;
  font-size: 12px;
  line-height: 1.45;
  color: var(--dsw-alias-label-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.xha-row-controls {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}
.xha-status-line {
  display: flex;
  align-items: center;
  gap: 8px;
}
.xha-dot {
  width: 7px;
  height: 7px;
  border-radius: 9999px;
  flex-shrink: 0;
  background: var(--dsw-alias-label-tertiary);
}
.xha-dot.is-success {
  background: var(--dsw-alias-state-success-primary);
}
.xha-dot.is-update,
.xha-dot.is-info {
  background: var(--dsw-alias-state-business-primary);
}
.xha-dot.is-error {
  background: var(--dsw-alias-state-error-primary);
}

/* 按钮与输入控件（统一 DSH 单色克制规范） */
.xha-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 31px;
  padding: 0 13px;
  border-radius: var(--dsw-radius-sm);
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-specific-input-major, var(--dsw-alias-bg-layer-2));
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.12s ease, border-color 0.12s ease;
}
.xha-btn:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover);
  border-color: var(--dsw-alias-border-l3);
}
.xha-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.xha-btn-sm {
  height: 27px;
  padding: 0 10px;
  font-size: 12px;
}
.xha-btn-primary {
  background: var(--dsw-alias-button-primary-fill);
  color: var(--dsw-alias-label-primary-foreground);
  border-color: transparent;
}
.xha-btn-primary:hover:not(:disabled) {
  background: var(--dsw-alias-button-primary-hover);
  border-color: transparent;
}
.xha-select {
  height: 28px;
  padding: 0 8px;
  border-radius: var(--dsw-radius-sm);
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-specific-input-major, var(--dsw-alias-bg-layer-2));
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
}
.xha-select:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

/* DSH 原生胶囊开关 */
.xha-switch {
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
.xha-switch.is-on {
  background: var(--dsw-alias-button-primary-fill);
}
.xha-switch:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.xha-switch-thumb {
  display: block;
  width: 15px;
  height: 15px;
  border-radius: 9999px;
  background: var(--dsw-alias-label-primary-foreground, #ffffff);
  transform: translateX(0);
  transition: transform 0.16s ease;
}
.xha-switch.is-on .xha-switch-thumb {
  transform: translateX(15px);
}

/* 按需出现的新版本下载与日志抽屉 */
.xha-release-drawer {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 0 0 12px;
}
.xha-release-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.xha-progress-wrap {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.xha-progress-bar {
  height: 5px;
  border-radius: 9999px;
  background: var(--dsw-alias-border-l1);
  overflow: hidden;
}
.xha-progress-fill {
  height: 100%;
  background: var(--dsw-alias-button-primary-fill);
  transition: width 0.2s ease;
}
.xha-progress-meta {
  display: flex;
  justify-content: space-between;
  font-size: 11.5px;
  color: var(--dsw-alias-label-tertiary);
}
.xha-inline-error {
  font-size: 12px;
  color: var(--dsw-alias-state-error-primary);
}
.xha-notes-pre {
  margin: 0;
  padding: 10px 12px;
  max-height: 160px;
  overflow: auto;
  border-radius: var(--dsw-radius-sm);
  background: var(--dsw-specific-sidebar-fill);
  border: 1px solid var(--dsw-alias-border-l1);
  font-family: var(--ds-font-family-code);
  font-size: 12px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
  color: var(--dsw-alias-label-secondary);
}

/* 渐进式披露折叠区 */
.xha-disclosure-wrap {
  border-top: 1px solid var(--dsw-alias-border-l1);
}
.xha-disclosure-trigger {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 0;
  border: none;
  background: transparent;
  font-family: inherit;
  font-size: 12px;
  color: var(--dsw-alias-label-tertiary);
  cursor: pointer;
  transition: color 0.12s ease;
}
.xha-disclosure-trigger:hover {
  color: var(--dsw-alias-label-primary);
}
.xha-disclosure-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 2px 0 12px;
}
.xha-sub-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.xha-sub-label {
  font-size: 12.5px;
  color: var(--dsw-alias-label-primary);
}
.xha-mono {
  font-family: var(--ds-font-family-code);
  font-size: 11.5px;
}

/* 底部折叠信息行 */
.xha-accordion-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 0;
  cursor: pointer;
  user-select: none;
}
.xha-chevron {
  flex-shrink: 0;
  color: var(--dsw-alias-label-tertiary);
  transition: transform 0.16s ease;
}
.xha-chevron.is-open {
  transform: rotate(90deg);
}
.xha-kv-list {
  margin: 0;
  padding: 0 0 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.xha-kv-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 16px;
  font-size: 12px;
  line-height: 1.5;
}
.xha-kv-key {
  color: var(--dsw-alias-label-tertiary);
  flex-shrink: 0;
}
.xha-kv-val {
  margin: 0;
  color: var(--dsw-alias-label-secondary);
  font-family: var(--ds-font-family-code);
  font-size: 11.5px;
  text-align: right;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.xha-license-list {
  margin: 0;
  padding: 0 0 12px 16px;
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 12px;
  line-height: 1.55;
  color: var(--dsw-alias-label-secondary);
}
`,
      },
    },
  }),
})
