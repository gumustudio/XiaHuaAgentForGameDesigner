/**
 * 虾滑 V2 通用流程图插件 — Node 宿主服务与受鉴权 HTTP / SSE 接口。
 *
 * 职责：
 * 1. 管理当前工作区 `flowcharts/` 目录下的 `.flow.json` 文件（列表 / 读取 / 原子保存 / 新建 / 重命名 / 删除）；
 * 2. 提供 `ctx.provide('xiahuaFlowchart', ...)` 供 AI 工具 `xiahua_flowchart` 与前端共享同一套读写与校验；
 * 3. 通过 SSE `/xiahua/flowchart/events` 将 AI 新生成或更新的流程图实时推送到右侧画布。
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, join, resolve, sep } from 'node:path'
import { createStarterFlowDocument, normalizeFlowDocument, type FlowDocument } from './schema.ts'

export const name = 'xiahua-flowchart'

const FLOW_DIR_NAME = 'flowcharts'
const FLOW_EXT = '.flow.json'

function sanitizeFlowFileName(raw: unknown): string {
  const input = String(raw || '').trim()
  const base = basename(input.replace(/\\/g, '/'))
    .replace(/\.flow\.json$/i, '')
    .replace(/\.json$/i, '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 80)
  if (!base) throw new Error('流程图名称不能为空')
  return `${base}${FLOW_EXT}`
}

function resolveFlowDir(cwd: string): string {
  const clean = String(cwd || '').trim()
  if (!clean) throw new Error('缺少当前工作区目录（cwd）')
  return join(resolve(clean), FLOW_DIR_NAME)
}

function resolveSafeFlowPath(cwd: string, rawFile: unknown): { dir: string; fileName: string; filePath: string } {
  const dir = resolveFlowDir(cwd)
  const fileName = sanitizeFlowFileName(rawFile)
  const filePath = resolve(dir, fileName)
  const dirPrefix = dir.endsWith(sep) ? dir : `${dir}${sep}`
  if (!filePath.startsWith(dirPrefix)) {
    throw new Error('拒绝访问 flowcharts 目录之外的文件')
  }
  return { dir, fileName, filePath }
}

function atomicWriteJson(filePath: string, data: unknown): void {
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`
  writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8')
  try {
    renameSync(tmp, filePath)
  } catch {
    writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8')
    try { rmSync(tmp, { force: true }) } catch { /* ignore */ }
  }
}

async function readJsonBody(req: any): Promise<any> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buf.length
    if (total > 2 * 1024 * 1024) throw new Error('请求体过大')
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
  const sseClients = new Set<any>()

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
    list(cwd: string) {
      const dir = resolveFlowDir(cwd)
      if (!existsSync(dir)) {
        return { dir, files: [] }
      }
      const entries = readdirSync(dir, { withFileTypes: true })
      const files: Array<{
        file: string
        title: string
        direction: string
        nodeCount: number
        edgeCount: number
        updatedAt: string
        mtimeMs: number
      }> = []

      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.toLowerCase().endsWith(FLOW_EXT)) continue
        const full = join(dir, entry.name)
        try {
          const st = statSync(full)
          const raw = JSON.parse(readFileSync(full, 'utf8'))
          files.push({
            file: entry.name,
            title: String(raw?.title || entry.name.replace(/\.flow\.json$/i, '')),
            direction: raw?.direction === 'LR' ? 'LR' : 'TB',
            nodeCount: Array.isArray(raw?.nodes) ? raw.nodes.length : 0,
            edgeCount: Array.isArray(raw?.edges) ? raw.edges.length : 0,
            updatedAt: String(raw?.updatedAt || new Date(st.mtimeMs).toISOString()),
            mtimeMs: st.mtimeMs,
          })
        } catch {
          files.push({
            file: entry.name,
            title: entry.name.replace(/\.flow\.json$/i, ''),
            direction: 'TB',
            nodeCount: 0,
            edgeCount: 0,
            updatedAt: '',
            mtimeMs: 0,
          })
        }
      }

      files.sort((a, b) => b.mtimeMs - a.mtimeMs || a.file.localeCompare(b.file, 'zh-CN'))
      return { dir, files }
    },

    read(cwd: string, rawFile: string): { file: string; filePath: string; doc: FlowDocument } {
      const { fileName, filePath } = resolveSafeFlowPath(cwd, rawFile)
      if (!existsSync(filePath)) {
        throw new Error(`找不到流程图文件：${fileName}`)
      }
      const parsed = JSON.parse(readFileSync(filePath, 'utf8'))
      const doc = normalizeFlowDocument(parsed, {
        fallbackTitle: fileName.replace(/\.flow\.json$/i, ''),
        autoLayout: false,
      })
      return { file: fileName, filePath, doc }
    },

    save(
      cwd: string,
      rawFile: string,
      rawDoc: any,
      opts: { autoLayout?: boolean; source?: 'ui' | 'ai'; openInSidebar?: boolean } = {},
    ) {
      const { dir, fileName, filePath } = resolveSafeFlowPath(cwd, rawFile)
      mkdirSync(dir, { recursive: true })
      const doc = normalizeFlowDocument(rawDoc, {
        fallbackTitle: fileName.replace(/\.flow\.json$/i, ''),
        autoLayout: opts.autoLayout,
      })
      atomicWriteJson(filePath, doc)
      broadcast({
        type: 'saved',
        cwd: resolve(cwd),
        file: fileName,
        source: opts.source || 'ui',
        openInSidebar: Boolean(opts.openInSidebar),
        updatedAt: doc.updatedAt,
      })
      return { file: fileName, filePath, doc }
    },

    create(cwd: string, rawName: string, title?: string) {
      const { dir, fileName, filePath } = resolveSafeFlowPath(cwd, rawName)
      mkdirSync(dir, { recursive: true })
      if (existsSync(filePath)) {
        throw new Error(`已存在同名流程图：${fileName}`)
      }
      const doc = createStarterFlowDocument(title || fileName.replace(/\.flow\.json$/i, ''))
      atomicWriteJson(filePath, doc)
      broadcast({ type: 'created', cwd: resolve(cwd), file: fileName, updatedAt: doc.updatedAt })
      return { file: fileName, filePath, doc }
    },

    rename(cwd: string, rawOldFile: string, rawNewName: string) {
      const oldTarget = resolveSafeFlowPath(cwd, rawOldFile)
      const newTarget = resolveSafeFlowPath(cwd, rawNewName)
      if (!existsSync(oldTarget.filePath)) {
        throw new Error(`原流程图不存在：${oldTarget.fileName}`)
      }
      if (oldTarget.filePath.toLowerCase() !== newTarget.filePath.toLowerCase() && existsSync(newTarget.filePath)) {
        throw new Error(`目标名称已存在：${newTarget.fileName}`)
      }
      const parsed = JSON.parse(readFileSync(oldTarget.filePath, 'utf8'))
      const doc = normalizeFlowDocument(
        { ...parsed, title: newTarget.fileName.replace(/\.flow\.json$/i, '') },
        { autoLayout: false },
      )
      atomicWriteJson(newTarget.filePath, doc)
      if (oldTarget.filePath.toLowerCase() !== newTarget.filePath.toLowerCase()) {
        rmSync(oldTarget.filePath, { force: true })
      }
      broadcast({ type: 'renamed', cwd: resolve(cwd), oldFile: oldTarget.fileName, file: newTarget.fileName })
      return { file: newTarget.fileName, filePath: newTarget.filePath, doc }
    },

    remove(cwd: string, rawFile: string) {
      const { fileName, filePath } = resolveSafeFlowPath(cwd, rawFile)
      if (existsSync(filePath)) {
        rmSync(filePath, { force: true })
      }
      broadcast({ type: 'deleted', cwd: resolve(cwd), file: fileName })
      return { file: fileName }
    },
  }

  ctx.provide('xiahuaFlowchart', service)

  ctx.inject(['webServer'], (webCtx: any) => {
    webCtx.effect(
      () => {
        const dispose = webCtx.webServer.register({
          kind: 'prefix',
          path: '/xiahua/flowchart',
          auth: 'required',
          handler: async (req: any, res: any) => {
            try {
              const url = new URL(req.url || '/', 'http://127.0.0.1')
              const subPath = url.pathname.replace(/^\/xiahua\/flowchart\/?/, '').replace(/\/+$/, '')
              const method = String(req.method || 'GET').toUpperCase()

              if (method === 'GET' && subPath === 'events') {
                res.writeHead(200, {
                  'content-type': 'text/event-stream; charset=utf-8',
                  'cache-control': 'no-cache, no-transform',
                  connection: 'keep-alive',
                })
                res.write(`data: ${JSON.stringify({ type: 'ready' })}\n\n`)
                sseClients.add(res)
                const keepalive = setInterval(() => {
                  try { res.write(': ping\n\n') } catch { clearInterval(keepalive); sseClients.delete(res) }
                }, 25000)
                req.on('close', () => {
                  clearInterval(keepalive)
                  sseClients.delete(res)
                })
                return
              }

              if (method === 'GET' && subPath === 'list') {
                const cwd = url.searchParams.get('cwd') || ''
                const data = service.list(cwd)
                sendJson(res, 200, { ok: true, ...data })
                return
              }

              if (method === 'GET' && subPath === 'read') {
                const cwd = url.searchParams.get('cwd') || ''
                const file = url.searchParams.get('file') || ''
                const data = service.read(cwd, file)
                sendJson(res, 200, { ok: true, ...data })
                return
              }

              if (method !== 'POST') {
                sendJson(res, 405, { ok: false, error: 'Method Not Allowed' })
                return
              }

              const body = await readJsonBody(req)
              const cwd = String(body?.cwd || '')

              if (subPath === 'save') {
                const saved = service.save(cwd, body?.file, body?.doc, {
                  autoLayout: body?.autoLayout === true,
                  source: 'ui',
                })
                sendJson(res, 200, { ok: true, ...saved })
                return
              }

              if (subPath === 'create') {
                const created = service.create(cwd, body?.name, body?.title)
                sendJson(res, 200, { ok: true, ...created })
                return
              }

              if (subPath === 'rename') {
                const renamed = service.rename(cwd, body?.file, body?.newName)
                sendJson(res, 200, { ok: true, ...renamed })
                return
              }

              if (subPath === 'delete') {
                const removed = service.remove(cwd, body?.file)
                sendJson(res, 200, { ok: true, ...removed })
                return
              }

              sendJson(res, 404, { ok: false, error: `未知流程图接口：${subPath}` })
            } catch (err: any) {
              sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) })
            }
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
      'xiahua-flowchart: http & sse api',
    )
  })
}
