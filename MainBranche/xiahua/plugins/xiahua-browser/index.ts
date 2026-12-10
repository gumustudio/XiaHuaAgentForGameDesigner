/**
 * 虾滑 V2 双端浏览器插件 — Node 宿主根服务。
 *
 * 职责：
 * 1. 自动探测本机已安装的 Chrome 或 Microsoft Edge（msedge.exe）可执行文件路径，无需额外下载 Playwright Chromium；
 * 2. 提供受鉴权的 SSE 通道 `/xiahua/browser/events` 与宿主服务 `ctx.xiahuaBrowserBridge`，
 *    供 AI 工具 `xiahua_open_browser` 将指定 HTTP(S) 网页实时弹到右侧原生浏览器面板给策划查看。
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'

export const name = 'xiahua-browser'

export function detectChromiumExecutable(): string | undefined {
  const override = (process.env.XIAHUA_BROWSER_EXECUTABLE || process.env.DSH_BROWSER_EXECUTABLE || '').trim()
  if (override && existsSync(override)) return override

  const candidates: string[] = []
  if (process.platform === 'win32') {
    const pf = process.env['ProgramFiles'] || 'C:\\Program Files'
    const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'
    const localAppData = process.env['LOCALAPPDATA'] || ''
    candidates.push(
      join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      ...(localAppData ? [join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe')] : []),
      join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      ...(localAppData ? [join(localAppData, 'Microsoft', 'Edge', 'Application', 'msedge.exe')] : []),
    )
  } else if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    )
  } else {
    candidates.push(
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/microsoft-edge',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
    )
  }

  for (const p of candidates) {
    try {
      if (p && existsSync(p)) return p
    } catch {
      // ignore stat errors
    }
  }
  return undefined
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

export function apply(ctx: any): void {
  const sseClients = new Set<any>()
  const executablePath = detectChromiumExecutable()

  const broadcast = (payload: Record<string, unknown>) => {
    const line = `data: ${JSON.stringify(payload)}\n\n`
    for (const res of [...sseClients]) {
      try {
        res.write(line)
      } catch {
        sseClients.delete(res)
      }
    }
  }

  const service = {
    executablePath,
    openUrlInSidebar(rawUrl: string): { url: string; deliveredClients: number } {
      const url = validateHttpUrl(rawUrl)
      broadcast({ type: 'open-url', url, at: Date.now() })
      return { url, deliveredClients: sseClients.size }
    },
  }

  ctx.provide('xiahuaBrowserBridge', service)

  ctx.inject(['webServer'], (webCtx: any) => {
    webCtx.effect(
      () => {
        const dispose = webCtx.webServer.register({
          kind: 'prefix',
          path: '/xiahua/browser',
          auth: 'required',
          handler: (req: any, res: any) => {
            const url = new URL(req.url || '/', 'http://127.0.0.1')
            const subPath = url.pathname.replace(/^\/xiahua\/browser\/?/, '').replace(/\/+$/, '')
            const method = String(req.method || 'GET').toUpperCase()

            if (method === 'GET' && subPath === 'events') {
              res.writeHead(200, {
                'content-type': 'text/event-stream; charset=utf-8',
                'cache-control': 'no-cache, no-transform',
                connection: 'keep-alive',
              })
              res.write(`data: ${JSON.stringify({ type: 'ready', hasChromium: Boolean(executablePath) })}\n\n`)
              sseClients.add(res)
              const keepalive = setInterval(() => {
                try {
                  res.write(': ping\n\n')
                } catch {
                  clearInterval(keepalive)
                  sseClients.delete(res)
                }
              }, 25000)
              req.on('close', () => {
                clearInterval(keepalive)
                sseClients.delete(res)
              })
              return
            }

            if (method === 'GET' && subPath === 'status') {
              const body = Buffer.from(JSON.stringify({
                ok: true,
                hasChromium: Boolean(executablePath),
                executablePath: executablePath || null,
                connectedClients: sseClients.size,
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
            res.writeHead(404, { 'content-type': 'application/json; charset=utf-8', 'content-length': String(notFound.length) })
            res.end(notFound)
          },
        })
        return () => {
          for (const res of [...sseClients]) {
            try { res.end() } catch { /* ignore */ }
          }
          sseClients.clear()
          if (typeof dispose === 'function') dispose()
        }
      },
      'xiahua-browser: sse & status api',
    )
  })
}
