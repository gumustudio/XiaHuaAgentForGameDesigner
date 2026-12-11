/* global window */
/**
 * 虾滑 V2 同屏真浏览器插件 — DSH 客户端轻量桥接（./client）。
 *
 * 原 DSH 内部 `ui-sidebar-browser`（iframe 退化版）已停用；
 * 此模块零依赖暴露 `window.__XIAHUA_BROWSER_BRIDGE__`，将打开/切换请求直接转发至外层 Electron 分屏真浏览器面板。
 */
window.__ModuleLoader__.load({
  id: 'xiahua-browser',
  factory: () => {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    const inject = []

    function apply(ctx) {
      const openBrowser = (url) => {
        const cleanUrl = typeof url === 'string' ? url.trim() : ''
        const hostIpc = window.__XIAHUA_HOST_IPC__
        if (hostIpc && typeof hostIpc.openBrowserDock === 'function') {
          hostIpc.openBrowserDock(cleanUrl)
          return { ok: true, mode: 'outer-dock', url: cleanUrl }
        }
        return { ok: false, reason: 'host-ipc-unavailable' }
      }

      const toggleBrowser = () => {
        const hostIpc = window.__XIAHUA_HOST_IPC__
        if (hostIpc && typeof hostIpc.toggleBrowserDock === 'function') {
          hostIpc.toggleBrowserDock()
          return { ok: true, mode: 'outer-dock' }
        }
        return { ok: false, reason: 'host-ipc-unavailable' }
      }

      ctx.effect(() => {
        const bridge = {
          openBrowser,
          toggleBrowser,
          getState() {
            return {
              mode: 'outer-dock',
              available: Boolean(window.__XIAHUA_HOST_IPC__?.openBrowserDock),
            }
          },
        }
        window.__XIAHUA_BROWSER_BRIDGE__ = bridge
        return () => {
          if (window.__XIAHUA_BROWSER_BRIDGE__ === bridge) {
            delete window.__XIAHUA_BROWSER_BRIDGE__
          }
        }
      }, 'xiahua-browser: outer-dock bridge')
    }

    exports.name = 'xiahua-browser'
    exports.inject = inject
    exports.apply = apply
    return module.exports
  },
})
