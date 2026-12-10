/* global window, EventSource */
/**
 * 虾滑 V2 双端浏览器插件 — DeepSeek Harness 客户端桥接模块（./client）。
 *
 * 职责：
 * 1. 暴露 window.__XIAHUA_BROWSER_BRIDGE__ 供外层桌面壳顶栏「🌐 浏览器」按钮一键打开/切换 DSH 右侧原生浏览器标签页；
 * 2. 订阅宿主 SSE `/xiahua/browser/events`，当 AI 调用 `xiahua_open_browser` 时自动在右侧浏览器标签页打开指定 URL。
 */
window.__ModuleLoader__.load({
  id: 'xiahua-browser',
  factory: () => {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    const BROWSER_KIND = 'browser'
    const inject = ['sidebarRight']

    function apply(ctx) {
      const ensureConversationVisible = () => {
        try {
          const layout = ctx.get('layout')
          if (layout?.panelInfo?.getSnapshot?.()?.activePanelId !== null) {
            layout?.selectPanel?.(null)
          }
        } catch {
          // ignore
        }
      }

      const openBrowserTab = (url) => {
        ensureConversationVisible()
        const mounted = ctx.sidebarRight.mounted.getSnapshot()
        if (!mounted) return { ok: false, reason: 'no-session' }
        try {
          const cleanUrl = typeof url === 'string' && url.trim() ? url.trim() : undefined
          ctx.sidebarRight.openTab(
            BROWSER_KIND,
            cleanUrl ? { params: { url: cleanUrl } } : undefined,
          )
          return { ok: true, expanded: true, url: cleanUrl || '' }
        } catch (err) {
          return { ok: false, reason: err instanceof Error ? err.message : String(err) }
        }
      }

      const toggleBrowserTab = () => {
        ensureConversationVisible()
        const mounted = ctx.sidebarRight.mounted.getSnapshot()
        if (!mounted) return { ok: false, reason: 'no-session' }
        try {
          const expanded = ctx.sidebarRight.isExpanded()
          const active = ctx.sidebarRight.active()
          if (expanded && active?.kind === BROWSER_KIND) {
            ctx.sidebarRight.toggleExpanded()
            return { ok: true, expanded: false }
          }
          ctx.sidebarRight.openTab(BROWSER_KIND)
          return { ok: true, expanded: true }
        } catch (err) {
          return { ok: false, reason: err instanceof Error ? err.message : String(err) }
        }
      }

      // 1. 暴露给外层 Electron 顶栏 🌐 按钮的轻量桥接
      ctx.effect(() => {
        const bridge = {
          openBrowser: openBrowserTab,
          toggleBrowser: toggleBrowserTab,
          getState() {
            try {
              const mounted = Boolean(ctx.sidebarRight.mounted.getSnapshot())
              const expanded = Boolean(mounted && ctx.sidebarRight.isExpanded())
              const activeKind = mounted ? ctx.sidebarRight.active()?.kind : undefined
              return { mounted, expanded, activeKind }
            } catch {
              return { mounted: false, expanded: false, activeKind: undefined }
            }
          },
        }
        window.__XIAHUA_BROWSER_BRIDGE__ = bridge
        return () => {
          if (window.__XIAHUA_BROWSER_BRIDGE__ === bridge) {
            delete window.__XIAHUA_BROWSER_BRIDGE__
          }
        }
      }, 'xiahua-browser: window bridge')

      // 2. 订阅宿主 SSE：AI 调用 xiahua_open_browser 时自动弹开右侧原生浏览器标签页
      ctx.effect(() => {
        if (typeof EventSource === 'undefined') return undefined
        let es = null
        let closed = false
        let reconnectTimer = null

        const connect = () => {
          if (closed) return
          try {
            es = new EventSource('/xiahua/browser/events')
            es.onmessage = (event) => {
              try {
                const payload = JSON.parse(event.data)
                if (payload?.type === 'open-url' && typeof payload.url === 'string') {
                  openBrowserTab(payload.url)
                }
              } catch {
                // ignore malformed payload
              }
            }
            es.onerror = () => {
              try { es?.close() } catch { /* ignore */ }
              es = null
              if (!closed) {
                reconnectTimer = setTimeout(connect, 3000)
              }
            }
          } catch {
            // ignore
          }
        }

        connect()
        return () => {
          closed = true
          if (reconnectTimer) clearTimeout(reconnectTimer)
          try { es?.close() } catch { /* ignore */ }
        }
      }, 'xiahua-browser: sse listener')
    }

    exports.name = 'xiahua-browser'
    exports.inject = inject
    exports.apply = apply
    return module.exports
  },
})
