/* global window, document, fetch, EventSource, navigator */
/**
 * 虾滑 V2 原生「关于」设置页签 — DeepSeek Harness 客户端模块（./client）。
 *
 * 在 DeepSeek Harness 原生设置面板（settings.section）末尾注册一等页签「关于」（order: 99）：
 * 1. 产品名片（虾滑 XH 图标、当前版本、核心能力胶囊、GitHub / Releases / 协议 / 商业授权快捷入口）
 * 2. 软件更新（GitHub Releases）：立即检查更新、定时检查开关与周期、预发布开关、新版本更新日志、流式进度下载、一键启动安装、打开目录与跳过版本
 * 3. 运行环境与内核版本（动态读取实际安装版本 + 一键复制诊断信息）
 * 4. 版权与半开源双轨许可声明及第三方开源致谢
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

    const CAPABILITIES = [
      'DeepSeek Harness 多会话 Agent',
      '开源 Univer 表格工作台',
      '毫秒跨表检索 & 防冲突改表',
      '通用策划流程图画布',
      '双端内置浏览器 & 免费聚合搜索',
      '技能热插拔管理',
      '分层长期记忆 & AutoDream',
    ]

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

    function XiaHuaMark({ size = 44 }) {
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 64 64', fill: 'none', className: 'xha-logo', 'aria-hidden': 'true' },
        h(
          'defs',
          null,
          h(
            'linearGradient',
            { id: 'xha-mark-bg', x1: '0', y1: '0', x2: '0', y2: '1' },
            h('stop', { offset: '0%', stopColor: '#1F222A' }),
            h('stop', { offset: '100%', stopColor: '#0D0E12' }),
          ),
        ),
        h('rect', { x: '1', y: '1', width: '62', height: '62', rx: '15', fill: 'url(#xha-mark-bg)', stroke: '#FFFFFF', strokeOpacity: '0.14', strokeWidth: '1.5' }),
        h('rect', { x: '16.5', y: '17.5', width: '5.2', height: '29', rx: '1.2', fill: '#687082' }),
        h('rect', { x: '42.3', y: '17.5', width: '5.2', height: '29', rx: '1.2', fill: '#687082' }),
        h('polygon', { points: '16.5,17.5 22.8,17.5 47.5,46.5 41.2,46.5', fill: 'none', stroke: '#15171D', strokeWidth: '1.6', strokeLinejoin: 'round' }),
        h('polygon', { points: '41.2,17.5 47.5,17.5 22.8,46.5 16.5,46.5', fill: 'none', stroke: '#15171D', strokeWidth: '1.6', strokeLinejoin: 'round' }),
        h('polygon', { points: '16.5,17.5 22.8,17.5 47.5,46.5 41.2,46.5', fill: '#FFFFFF' }),
        h('polygon', { points: '41.2,17.5 47.5,17.5 22.8,46.5 16.5,46.5', fill: '#FFFFFF' }),
      )
    }

    function formatBytes(bytes) {
      const n = Number(bytes) || 0
      if (n <= 0) return '0 B'
      if (n < 1024) return `${n} B`
      if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
      return `${(n / (1024 * 1024)).toFixed(1)} MB`
    }

    function formatTime(iso) {
      if (!iso) return '尚未检查'
      const d = new Date(iso)
      if (Number.isNaN(d.getTime())) return iso
      return d.toLocaleString('zh-CN', { hour12: false })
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
      const [showNotes, setShowNotes] = useState(true)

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
        } catch { /* fallback to manual refresh */ }
        return () => {
          try { es?.close() } catch { /* ignore */ }
        }
      }, [loadState])

      useEffect(() => {
        if (!toast) return undefined
        const timer = setTimeout(() => setToast(null), 4500)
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
          else if (st === 'no-release') notify('info', '更新通道已接通，GitHub Releases 暂未发布正式版本')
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
          notify('success', '更新检查策略已保存')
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
          notify('info', '已开始从 GitHub Releases 下载安装包...')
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
          notify('info', version ? `已跳过 v${version} 的自动提醒` : '已恢复版本更新提醒')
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

      const handleCopyDiagnostics = async () => {
        if (!snap?.runtime) return
        const r = snap.runtime
        const text = [
          `产品: ${r.appName} v${r.appVersion}`,
          `DeepSeek Harness: ${r.dshVersion}`,
          `Electron: ${r.electronVersion} | Node.js: ${r.nodeVersion}`,
          `Univer: ${r.univerVersion} | ExcelJS: ${r.exceljsVersion}`,
          `平台: ${r.platform} (${r.arch})`,
          `更新源: https://github.com/${r.repo}/releases`,
        ].join('\n')
        try {
          await navigator.clipboard.writeText(text)
          notify('success', '已复制环境与版本信息到剪贴板')
        } catch {
          notify('error', '复制失败，请手动复制')
        }
      }

      if (loading && !snap) {
        return h('div', { className: 'xha-root' }, h('div', { className: 'xha-loading' }, '正在加载关于与更新信息...'))
      }

      const runtime = snap?.runtime || {}
      const st = snap?.state || {}
      const dl = snap?.download || {}
      const latest = st.latestRelease || null
      const checking = Boolean(snap?.checking || busyAction === 'check')
      const isDownloading = dl.status === 'downloading'
      const hasNewer = Boolean(snap?.hasNewer)
      const isDownloadedForLatest = Boolean(snap?.isDownloadedForLatest)

      const statusBanner = (() => {
        if (checking) {
          return { tone: 'info', badge: '检查中', title: '正在连接 GitHub Releases 查询最新版本...', detail: `更新源：${runtime.repo}` }
        }
        if (st.lastCheckStatus === 'has-update' && latest) {
          return {
            tone: 'update',
            badge: `新版本 ${latest.tagName}`,
            title: `发现可更新版本 ${latest.name || latest.tagName}`,
            detail: latest.publishedAt ? `发布时间：${formatTime(latest.publishedAt)}` : '已准备就绪，可直接从 GitHub Release 下载安装包。',
          }
        }
        if (st.lastCheckStatus === 'skipped' && latest) {
          return {
            tone: 'muted',
            badge: '已跳过',
            title: `检测到新版本 ${latest.tagName}（您已选择跳过提醒）`,
            detail: '仍可随时点击下方按钮手动下载安装，或恢复提醒。',
          }
        }
        if (st.lastCheckStatus === 'up-to-date') {
          return {
            tone: 'success',
            badge: '已是最新',
            title: `当前 v${runtime.appVersion} 已是最新版本`,
            detail: latest ? `线上最新 Release：${latest.tagName}` : '与 GitHub Releases 保持同步。',
          }
        }
        if (st.lastCheckStatus === 'no-release') {
          return {
            tone: 'info',
            badge: '通道就绪',
            title: 'GitHub Releases 自动更新通道已预留就绪',
            detail: '仓库暂未发布正式 Release；发布首个 Release 版本与安装包资产后，将自动检测并推送更新。',
          }
        }
        if (st.lastCheckStatus === 'error') {
          return {
            tone: 'error',
            badge: '检查异常',
            title: '暂时无法获取 GitHub Releases 信息',
            detail: st.lastError || '请检查网络连接后点击重试。',
          }
        }
        return {
          tone: 'muted',
          badge: '待检查',
          title: '已接入 GitHub Releases 自动更新',
          detail: '开启后台定期检查后，将在启动及周期节点自动拉取最新 Release 信息。',
        }
      })()

      return h(
        'div',
        { className: 'xha-root', 'data-testid': 'xiahua-about-section' },

        toast
          ? h('div', { className: `xha-toast is-${toast.kind}` }, toast.text)
          : null,

        // 1. 产品名片卡
        h(
          'section',
          { className: 'xha-card xha-hero-card' },
          h(
            'div',
            { className: 'xha-hero-top' },
            h(XiaHuaMark, { size: 46 }),
            h(
              'div',
              { className: 'xha-hero-meta' },
              h(
                'div',
                { className: 'xha-hero-title-row' },
                h('h2', { className: 'xha-hero-title' }, '虾滑'),
                h('span', { className: 'xha-version-pill', 'data-testid': 'xha-app-version' }, `v${runtime.appVersion || '2.0.0'}`),
                h('span', { className: 'xha-tag-subtle' }, 'V2 · DeepSeek Harness'),
              ),
              h('p', { className: 'xha-hero-desc' }, '面向游戏策划的 AI Agent 工作台 —— 集多会话策划助手、Univer 表格工作台、安全改表、流程图与长期记忆于一体。'),
            ),
          ),
          h(
            'div',
            { className: 'xha-cap-list' },
            CAPABILITIES.map((cap) => h('span', { key: cap, className: 'xha-cap-chip' }, cap)),
          ),
          h(
            'div',
            { className: 'xha-link-row' },
            h('button', { type: 'button', className: 'xha-btn xha-btn-sm', onClick: () => handleOpenUrl(runtime.repoUrl) }, 'GitHub 仓库'),
            h('button', { type: 'button', className: 'xha-btn xha-btn-sm', onClick: () => handleOpenUrl(runtime.releasesUrl) }, '查看 Releases'),
            h('button', { type: 'button', className: 'xha-btn xha-btn-sm', onClick: () => handleOpenUrl(runtime.licenseUrl) }, '查看许可协议'),
            h('button', { type: 'button', className: 'xha-btn xha-btn-sm', onClick: () => handleOpenUrl(runtime.commercialIssueUrl) }, '商业授权咨询'),
          ),
        ),

        // 2. 软件更新（GitHub Releases）
        h(
          'section',
          { className: 'xha-card', 'data-testid': 'xha-update-card' },
          h(
            'div',
            { className: 'xha-card-head' },
            h(
              'div',
              null,
              h('h3', { className: 'xha-card-title' }, '软件更新（GitHub Releases）'),
              h('p', { className: 'xha-card-sub' }, `更新源：${runtime.repo || 'gumustudio/XiaHuaAgentForGameDesigner'} · 上次检查：${formatTime(st.lastCheckedAt)}`),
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
              checking ? '检查中...' : '立即检查更新',
            ),
          ),

          // 状态条
          h(
            'div',
            { className: `xha-status-box is-${statusBanner.tone}`, 'data-testid': 'xha-update-status' },
            h('span', { className: 'xha-status-badge' }, statusBanner.badge),
            h(
              'div',
              { className: 'xha-status-body' },
              h('div', { className: 'xha-status-title' }, statusBanner.title),
              h('div', { className: 'xha-status-detail' }, statusBanner.detail),
            ),
          ),

          // 新版本详情与下载安装操作区
          hasNewer && latest
            ? h(
              'div',
              { className: 'xha-release-panel' },
              h(
                'div',
                { className: 'xha-release-actions' },
                isDownloadedForLatest
                  ? h('button', {
                    type: 'button',
                    className: 'xha-btn xha-btn-primary',
                    disabled: busyAction === 'install',
                    onClick: handleInstall,
                  }, busyAction === 'install' ? '正在启动安装...' : `立即安装 ${latest.tagName}`)
                  : latest.recommendedAsset
                    ? h('button', {
                      type: 'button',
                      className: 'xha-btn xha-btn-primary',
                      disabled: isDownloading || busyAction === 'download',
                      onClick: () => handleDownload(latest.recommendedAsset.name),
                    }, isDownloading
                      ? `下载中 ${dl.percent}%`
                      : `下载安装包（${latest.recommendedAsset.name} · ${formatBytes(latest.recommendedAsset.size)}）`)
                    : h('button', {
                      type: 'button',
                      className: 'xha-btn xha-btn-primary',
                      onClick: () => handleOpenUrl(latest.htmlUrl),
                    }, '前往 GitHub Release 下载'),
                isDownloading
                  ? h('button', { type: 'button', className: 'xha-btn', onClick: handleCancelDownload }, '取消下载')
                  : null,
                isDownloadedForLatest
                  ? h('button', { type: 'button', className: 'xha-btn', onClick: handleOpenFolder }, '打开所在文件夹')
                  : null,
                h('button', { type: 'button', className: 'xha-btn', onClick: () => handleOpenUrl(latest.htmlUrl) }, 'Release 详情页'),
                st.skippedVersion === latest.version
                  ? h('button', { type: 'button', className: 'xha-btn', onClick: () => handleSkip('') }, '恢复提醒')
                  : h('button', { type: 'button', className: 'xha-btn', onClick: () => handleSkip(latest.version) }, '跳过此版本'),
              ),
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
                    h('span', null, dl.speedBps > 0 ? `${formatBytes(dl.speedBps)}/s` : '准备中...'),
                  ),
                )
                : null,
              dl.status === 'error' && dl.error
                ? h('div', { className: 'xha-inline-error' }, `下载失败：${dl.error}`)
                : null,
              latest.body
                ? h(
                  'div',
                  { className: 'xha-notes-box' },
                  h(
                    'button',
                    { type: 'button', className: 'xha-notes-toggle', onClick: () => setShowNotes((v) => !v) },
                    showNotes ? '收起更新日志' : '展开更新日志',
                  ),
                  showNotes ? h('pre', { className: 'xha-notes-pre' }, latest.body) : null,
                )
                : null,
            )
            : null,

          // 定期自动检查策略
          h(
            'div',
            { className: 'xha-prefs-list' },
            h(
              'label',
              { className: 'xha-pref-row' },
              h(
                'div',
                { className: 'xha-pref-text' },
                h('div', { className: 'xha-pref-label' }, '启动及后台定期自动检查更新'),
                h('div', { className: 'xha-pref-hint' }, '启动后延迟静默检查，并按设定周期定期拉取 GitHub Releases 新版本信息。'),
              ),
              h('input', {
                type: 'checkbox',
                className: 'xha-checkbox',
                checked: st.autoCheckEnabled !== false,
                'data-testid': 'xha-autocheck-toggle',
                onChange: (e) => handleUpdatePrefs({ autoCheckEnabled: Boolean(e.target.checked) }),
              }),
            ),
            h(
              'div',
              { className: 'xha-pref-row' },
              h(
                'div',
                { className: 'xha-pref-text' },
                h('div', { className: 'xha-pref-label' }, '定期检查频率'),
                h('div', { className: 'xha-pref-hint' }, '两次后台自动检查之间的最小间隔，手动点击「立即检查更新」不受限。'),
              ),
              h(
                'select',
                {
                  className: 'xha-select',
                  value: String(st.checkIntervalHours || 6),
                  disabled: st.autoCheckEnabled === false,
                  'data-testid': 'xha-interval-select',
                  onChange: (e) => handleUpdatePrefs({ checkIntervalHours: Number(e.target.value) }),
                },
                h('option', { value: '1' }, '每 1 小时'),
                h('option', { value: '6' }, '每 6 小时（默认）'),
                h('option', { value: '12' }, '每 12 小时'),
                h('option', { value: '24' }, '每 24 小时'),
              ),
            ),
            h(
              'label',
              { className: 'xha-pref-row' },
              h(
                'div',
                { className: 'xha-pref-text' },
                h('div', { className: 'xha-pref-label' }, '包含预发布测试版（Pre-release）'),
                h('div', { className: 'xha-pref-hint' }, '开启后将同步检查 GitHub 上标记为 Pre-release 的 Alpha / Beta / RC 版本。'),
              ),
              h('input', {
                type: 'checkbox',
                className: 'xha-checkbox',
                checked: Boolean(st.includePrerelease),
                'data-testid': 'xha-prerelease-toggle',
                onChange: (e) => handleUpdatePrefs({ includePrerelease: Boolean(e.target.checked) }),
              }),
            ),
            h(
              'div',
              { className: 'xha-pref-row' },
              h(
                'div',
                { className: 'xha-pref-text' },
                h('div', { className: 'xha-pref-label' }, '本地安装包缓存目录'),
                h('div', { className: 'xha-pref-hint xha-mono' }, runtime.updatesDir || ''),
              ),
              h('button', { type: 'button', className: 'xha-btn xha-btn-sm', onClick: handleOpenFolder }, '打开目录'),
            ),
          ),
        ),

        // 3. 运行环境与内核版本
        h(
          'section',
          { className: 'xha-card' },
          h(
            'div',
            { className: 'xha-card-head' },
            h(
              'div',
              null,
              h('h3', { className: 'xha-card-title' }, '运行环境与内核版本'),
              h('p', { className: 'xha-card-sub' }, '实时读取当前安装包内核与依赖版本号，反馈问题时可一键复制。'),
            ),
            h('button', { type: 'button', className: 'xha-btn xha-btn-sm', onClick: handleCopyDiagnostics }, '复制环境信息'),
          ),
          h(
            'div',
            { className: 'xha-info-grid' },
            [
              ['虾滑桌面端', `v${runtime.appVersion || '-'}`],
              ['DeepSeek Harness', runtime.dshVersion || '-'],
              ['Electron / Node.js', `Electron ${runtime.electronVersion || '-'} · Node ${runtime.nodeVersion || '-'}`],
              ['表格引擎', `Univer ${runtime.univerVersion || '-'} · ExcelJS ${runtime.exceljsVersion || '-'}`],
              ['运行平台', `${runtime.platform || '-'} (${runtime.arch || '-'})`],
              ['更新配置存储', runtime.statePath || '-'],
            ].map(([label, val]) =>
              h(
                'div',
                { key: label, className: 'xha-info-item' },
                h('div', { className: 'xha-info-label' }, label),
                h('div', { className: 'xha-info-val', title: val }, val),
              ),
            ),
          ),
        ),

        // 4. 版权与半开源双轨许可声明
        h(
          'section',
          { className: 'xha-card' },
          h(
            'div',
            { className: 'xha-card-head' },
            h(
              'div',
              null,
              h('h3', { className: 'xha-card-title' }, '版权与许可声明'),
              h('p', { className: 'xha-card-sub' }, `${runtime.copyright || 'Copyright © 2026 gumustudio'} · ${runtime.licenseTitle || ''}`),
            ),
          ),
          h(
            'ul',
            { className: 'xha-license-list' },
            h('li', null, '个人学习、技术研究及非营利开源二次开发免费使用，但须显著保留原作者署名 gumustudio 与原仓库链接，且衍生开源版本须沿用相同非商用限制。'),
            h('li', null, '商业公司、游戏工作室或外包团队用于商业项目研发生产，或用于出售、SaaS、闭源商业集成，均须先联系版权方付费协商商业授权。'),
            h('li', null, '第三方开源致谢：DeepSeek Harness (MIT)、Univer (Apache-2.0)、React Flow & Dagre (MIT) 等组件均保留其原始开源协议。'),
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
  gap: 14px;
  padding-bottom: 24px;
  color: var(--dsw-alias-label-primary);
}
.xha-loading {
  padding: 28px 16px;
  text-align: center;
  font-size: 13px;
  color: var(--dsw-alias-label-tertiary);
}
.xha-toast {
  padding: 9px 12px;
  border-radius: var(--dsw-radius-md);
  font-size: 12.5px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
}
.xha-toast.is-success {
  border-color: var(--dsw-alias-state-success-primary);
  color: var(--dsw-alias-state-success-primary);
}
.xha-toast.is-error {
  border-color: var(--dsw-alias-state-error-primary);
  color: var(--dsw-alias-state-error-primary);
}
.xha-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px;
  border-radius: var(--dsw-radius-lg);
  background: var(--dsw-alias-bg-layer-1);
  border: 0.5px solid var(--dsw-alias-border-l1);
}
.xha-hero-top {
  display: flex;
  align-items: center;
  gap: 14px;
}
.xha-logo {
  flex-shrink: 0;
  display: block;
}
.xha-hero-meta {
  min-width: 0;
  flex: 1 1 auto;
}
.xha-hero-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.xha-hero-title {
  margin: 0;
  font-size: 17px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
}
.xha-version-pill {
  font-family: var(--ds-font-family-code);
  font-size: 11.5px;
  font-weight: 500;
  padding: 2px 8px;
  border-radius: 9999px;
  corner-shape: round;
  background: var(--dsw-alias-bg-module-platform);
  color: var(--dsw-alias-state-business-primary);
}
.xha-tag-subtle {
  font-size: 11.5px;
  padding: 2px 8px;
  border-radius: 9999px;
  corner-shape: round;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-secondary);
}
.xha-hero-desc {
  margin: 5px 0 0;
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--dsw-alias-label-secondary);
}
.xha-cap-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.xha-cap-chip {
  font-size: 11.5px;
  padding: 3px 9px;
  border-radius: var(--dsw-radius-sm);
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-secondary);
  border: 0.5px solid var(--dsw-alias-border-l1);
}
.xha-link-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.xha-card-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}
.xha-card-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
}
.xha-card-sub {
  margin: 3px 0 0;
  font-size: 12px;
  color: var(--dsw-alias-label-tertiary);
}
.xha-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 32px;
  padding: 0 12px;
  border-radius: var(--dsw-radius-sm);
  border: 0.5px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
}
.xha-btn:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover);
}
.xha-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.xha-btn-sm {
  height: 28px;
  padding: 0 10px;
  font-size: 12px;
}
.xha-btn-primary {
  background: var(--dsw-alias-state-business-primary);
  border-color: transparent;
  color: var(--dsw-alias-label-inverse, #ffffff);
}
.xha-btn-primary:hover:not(:disabled) {
  opacity: 0.92;
  background: var(--dsw-alias-state-business-primary);
}
.xha-status-box {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 11px 12px;
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-2);
  border: 0.5px solid var(--dsw-alias-border-l1);
}
.xha-status-box.is-update {
  border-color: var(--dsw-alias-state-business-primary);
}
.xha-status-box.is-success {
  border-color: var(--dsw-alias-state-success-primary);
}
.xha-status-box.is-error {
  border-color: var(--dsw-alias-state-error-primary);
}
.xha-status-badge {
  flex-shrink: 0;
  font-size: 11.5px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 9999px;
  corner-shape: round;
  background: var(--dsw-alias-bg-module-platform);
  color: var(--dsw-alias-label-primary);
}
.xha-status-box.is-update .xha-status-badge {
  color: var(--dsw-alias-state-business-primary);
}
.xha-status-box.is-success .xha-status-badge {
  color: var(--dsw-alias-state-success-primary);
}
.xha-status-box.is-error .xha-status-badge {
  color: var(--dsw-alias-state-error-primary);
}
.xha-status-body {
  min-width: 0;
  flex: 1 1 auto;
}
.xha-status-title {
  font-size: 13px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary);
}
.xha-status-detail {
  margin-top: 2px;
  font-size: 12px;
  line-height: 1.45;
  color: var(--dsw-alias-label-secondary);
}
.xha-release-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-2);
  border: 0.5px solid var(--dsw-alias-border-l1);
}
.xha-release-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.xha-progress-wrap {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.xha-progress-bar {
  height: 6px;
  border-radius: 9999px;
  corner-shape: round;
  background: var(--dsw-alias-border-l1);
  overflow: hidden;
}
.xha-progress-fill {
  height: 100%;
  background: var(--dsw-alias-state-business-primary);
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
.xha-notes-box {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.xha-notes-toggle {
  align-self: flex-start;
  border: none;
  background: transparent;
  padding: 0;
  font-size: 12px;
  color: var(--dsw-alias-link);
  cursor: pointer;
}
.xha-notes-pre {
  margin: 0;
  padding: 10px 12px;
  max-height: 180px;
  overflow: auto;
  border-radius: var(--dsw-radius-sm);
  background: var(--dsw-alias-bg-layer-1);
  border: 0.5px solid var(--dsw-alias-border-l1);
  font-family: var(--ds-font-family-code);
  font-size: 12px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
  color: var(--dsw-alias-label-secondary);
}
.xha-prefs-list {
  display: flex;
  flex-direction: column;
  border-top: 0.5px solid var(--dsw-alias-border-l1);
  padding-top: 4px;
}
.xha-pref-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 9px 0;
  border-bottom: 0.5px solid var(--dsw-alias-border-l1);
}
.xha-pref-row:last-child {
  border-bottom: none;
  padding-bottom: 2px;
}
.xha-pref-text {
  min-width: 0;
  flex: 1 1 auto;
}
.xha-pref-label {
  font-size: 13px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary);
}
.xha-pref-hint {
  margin-top: 2px;
  font-size: 12px;
  color: var(--dsw-alias-label-tertiary);
}
.xha-mono {
  font-family: var(--ds-font-family-code);
  font-size: 11.5px;
  word-break: break-all;
}
.xha-checkbox {
  width: 16px;
  height: 16px;
  cursor: pointer;
  accent-color: var(--dsw-alias-state-business-primary);
  flex-shrink: 0;
}
.xha-select {
  height: 30px;
  padding: 0 10px;
  border-radius: var(--dsw-radius-sm);
  border: 0.5px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
  font-size: 12.5px;
  cursor: pointer;
}
.xha-info-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.xha-info-item {
  padding: 10px 12px;
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-2);
  border: 0.5px solid var(--dsw-alias-border-l1);
  min-width: 0;
}
.xha-info-label {
  font-size: 11.5px;
  color: var(--dsw-alias-label-tertiary);
}
.xha-info-val {
  margin-top: 3px;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.xha-license-list {
  margin: 0;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--dsw-alias-label-secondary);
}
`,
      },
    },
  }),
})
