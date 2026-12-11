/**
 * 虾滑 V2「关于」与 GitHub Releases 自动更新插件 — Node 宿主服务与受鉴权 HTTP/SSE 路由。
 *
 * 职责：
 * 1. 暴露 `ctx.provide('xiahuaAbout', updater)` 宿主服务；
 * 2. 注册受鉴权 HTTP/SSE 路由 `/xiahua/about/*`（状态快照、手动检查、偏好保存、流式下载、取消、启动安装、打开目录/外链、SSE 推送）；
 * 3. 启动后延迟 30 秒执行一次非阻塞自动更新检查，并每 15 分钟轮询检查是否到达用户设定的更新间隔（默认 6 小时），退出/热重载时自动清理定时器。
 */
import { XiaHuaUpdaterService } from './updater.ts'

export const name = 'xiahua-about'

const STARTUP_CHECK_DELAY_MS = 30_000
const PERIODIC_TICK_MS = 15 * 60 * 1000

async function readJsonBody(req: any): Promise<any> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buf.length
    if (total > 256 * 1024) throw new Error('请求体过大')
    chunks.push(buf)
  }
  const text = Buffer.concat(chunks, total).toString('utf8').trim()
  return text ? JSON.parse(text) : {}
}

function sendJson(res: any, status: number, payload: unknown): void {
  const body = Buffer.from(JSON.stringify(payload), 'utf8')
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': String(body.length),
  })
  res.end(body)
}

export function apply(ctx: any): void {
  const updater = new XiaHuaUpdaterService()
  ctx.provide('xiahuaAbout', updater)

  // 启动后延迟非阻塞检查 + 周期检查（不阻塞启动，卸载时自动释放）
  ctx.effect(() => {
    const runAutoCheck = () => {
      if (!updater.isDueForAutoCheck()) return
      void updater.checkForUpdates({ manual: false }).catch((err: any) => {
        ctx.logger?.warn?.(`[xiahua-about] 定期更新检查异常: ${String(err)}`)
      })
    }

    const startupTimer = setTimeout(runAutoCheck, STARTUP_CHECK_DELAY_MS)
    startupTimer.unref?.()
    const intervalTimer = setInterval(runAutoCheck, PERIODIC_TICK_MS)
    intervalTimer.unref?.()

    return () => {
      clearTimeout(startupTimer)
      clearInterval(intervalTimer)
      updater.cancelDownload()
    }
  }, 'xiahua-about: periodic update check')

  // 注册受鉴权 /xiahua/about/* 路由
  ctx.inject(['webServer'], (webCtx: any) => {
    webCtx.effect(() => {
      const sseClients = new Set<any>()
      const unsubscribe = updater.subscribe((snapshot) => {
        const line = `data: ${JSON.stringify({ type: 'state', ...snapshot })}\n\n`
        for (const res of [...sseClients]) {
          try {
            res.write(line)
          } catch {
            sseClients.delete(res)
          }
        }
      })

      const disposeRoute = webCtx.webServer.register({
        kind: 'prefix',
        path: '/xiahua/about',
        auth: 'required',
        handler: async (req: any, res: any) => {
          try {
            const url = new URL(req.url || '/', 'http://127.0.0.1')
            const subPath = url.pathname.replace(/^\/xiahua\/about\/?/, '').replace(/\/+$/, '')
            const method = String(req.method || 'GET').toUpperCase()

            if (method === 'GET' && subPath === 'events') {
              res.writeHead(200, {
                'content-type': 'text/event-stream; charset=utf-8',
                'cache-control': 'no-cache, no-transform',
                connection: 'keep-alive',
              })
              res.write(`data: ${JSON.stringify({ type: 'state', ...updater.getSnapshot() })}\n\n`)
              sseClients.add(res)
              const keepalive = setInterval(() => {
                try { res.write(': ping\n\n') } catch { clearInterval(keepalive); sseClients.delete(res) }
              }, 25_000)
              req.on('close', () => {
                clearInterval(keepalive)
                sseClients.delete(res)
              })
              return
            }

            if (method === 'GET' && (subPath === '' || subPath === 'state')) {
              sendJson(res, 200, { ok: true, ...updater.getSnapshot() })
              return
            }

            if (method === 'POST' && subPath === 'check') {
              const body = await readJsonBody(req)
              const snap = await updater.checkForUpdates({ manual: body?.manual !== false })
              sendJson(res, 200, { ok: true, ...snap })
              return
            }

            if (method === 'POST' && subPath === 'preferences') {
              const body = await readJsonBody(req)
              const snap = updater.updatePreferences({
                autoCheckEnabled: body?.autoCheckEnabled,
                checkIntervalHours: body?.checkIntervalHours,
                includePrerelease: body?.includePrerelease,
              })
              sendJson(res, 200, { ok: true, ...snap })
              return
            }

            if (method === 'POST' && subPath === 'skip') {
              const body = await readJsonBody(req)
              const snap = body?.version
                ? updater.skipVersion(String(body.version))
                : updater.clearSkippedVersion()
              sendJson(res, 200, { ok: true, ...snap })
              return
            }

            if (method === 'POST' && subPath === 'download') {
              const body = await readJsonBody(req)
              // 异步启动流式下载并立即返回当前进度快照（前端通过 SSE 接收实时进度）
              void updater.downloadLatestInstaller(typeof body?.assetName === 'string' ? body.assetName : undefined)
                .catch((err: any) => {
                  webCtx.logger?.warn?.(`[xiahua-about] 安装包下载失败: ${String(err)}`)
                })
              sendJson(res, 202, { ok: true, ...updater.getSnapshot() })
              return
            }

            if (method === 'POST' && subPath === 'download/cancel') {
              const result = updater.cancelDownload()
              sendJson(res, 200, { ...result, ...updater.getSnapshot() })
              return
            }

            if (method === 'POST' && subPath === 'install') {
              const result = updater.launchDownloadedInstaller()
              sendJson(res, 200, result)
              return
            }

            if (method === 'POST' && subPath === 'open-folder') {
              const result = updater.openUpdatesFolder()
              sendJson(res, 200, result)
              return
            }

            if (method === 'POST' && subPath === 'open-url') {
              const body = await readJsonBody(req)
              const result = updater.openRepoExternalUrl(String(body?.url || ''))
              sendJson(res, 200, result)
              return
            }

            sendJson(res, 404, { ok: false, error: `Unknown about endpoint: ${subPath}` })
          } catch (err: any) {
            sendJson(res, 400, { ok: false, error: err?.message || String(err) })
          }
        },
      })

      return () => {
        unsubscribe()
        for (const client of [...sseClients]) {
          try { client.end() } catch { /* ignore */ }
        }
        sseClients.clear()
        disposeRoute()
      }
    }, 'xiahua-about: http routes')
  })
}
