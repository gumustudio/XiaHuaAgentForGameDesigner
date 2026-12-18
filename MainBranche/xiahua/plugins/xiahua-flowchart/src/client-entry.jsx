/* global window, EventSource */
/**
 * 虾滑 V2 流程图客户端桥接模块（运行于 DSH Webview 内）。
 *
 * 流程图主画布已整体升级为外层桌面壳的「独立流程图工作台」全幅页面（#flowchart-layer，与 Univer 同级），
 * 不再占用 DSH 对话区右侧边栏。本模块负责：
 * 1. 订阅同源受鉴权 SSE `/xiahua/flowchart/events`，当 AI 调用 `xiahua_flowchart` 生成或修改流程图时，
 *    通过 `window.__XIAHUA_HOST_IPC__.notifyFlowchartEvent` 零延迟通知外层独立流程图页面热刷新并点亮顶栏小绿点；
 * 2. 暴露兼容桥接 `window.__XIAHUA_FLOWCHART_BRIDGE__`。
 */

const API_BASE = '/xiahua/flowchart'

export const name = 'xiahua-flowchart'

export function apply(ctx) {
  let latestEvent = null

  ctx.effect(() => {
    if (typeof EventSource === 'undefined') return undefined
    let es = null
    let closed = false
    let timer = null

    const connect = () => {
      if (closed) return
      try {
        es = new EventSource(`${API_BASE}/events`)
        es.onmessage = (event) => {
          try {
            const payload = JSON.parse(event.data)
            if (!payload || payload.type === 'ready') return
            latestEvent = payload
            window.__XIAHUA_HOST_IPC__?.notifyFlowchartEvent?.(payload)
          } catch {
            // ignore
          }
        }
        es.onerror = () => {
          try { es?.close() } catch { /* ignore */ }
          es = null
          if (!closed) timer = setTimeout(connect, 3000)
        }
      } catch {
        // ignore
      }
    }

    connect()
    return () => {
      closed = true
      if (timer) clearTimeout(timer)
      try { es?.close() } catch { /* ignore */ }
    }
  }, 'xiahua-flowchart: sse host bridge')

  ctx.effect(() => {
    const bridge = {
      openFlowchart(file) {
        window.__XIAHUA_HOST_IPC__?.openFlowchartPage?.({ file: typeof file === 'string' ? file : '' })
        return { ok: true, standalone: true }
      },
      toggleFlowchart() {
        window.__XIAHUA_HOST_IPC__?.openFlowchartPage?.({})
        return { ok: true, standalone: true }
      },
      getState() {
        return { standalone: true, latestEvent }
      },
    }
    window.__XIAHUA_FLOWCHART_BRIDGE__ = bridge
    return () => {
      if (window.__XIAHUA_FLOWCHART_BRIDGE__ === bridge) {
        delete window.__XIAHUA_FLOWCHART_BRIDGE__
      }
    }
  }, 'xiahua-flowchart: bridge')
}
