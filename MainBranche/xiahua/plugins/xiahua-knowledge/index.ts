/**
 * 虾滑 V2 可视化文件夹知识库与总入口渐进式披露 — Node 宿主服务与受鉴权 HTTP API。
 *
 * 职责：
 * 1. 聚合三层知识源（只读内置预置库 + AppData 个人知识库 + 当前分支项目挂载目录）并提供 `ctx.xiahuaKnowledge` 服务；
 * 2. 监听 `ctx.xiahuaSettings` 分支环境切换，自动切换项目挂载目录并通过 SSE 推送前端实时刷新；
 * 3. 注册受鉴权的 `/xiahua/knowledge/*` 管理路由，支持文件夹/文档增删改移、导入、启停开关、
 *    一键同步刷新 `INDEX.md` 总入口目录、绑定项目文档目录与系统资源管理器打开；
 * 4. 所有启停状态与标题分块缓存仅写入 `<XIAHUA_DATA_DIR>/knowledge/cache/`，绝不污染用户游戏工程目录。
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { XiaHuaKnowledgeStore } from './kb-store.ts'

export const name = 'xiahua-knowledge'

const MAX_BODY_BYTES = 20 * 1024 * 1024 // 支持批量导入多个 .md/.txt 文档

function openDirectoryInOS(targetDir: string): void {
  if (!existsSync(targetDir)) {
    mkdirSync(targetDir, { recursive: true })
  }
  if (process.platform === 'win32') {
    const child = spawn('explorer.exe', [targetDir], { detached: true, stdio: 'ignore', windowsHide: true })
    child.unref()
    return
  }
  const cmd = process.platform === 'darwin' ? 'open' : 'xdg-open'
  const child = spawn(cmd, [targetDir], { detached: true, stdio: 'ignore' })
  child.unref()
}

function sendJson(res: any, status: number, payload: unknown): void {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(body)
}

async function readJsonBody(req: any, maxBytes = MAX_BODY_BYTES): Promise<any> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buf.length
    if (total > maxBytes) {
      throw new Error('请求体过大（单次上限 20MB）')
    }
    chunks.push(buf)
  }
  const text = Buffer.concat(chunks).toString('utf8').trim()
  if (!text) return {}
  return JSON.parse(text)
}

function getSettingsService(ctx: any) {
  return typeof ctx.get === 'function' ? ctx.get('xiahuaSettings') : ctx.xiahuaSettings
}

export function apply(ctx: any): void {
  const store = new XiaHuaKnowledgeStore({
    getActiveProfile: () => {
      const settingsSvc = getSettingsService(ctx)
      if (settingsSvc && typeof settingsSvc.getActiveProfile === 'function') {
        try {
          return settingsSvc.getActiveProfile()
        } catch {
          return null
        }
      }
      return null
    },
  })

  const sseClients = new Set<any>()
  const broadcastChanged = (reason = 'updated') => {
    if (sseClients.size === 0) return
    const line = `data: ${JSON.stringify({ type: 'changed', reason, ts: Date.now() })}\n\n`
    for (const client of [...sseClients]) {
      try {
        client.write(line)
      } catch {
        sseClients.delete(client)
      }
    }
  }

  // 订阅 xiahuaSettings 变更（切换项目分支或修改项目文档目录时实时联动）
  ctx.inject(['xiahuaSettings'], (settingsCtx: any) => {
    settingsCtx.effect(() => {
      const svc = settingsCtx.xiahuaSettings
      if (!svc || typeof svc.subscribe !== 'function') return undefined
      return svc.subscribe(() => {
        broadcastChanged('settings-changed')
      })
    }, 'xiahua-knowledge: settings subscription')
  })

  // 暴露宿主服务给 preset-context.ts（第 0/1/2 层渐进式披露）
  const service = {
    store,
    personalDir: store.personalDir,
    builtinDir: store.builtinDir,
    cacheDir: store.cacheDir,
    getSnapshot: () => store.getSnapshot(),
    buildLayer0PromptContext: () => store.buildLayer0PromptContext(),
    getEnabledTree: (options?: { scope?: string; folder?: string }) => store.getEnabledTree(options),
    getDocumentOutline: (path: string) => store.getDocumentOutline(path, true),
    readDocument: (
      path: string,
      options?: { heading?: string; startLine?: number; endLine?: number; maxChars?: number },
    ) => store.readDocument(path, { ...options, requireEnabled: true }),
    searchDocuments: (query: string, options?: { scope?: string; limit?: number }) =>
      store.searchDocuments(query, options),
  }

  ctx.provide('xiahuaKnowledge', service)

  // 注册受鉴权的 /xiahua/knowledge/* 管理接口
  const handleApi = async (req: any, res: any) => {
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      const subPath = url.pathname.replace(/^\/xiahua\/knowledge\/?/, '').replace(/\/+$/, '')
      const method = String(req.method || 'GET').toUpperCase()

      if (method === 'GET' && subPath === 'events') {
        res.writeHead(200, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache, no-transform',
          connection: 'keep-alive',
        })
        res.write(`data: ${JSON.stringify({ type: 'connected', ts: Date.now() })}\n\n`)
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

      if (method === 'GET' && subPath === '') {
        sendJson(res, 200, store.getSnapshot())
        return
      }

      if (method === 'GET' && subPath === 'doc') {
        const target = url.searchParams.get('path') || 'INDEX.md'
        sendJson(res, 200, store.readDocumentForUi(target))
        return
      }

      if (method === 'GET' && subPath === 'search') {
        const q = url.searchParams.get('q') || ''
        const scope = url.searchParams.get('scope') || 'all'
        const limit = Number(url.searchParams.get('limit') || 10)
        sendJson(res, 200, { ok: true, ...store.searchDocuments(q, { scope, limit }) })
        return
      }

      if (method === 'GET' && subPath === 'layer0-preview') {
        const text = store.buildLayer0PromptContext()
        sendJson(res, 200, {
          ok: true,
          text,
          lines: text ? text.split('\n').length : 0,
          bytes: Buffer.byteLength(text, 'utf8'),
        })
        return
      }

      if (method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'Method Not Allowed' })
        return
      }

      const body = (await readJsonBody(req)) ?? {}

      if (subPath === 'project-mount' || [body.path, body.from, body.to, body.parentPath, body.targetPath]
        .some(value => /^project(?:[\\/]|$)/i.test(String(value || '').trim()))) {
        store.assertMount(body.mountId)
      }

      if (subPath === 'doc/save') {
        const doc = store.saveDocument(String(body?.path || ''), String(body?.content ?? ''), body.revision)
        broadcastChanged('doc-saved')
        sendJson(res, 200, { ok: true, doc, snapshot: store.getSnapshot() })
        return
      }

      if (subPath === 'doc/create') {
        const doc = store.createDocument(
          String(body?.parentPath || 'personal'),
          String(body?.name || ''),
          typeof body?.content === 'string' ? body.content : undefined,
        )
        broadcastChanged('doc-created')
        sendJson(res, 200, { ok: true, doc, snapshot: store.getSnapshot() })
        return
      }

      if (subPath === 'folder/create') {
        const created = store.createFolder(String(body?.parentPath || 'personal'), String(body?.name || ''))
        broadcastChanged('folder-created')
        sendJson(res, 200, { ok: true, ...created, snapshot: store.getSnapshot() })
        return
      }

      if (subPath === 'rename') {
        const moved = store.renameOrMove(String(body?.from || ''), String(body?.to || ''))
        broadcastChanged('entry-moved')
        sendJson(res, 200, { ok: true, ...moved, snapshot: store.getSnapshot() })
        return
      }

      if (subPath === 'delete') {
        const deleted = store.deleteEntry(String(body?.path || ''))
        if (!deleted.deleted) throw new Error(deleted.error)
        broadcastChanged('entry-deleted')
        sendJson(res, 200, { ok: true, ...deleted, snapshot: store.getSnapshot() })
        return
      }

      if (subPath === 'toggle') {
        const kind = body?.kind === 'folder' ? 'folder' : 'file'
        const updated = store.setEnabled(String(body?.path || ''), kind, Boolean(body?.enabled))
        broadcastChanged('entry-toggled')
        sendJson(res, 200, { ok: true, ...updated, snapshot: store.getSnapshot() })
        return
      }

      if (subPath === 'index/sync') {
        const doc = store.syncIndexFromTree()
        broadcastChanged('index-synced')
        sendJson(res, 200, { ok: true, doc, snapshot: store.getSnapshot() })
        return
      }

      if (subPath === 'import-files') {
        const files = Array.isArray(body?.files) ? body.files : []
        const result = store.importUploadedFiles(String(body?.targetPath || 'personal'), files)
        broadcastChanged('files-imported')
        sendJson(res, 200, { ok: true, ...result, snapshot: store.getSnapshot() })
        return
      }

      if (subPath === 'import-folder') {
        let sourceDir = typeof body?.sourceDir === 'string' ? body.sourceDir.trim() : ''
        if (!sourceDir) {
          const settingsSvc = getSettingsService(ctx)
          if (!settingsSvc || typeof settingsSvc.pickDirectory !== 'function') {
            sendJson(res, 400, { ok: false, error: '当前环境不支持原生目录选择器，请传入 sourceDir 路径' })
            return
          }
          const picked = await settingsSvc.pickDirectory('选择要导入到知识库的文档文件夹', '')
          if (!picked || picked.canceled || !picked.path) {
            sendJson(res, 200, { ok: true, canceled: true, snapshot: store.getSnapshot() })
            return
          }
          sourceDir = picked.path
        }
        // 选择目录期间可能已切换项目。重新核对实际写入的挂载目录。
        if (/^project(?:[\\/]|$)/i.test(String(body.targetPath || '').trim())) store.assertMount(body.mountId)
        const result = store.importLocalDirectory(sourceDir, String(body?.targetPath || 'personal'))
        broadcastChanged('folder-imported')
        sendJson(res, 200, { ok: true, canceled: false, sourceDir, ...result, snapshot: store.getSnapshot() })
        return
      }

      if (subPath === 'project-mount') {
        const settingsSvc = getSettingsService(ctx)
        if (!settingsSvc || typeof settingsSvc.setProfileKnowledgeFolder !== 'function') {
          sendJson(res, 500, { ok: false, error: 'xiahuaSettings 宿主服务未就绪' })
          return
        }

        if (typeof body?.projectReadonly === 'boolean') {
          store.setProjectReadonly(body.projectReadonly)
        }

        if (body?.pick === true) {
          const cur = settingsSvc.getActiveProfile()?.knowledgeFolder || settingsSvc.getActiveProfile()?.projectFolder || ''
          const picked = await settingsSvc.pickDirectory('选择要挂载到当前项目分支的策划文档文件夹', cur)
          if (!picked || picked.canceled || !picked.path) {
            sendJson(res, 200, { ok: true, canceled: true, snapshot: store.getSnapshot() })
            return
          }
          store.assertMount(body.mountId)
          settingsSvc.setProfileKnowledgeFolder(picked.path)
        } else if (typeof body?.folder === 'string') {
          settingsSvc.setProfileKnowledgeFolder(body.folder)
        }

        broadcastChanged('project-mount-updated')
        sendJson(res, 200, { ok: true, canceled: false, snapshot: store.getSnapshot() })
        return
      }

      if (subPath === 'open-dir') {
        const targetDir = store.resolveOsFolder(String(body?.scope || 'personal'))
        openDirectoryInOS(targetDir)
        sendJson(res, 200, { ok: true, dir: targetDir })
        return
      }

      sendJson(res, 404, { ok: false, error: `Unknown knowledge endpoint: ${subPath}` })
    } catch (err: any) {
      sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  }

  ctx.inject(['webServer'], (webCtx: any) => {
    webCtx.effect(
      () => {
        const dispose = webCtx.webServer.register({
          kind: 'prefix',
          path: '/xiahua/knowledge',
          auth: 'required',
          handler: handleApi,
        })
        return () => {
          for (const client of [...sseClients]) {
            try { client.end() } catch { /* ignore */ }
          }
          sseClients.clear()
          dispose()
        }
      },
      'xiahua-knowledge: http api',
    )
  })
}
