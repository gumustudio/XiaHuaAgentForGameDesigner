/**
 * 虾滑 V2 同屏真浏览器插件 — Node 宿主根服务。
 *
 * 职责：
 * 1. 通过环境变量（XIAHUA_BROWSER_CTL_URL / XIAHUA_BROWSER_CTL_TOKEN）连接 Electron 主进程原生 CDP 回环服务；
 * 2. 提供宿主服务 `ctx.xiahuaBrowserBridge` 与受鉴权状态接口 `GET /xiahua/browser/status`。
 */

export const name = 'xiahua-browser'

export function getBrowserCtlConfig(): { url: string; token: string } {
  const url = (process.env.XIAHUA_BROWSER_CTL_URL || '').trim().replace(/\/+$/, '')
  const token = (process.env.XIAHUA_BROWSER_CTL_TOKEN || '').trim()
  return { url, token }
}

export function validateHttpUrl(raw: unknown): string {
  const text = typeof raw === 'string' ? raw.trim() : ''
  if (!text) throw new Error('URL 不能为空')
  const normalized = /^https?:\/\//i.test(text) ? text : `https://${text}`
  let parsed: URL
  try {
    parsed = new URL(normalized)
  } catch {
    throw new Error(`无效的网页地址：${text}`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`仅允许打开 http/https 网页，不支持协议：${parsed.protocol}`)
  }
  return parsed.toString()
}

export async function callBrowserCtl(
  endpoint: string,
  body?: Record<string, unknown>,
  options: { method?: 'GET' | 'POST'; timeoutMs?: number } = {},
): Promise<any> {
  const { url, token } = getBrowserCtlConfig()
  if (!url || !token) {
    throw new Error('当前运行环境未连接虾滑桌面端外层浏览器控制器（请通过虾滑桌面客户端启动）。')
  }
  const method = options.method || (body === undefined ? 'GET' : 'POST')
  const timeoutMs = options.timeoutMs ?? 35000
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(`${url}${endpoint}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(method === 'POST' ? { 'content-type': 'application/json' } : {}),
      },
      ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}),
      signal: controller.signal,
    })
    const text = await res.text()
    let data: any = null
    try {
      data = text ? JSON.parse(text) : {}
    } catch {
      data = { ok: false, error: text || `HTTP ${res.status}` }
    }
    if (!res.ok || data?.ok === false) {
      throw new Error(data?.error || `浏览器控制请求失败 (HTTP ${res.status})`)
    }
    return data
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw new Error(`浏览器操控请求超时 (${endpoint})`)
    }
    throw err
  } finally {
    clearTimeout(timer)
  }
}

export function apply(ctx: any): void {
  const service = {
    getConfig: getBrowserCtlConfig,
    isAvailable: () => {
      const cfg = getBrowserCtlConfig()
      return Boolean(cfg.url && cfg.token)
    },
    call: callBrowserCtl,
    async openUrl(rawUrl: string) {
      const url = validateHttpUrl(rawUrl)
      return await callBrowserCtl('/navigate', { action: 'goto', url })
    },
  }

  ctx.provide('xiahuaBrowserBridge', service)

  ctx.inject(['webServer'], (webCtx: any) => {
    webCtx.effect(
      () => webCtx.webServer.register({
        kind: 'prefix',
        path: '/xiahua/browser',
        auth: 'required',
        handler: async (req: any, res: any) => {
          const url = new URL(req.url || '/', 'http://127.0.0.1')
          const subPath = url.pathname.replace(/^\/xiahua\/browser\/?/, '').replace(/\/+$/, '')
          const method = String(req.method || 'GET').toUpperCase()

          if (method === 'GET' && subPath === 'status') {
            const available = service.isAvailable()
            let dockStatus: any = null
            if (available) {
              try {
                dockStatus = await callBrowserCtl('/status', undefined, { method: 'GET', timeoutMs: 3000 })
              } catch {
                dockStatus = null
              }
            }
            const body = Buffer.from(JSON.stringify({
              ok: true,
              mode: 'electron-native-cdp',
              bridgeAvailable: available,
              dock: dockStatus,
            }), 'utf8')
            res.writeHead(200, {
              'content-type': 'application/json; charset=utf-8',
              'cache-control': 'no-store',
              'content-length': String(body.length),
            })
            res.end(body)
            return
          }

          const notFound = Buffer.from(JSON.stringify({ ok: false, error: `Unknown browser endpoint: ${subPath}` }), 'utf8')
          res.writeHead(404, {
            'content-type': 'application/json; charset=utf-8',
            'content-length': String(notFound.length),
          })
          res.end(notFound)
        },
      }),
      'xiahua-browser: status api',
    )
  })
}
