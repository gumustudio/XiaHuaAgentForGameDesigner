/**
 * 虾滑 V2 策划表格管理插件 — Node 宿主半边。
 *
 * 职责：
 * 1. 直接联动 `ctx.xiahuaSettings`（而非 DSH 会话工作区），扫描用户在「设置 → 游戏项目」中
 *    当前活跃环境（Profile）绑定的「表格文件夹（excelFolder）」内的所有策划表格；
 * 2. 提供带 TTL 缓存的快速目录扫描（手动刷新时立即穿透缓存）；
 * 3. 通过 DeepSeek Harness 内置 webServer 注册受鉴权的 /xiahua/tables/* 路由：
 *    - GET  /xiahua/tables?refresh=1  返回当前环境表格目录的全部表格清单；
 *    - POST /xiahua/tables/open       在系统资源管理器打开目录、高亮定位文件或用系统默认程序打开表格。
 */
import { spawn } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { extname, join, relative, resolve, sep } from 'node:path'
import { ensureXiaHuaDataDirs, resolveXiaHuaPaths } from '../../scripts/xiahua-paths.ts'
import { CrossTableIndexEngine } from './table-index.ts'
import type { TableEditRequest } from './table-editor-service.ts'
import { SafeTableEditorService } from './table-editor-service.ts'

export const name = 'xiahua-tables'

const TABLE_EXT_RE = /\.(xlsx|xlsm|xls|xlsb|csv|tsv)$/i
const EXCLUDED_DIRS = new Set([
  '.git', '.hg', '.svn', '.next', '.nuxt', '.pnpm-store', '.turbo', '.yarn',
  '.dsh-home', '.cache', '.idea', '.vscode', 'node_modules', 'dist', 'build',
  'coverage', 'out', 'Library', 'Temp', 'Logs', 'Saved', 'Intermediate',
  'Binaries', 'DerivedDataCache', '__pycache__',
])
const MAX_FILES = 5000
const MAX_DEPTH = 12
const SCAN_CACHE_TTL_MS = 20_000

export interface ScannedTableItem {
  name: string
  relPath: string
  dir: string
  ext: string
  size: number
  mtimeMs: number
  absPath: string
}

interface ScanResult {
  folder: string
  exists: boolean
  files: ScannedTableItem[]
  truncated: boolean
  ms: number
}

const scanCache = new Map<string, { at: number; result: ScanResult }>()

function scanExcelFolder(folderPath: string, forceRefresh = false): ScanResult {
  const startedAt = Date.now()
  const cleanFolder = typeof folderPath === 'string' ? folderPath.trim() : ''
  if (!cleanFolder) {
    return { folder: '', exists: false, files: [], truncated: false, ms: 0 }
  }

  const resolvedRoot = resolve(cleanFolder)
  if (!forceRefresh) {
    const cached = scanCache.get(resolvedRoot)
    if (cached && Date.now() - cached.at < SCAN_CACHE_TTL_MS) {
      return { ...cached.result, ms: 0 }
    }
  }

  try {
    if (!existsSync(resolvedRoot) || !statSync(resolvedRoot).isDirectory()) {
      scanCache.delete(resolvedRoot)
      return { folder: resolvedRoot, exists: false, files: [], truncated: false, ms: Date.now() - startedAt }
    }
  } catch {
    scanCache.delete(resolvedRoot)
    return { folder: resolvedRoot, exists: false, files: [], truncated: false, ms: Date.now() - startedAt }
  }

  const files: ScannedTableItem[] = []
  let truncated = false

  const walk = (currentDir: string, depth: number) => {
    if (depth > MAX_DEPTH || truncated) return
    let entries: any[]
    try {
      entries = readdirSync(currentDir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (truncated) return
      const entryName = entry.name
      if (!entryName || entryName.startsWith('~$')) continue
      if (entry.isDirectory()) {
        if (EXCLUDED_DIRS.has(entryName) || entryName.startsWith('.')) continue
        walk(join(currentDir, entryName), depth + 1)
        continue
      }
      if (!entry.isFile() || !TABLE_EXT_RE.test(entryName)) continue

      const absPath = join(currentDir, entryName)
      const relPath = relative(resolvedRoot, absPath).replace(/\\/g, '/')
      const slash = relPath.lastIndexOf('/')
      const dir = slash >= 0 ? relPath.slice(0, slash) : ''
      const ext = extname(entryName).replace(/^\./, '').toUpperCase() || 'TBL'
      let size = 0
      let mtimeMs = 0
      try {
        const st = statSync(absPath)
        size = st.size
        mtimeMs = st.mtimeMs
      } catch {
        // ignore unreadable stat
      }
      files.push({ name: entryName, relPath, dir, ext, size, mtimeMs, absPath })
      if (files.length >= MAX_FILES) {
        truncated = true
        return
      }
    }
  }

  walk(resolvedRoot, 0)
  files.sort((a, b) => a.relPath.localeCompare(b.relPath, 'zh-CN', { numeric: true }))

  const result: ScanResult = {
    folder: resolvedRoot,
    exists: true,
    files,
    truncated,
    ms: Date.now() - startedAt,
  }
  scanCache.set(resolvedRoot, { at: Date.now(), result })
  return result
}

function openInOS(targetPath: string, mode: 'folder' | 'file' | 'reveal'): void {
  if (process.platform === 'win32') {
    if (mode === 'reveal') {
      const child = spawn('explorer.exe', [`/select,${targetPath}`], { detached: true, stdio: 'ignore', windowsHide: true })
      child.unref()
      return
    }
    if (mode === 'folder') {
      const child = spawn('explorer.exe', [targetPath], { detached: true, stdio: 'ignore', windowsHide: true })
      child.unref()
      return
    }
    const child = spawn('cmd.exe', ['/c', 'start', '', targetPath], { detached: true, stdio: 'ignore', windowsHide: true })
    child.unref()
    return
  }
  const cmd = process.platform === 'darwin' ? 'open' : 'xdg-open'
  const args = process.platform === 'darwin' && mode === 'reveal' ? ['-R', targetPath] : [targetPath]
  const child = spawn(cmd, args, { detached: true, stdio: 'ignore' })
  child.unref()
}

async function readJsonBody(req: any): Promise<any> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buf.length
    if (total > 256 * 1024) throw new Error('Request payload too large')
    chunks.push(buf)
  }
  const text = Buffer.concat(chunks, total).toString('utf8').trim()
  if (!text) return {}
  return JSON.parse(text)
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
  const tablesCacheDir = ensureXiaHuaDataDirs(resolveXiaHuaPaths()).tablesCacheDir
  const indexEngine = new CrossTableIndexEngine(tablesCacheDir)
  const editorService = new SafeTableEditorService(tablesCacheDir, indexEngine)

  const getActiveProfile = () => {
    const settingsSvc = typeof ctx.get === 'function' ? ctx.get('xiahuaSettings') : ctx.xiahuaSettings
    if (!settingsSvc || typeof settingsSvc.getActiveProfile !== 'function') return null
    try {
      return settingsSvc.getActiveProfile()
    } catch {
      return null
    }
  }

  // 分支或挂载目录改变后，旧会话必须重新读表。
  ctx.inject(['xiahuaSettings'], (c: any) => {
    let last = getActiveProfile()
    c.effect(() => c.xiahuaSettings.subscribe((active: any) => {
      if (active?.id !== last?.id || active?.excelFolder !== last?.excelFolder) indexEngine.clearBaselines()
      last = active
    }), 'xiahua-tables: branch baselines')
  })

  const getExcelContext = () => {
    const profile = getActiveProfile()
    const excelFolder = typeof profile?.excelFolder === 'string' ? profile.excelFolder.trim() : ''
    const ignoredKeywords: string[] = Array.isArray(profile?.simpleMode?.ignoredSheetKeywords)
      ? profile.simpleMode.ignoredSheetKeywords.map((s: unknown) => String(s || '').trim()).filter(Boolean)
      : ['readme', '说明']
    return { profile, excelFolder, ignoredKeywords }
  }

  const tablesHostService = {
    getExcelContext,
    getTablesCacheDir: () => tablesCacheDir,
    async investigate(query: string, maxHits = 15, sessionId?: string) {
      const { excelFolder, ignoredKeywords } = getExcelContext()
      return await indexEngine.investigate(excelFolder, query, { ignoredKeywords, maxHits, sessionId })
    },
    async inspectSchema(tableRef: string, sheet?: string, sessionId?: string) {
      const { excelFolder, ignoredKeywords } = getExcelContext()
      return await indexEngine.inspectSchema(excelFolder, tableRef, { sheet, ignoredKeywords, sessionId })
    },
    async queryRows(tableRef: string, options: any = {}) {
      const { excelFolder, ignoredKeywords } = getExcelContext()
      return await indexEngine.queryRows(excelFolder, tableRef, { ...options, ignoredKeywords })
    },
    async applyEdit(req: TableEditRequest) {
      const { excelFolder, ignoredKeywords } = getExcelContext()
      const res = await editorService.applyEdit(excelFolder, req, ignoredKeywords)
      if (res.ok && excelFolder) {
        scanCache.delete(resolve(excelFolder))
      }
      return res
    },
    async revertEdit(editId: string, forceOverwriteEditorDirty = false, forceFullBackupRestore = false) {
      const { excelFolder, ignoredKeywords } = getExcelContext()
      const res = await editorService.revertEdit(editId, {
        excelFolder,
        ignoredKeywords,
        forceOverwriteEditorDirty,
        forceFullBackupRestore,
      })
      if (res.ok && excelFolder) {
        scanCache.delete(resolve(excelFolder))
      }
      return res
    },
    getEditStatus(editId: string) {
      return editorService.getEditStatus(editId)
    },
  }

  if (typeof ctx.provide === 'function') {
    ctx.provide('xiahuaTables', tablesHostService)
  } else {
    ctx.xiahuaTables = tablesHostService
  }

  const handleApi = async (req: any, res: any) => {
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      const subPath = url.pathname.replace(/^\/xiahua\/tables\/?/, '').replace(/\/+$/, '')
      const method = String(req.method || 'GET').toUpperCase()
      const profile = getActiveProfile()
      const excelFolder = typeof profile?.excelFolder === 'string' ? profile.excelFolder.trim() : ''

      if (method === 'GET' && subPath === '') {
        const forceRefresh = url.searchParams.get('refresh') === '1'
        const scan = scanExcelFolder(excelFolder, forceRefresh)
        sendJson(res, 200, {
          ok: true,
          profileId: profile?.id || 'default',
          profileName: profile?.name || '默认环境',
          excelFolder,
          exists: scan.exists,
          truncated: scan.truncated,
          ms: scan.ms,
          totalCount: scan.files.length,
          files: scan.files,
        })
        return
      }

      if (method === 'POST' && subPath === 'open') {
        const body = await readJsonBody(req)
        const scope = String(body?.scope || 'folder')
        if (!excelFolder || !existsSync(excelFolder)) {
          sendJson(res, 400, { ok: false, error: '当前项目环境尚未配置有效的表格文件夹' })
          return
        }
        const resolvedRoot = resolve(excelFolder)
        if (scope === 'folder') {
          openInOS(resolvedRoot, 'folder')
          sendJson(res, 200, { ok: true, openedPath: resolvedRoot })
          return
        }

        const relPath = String(body?.relPath || '').trim()
        if (!relPath) {
          sendJson(res, 400, { ok: false, error: '缺少 relPath 参数' })
          return
        }
        const resolvedTarget = resolve(resolvedRoot, relPath)
        const rootPrefix = resolvedRoot.endsWith(sep) ? resolvedRoot : `${resolvedRoot}${sep}`
        if (!resolvedTarget.startsWith(rootPrefix)) {
          sendJson(res, 403, { ok: false, error: '拒绝访问表格目录之外的路径' })
          return
        }
        if (!existsSync(resolvedTarget)) {
          sendJson(res, 404, { ok: false, error: `文件不存在：${relPath}` })
          return
        }
        openInOS(resolvedTarget, scope === 'reveal' ? 'reveal' : 'file')
        sendJson(res, 200, { ok: true, openedPath: resolvedTarget })
        return
      }

      if (method === 'GET' && subPath === 'edit-status') {
        const editId = url.searchParams.get('editId') || ''
        sendJson(res, 200, { ok: true, ...tablesHostService.getEditStatus(editId) })
        return
      }

      if (method === 'POST' && subPath === 'revert') {
        const body = await readJsonBody(req)
        const editId = String(body?.editId || '').trim()
        const forceOverwriteEditorDirty = Boolean(body?.forceOverwriteEditorDirty)
        const forceFullBackupRestore = Boolean(body?.forceFullBackupRestore)
        const result = await tablesHostService.revertEdit(editId, forceOverwriteEditorDirty, forceFullBackupRestore)
        sendJson(res, result.ok ? 200 : 409, result)
        return
      }

      sendJson(res, 404, { ok: false, error: `未知表格接口：${subPath}` })
    } catch (err: any) {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  }

  ctx.inject(['webServer'], (webCtx: any) => {
    webCtx.effect(
      () => webCtx.webServer.register({
        kind: 'prefix',
        path: '/xiahua/tables',
        auth: 'required',
        handler: handleApi,
      }),
      'xiahua-tables: http api',
    )
  })
}
