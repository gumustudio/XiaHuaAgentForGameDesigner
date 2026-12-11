/**
 * 虾滑 V2 原生设置插件 — Node 宿主半边。
 *
 * 职责：
 * 1. 管理本地持久化配置（$DSH_HOME/xiahua-settings.json，严禁入 Git 库），不写死任何具体项目路径；
 * 2. 提供多项目/多分支环境（Profile）的新建、切换、改名、覆盖保存与删除；
 * 3. 承载每套环境的核心目录（表格文件夹、项目根目录）、快搜预热与索引、表格简洁模式配置；
 * 4. 通过 DeepSeek Harness 内置 webServer 注册受鉴权的 /xiahua/settings/* 路由供客户端设置页调用；
 * 5. 将读写能力暴露到 ctx.xiahuaSettings，供后续 M1/M2 Agent 工具直接消费同一份配置源。
 */
import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { ensureXiaHuaDataDirs, resolveXiaHuaPaths } from '../../scripts/xiahua-paths.ts'
import { inspectLegacyData, runLegacyImport } from './legacy-importer.ts'
import { createBranchWorkspaceSync } from './workspace-sync.ts'

export const name = 'xiahua-settings'

const SETTINGS_FILENAME = 'xiahua-settings.json'
const TABLE_EXT_RE = /\.(xlsx|xlsm|xls|xlsb|csv|tsv)$/i
const EXCLUDED_DIRS = new Set([
  '.git', '.hg', '.svn', '.next', '.nuxt', '.pnpm-store', '.turbo', '.yarn',
  '.dsh-home', '.cache', '.idea', '.vscode', 'node_modules', 'dist', 'build',
  'coverage', 'out', 'Library', 'Temp', 'Logs', 'Saved', 'Intermediate',
  'Binaries', 'DerivedDataCache', '__pycache__',
])

interface QuickSearchWarmupConfig {
  enabled: boolean
  selectedFiles: string[]
  lastRefreshedAt: string
  lastIndexedCount: number
  lastTotalTables: number
}

interface SimpleModeConfig {
  userName: string
  autoOnlyMineFiles: string[]
  presetColor: string
  firstHeaderRowHeight: number
  compactHeaderRowHeight: number
  ignoredSheetKeywords: string[]
  disableResize: boolean
}

export type XiaHuaEngineType = 'auto' | 'unreal' | 'unity' | 'godot' | 'cocos' | 'none'

export interface XiaHuaProfile {
  id: string
  name: string
  excelFolder: string
  projectFolder: string
  knowledgeFolder: string
  engineType: XiaHuaEngineType
  quickSearchWarmup: QuickSearchWarmupConfig
  simpleMode: SimpleModeConfig
  updatedAt: string
}

export interface XiaHuaSettingsData {
  version: 1
  activeProfileId: string
  profiles: XiaHuaProfile[]
  workspaceMap?: Record<string, string>
}

const DEFAULT_SIMPLE_MODE: SimpleModeConfig = {
  userName: '',
  autoOnlyMineFiles: [],
  presetColor: '#D6E4F0',
  firstHeaderRowHeight: 130,
  compactHeaderRowHeight: 20,
  ignoredSheetKeywords: ['readme', '说明'],
  disableResize: true,
}

const DEFAULT_WARMUP: QuickSearchWarmupConfig = {
  enabled: true,
  selectedFiles: [],
  lastRefreshedAt: '',
  lastIndexedCount: 0,
  lastTotalTables: 0,
}

function cleanString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function normalizePath(value: unknown): string {
  return cleanString(value)
}

function normalizeEngineType(value: unknown): XiaHuaEngineType {
  const s = cleanString(value).toLowerCase()
  if (s === 'unreal' || s === 'unity' || s === 'godot' || s === 'cocos' || s === 'none' || s === 'auto') {
    return s
  }
  return 'auto'
}

function normalizeRelFile(value: unknown): string {
  const s = cleanString(value)
  if (!s) return ''
  return s.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\/+/, '')
}

function uniqueStringList(value: unknown, mapper: (v: unknown) => string = cleanString): string[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of value) {
    const cleaned = mapper(item)
    if (!cleaned || seen.has(cleaned)) continue
    seen.add(cleaned)
    out.push(cleaned)
  }
  return out
}

function normalizeColor(value: unknown): string {
  const s = cleanString(value)
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toUpperCase()
  return DEFAULT_SIMPLE_MODE.presetColor
}

function normalizeNumber(value: unknown, fallback: number, min: number, max: number): number {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, Math.round(n)))
}

function normalizeWarmup(raw: any): QuickSearchWarmupConfig {
  return {
    enabled: typeof raw?.enabled === 'boolean' ? raw.enabled : DEFAULT_WARMUP.enabled,
    selectedFiles: uniqueStringList(raw?.selectedFiles, normalizeRelFile),
    lastRefreshedAt: cleanString(raw?.lastRefreshedAt),
    lastIndexedCount: normalizeNumber(raw?.lastIndexedCount, 0, 0, 100000),
    lastTotalTables: normalizeNumber(raw?.lastTotalTables, 0, 0, 100000),
  }
}

function normalizeSimpleMode(raw: any): SimpleModeConfig {
  const keywords = Array.isArray(raw?.ignoredSheetKeywords)
    ? uniqueStringList(raw.ignoredSheetKeywords)
    : [...DEFAULT_SIMPLE_MODE.ignoredSheetKeywords]
  return {
    userName: cleanString(raw?.userName),
    autoOnlyMineFiles: uniqueStringList(raw?.autoOnlyMineFiles, normalizeRelFile),
    presetColor: normalizeColor(raw?.presetColor),
    firstHeaderRowHeight: normalizeNumber(raw?.firstHeaderRowHeight, DEFAULT_SIMPLE_MODE.firstHeaderRowHeight, 40, 400),
    compactHeaderRowHeight: normalizeNumber(raw?.compactHeaderRowHeight, DEFAULT_SIMPLE_MODE.compactHeaderRowHeight, 16, 120),
    ignoredSheetKeywords: keywords,
    disableResize: typeof raw?.disableResize === 'boolean' ? raw.disableResize : DEFAULT_SIMPLE_MODE.disableResize,
  }
}

function normalizeProfile(raw: any, index: number): XiaHuaProfile {
  const id = cleanString(raw?.id) || `profile-${index + 1}`
  const profileName = (cleanString(raw?.name) || `项目环境 ${index + 1}`).slice(0, 60)
  return {
    id,
    name: profileName,
    excelFolder: normalizePath(raw?.excelFolder),
    projectFolder: normalizePath(raw?.projectFolder),
    knowledgeFolder: normalizePath(raw?.knowledgeFolder),
    engineType: normalizeEngineType(raw?.engineType),
    quickSearchWarmup: normalizeWarmup(raw?.quickSearchWarmup),
    simpleMode: normalizeSimpleMode(raw?.simpleMode),
    updatedAt: cleanString(raw?.updatedAt) || new Date().toISOString(),
  }
}

function createDefaultProfile(profileName = '默认环境'): XiaHuaProfile {
  return {
    id: 'default',
    name: profileName,
    excelFolder: '',
    projectFolder: '',
    knowledgeFolder: '',
    engineType: 'auto',
    quickSearchWarmup: { ...DEFAULT_WARMUP, selectedFiles: [] },
    simpleMode: {
      ...DEFAULT_SIMPLE_MODE,
      autoOnlyMineFiles: [],
      ignoredSheetKeywords: [...DEFAULT_SIMPLE_MODE.ignoredSheetKeywords],
    },
    updatedAt: new Date().toISOString(),
  }
}

function resolveSettingsPath(): string {
  return ensureXiaHuaDataDirs(resolveXiaHuaPaths()).settingsFile
}

function dirExists(dirPath: string): boolean {
  if (!dirPath) return false
  try {
    return existsSync(dirPath) && statSync(dirPath).isDirectory()
  } catch {
    return false
  }
}

function scanTablesInFolder(folderPath: string, maxFiles = 1500, maxDepth = 6) {
  if (!dirExists(folderPath)) {
    return { exists: false, files: [] as Array<{ name: string; relPath: string; ext: string; size: number }>, truncated: false }
  }
  const files: Array<{ name: string; relPath: string; ext: string; size: number }> = []
  let truncated = false

  const walk = (absDir: string, relDir: string, depth: number) => {
    if (files.length >= maxFiles) {
      truncated = true
      return
    }
    let entries: any[]
    try {
      entries = readdirSync(absDir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (files.length >= maxFiles) {
        truncated = true
        return
      }
      const entryName = String(entry.name || '')
      if (!entryName) continue
      if (entry.isDirectory()) {
        if (depth >= maxDepth) continue
        if (entryName.startsWith('.') || EXCLUDED_DIRS.has(entryName)) continue
        const nextRel = relDir ? `${relDir}/${entryName}` : entryName
        walk(join(absDir, entryName), nextRel, depth + 1)
      } else if (entry.isFile()) {
        if (entryName.startsWith('~$') || !TABLE_EXT_RE.test(entryName)) continue
        const absFile = join(absDir, entryName)
        let size = 0
        try {
          size = statSync(absFile).size
        } catch {
          // ignore
        }
        const dot = entryName.lastIndexOf('.')
        const ext = dot >= 0 ? entryName.slice(dot + 1).toUpperCase() : 'TBL'
        const relPath = relDir ? `${relDir}/${entryName}` : entryName
        files.push({ name: entryName, relPath, ext, size })
      }
    }
  }

  walk(folderPath, '', 0)
  files.sort((a, b) => a.relPath.localeCompare(b.relPath, 'zh-CN', { numeric: true }))
  return { exists: true, files, truncated }
}

function pickDirectoryNative(title: string, initialPath: string): Promise<{ canceled: boolean; path?: string; error?: string }> {
  return new Promise((resolvePromise) => {
    if (process.platform !== 'win32') {
      resolvePromise({ canceled: true, error: '当前系统暂不支持内置文件夹选择框，请直接输入目录路径' })
      return
    }
    const safeTitle = String(title || '选择目录').replace(/'/g, "''")
    const safeInitial = dirExists(initialPath) ? initialPath.replace(/'/g, "''") : ''
    const psScript = [
      "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)",
      "Add-Type -AssemblyName System.Windows.Forms",
      "$dlg = New-Object System.Windows.Forms.FolderBrowserDialog",
      `$dlg.Description = '${safeTitle}'`,
      "$dlg.UseDescriptionForTitle = $true",
      safeInitial ? `$dlg.SelectedPath = '${safeInitial}'` : '',
      "$owner = New-Object System.Windows.Forms.Form",
      "$owner.TopMost = $true",
      "$owner.StartPosition = 'CenterScreen'",
      "$result = $dlg.ShowDialog($owner)",
      "$owner.Dispose()",
      "if ($result -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $dlg.SelectedPath }",
    ].filter(Boolean).join('; ')

    execFile(
      'powershell.exe',
      ['-NoProfile', '-STA', '-Command', psScript],
      { encoding: 'utf8', windowsHide: true, timeout: 120_000 },
      (err, stdout) => {
        if (err) {
          resolvePromise({ canceled: true, error: err.message })
          return
        }
        const selected = String(stdout || '').trim()
        if (!selected) {
          resolvePromise({ canceled: true })
          return
        }
        resolvePromise({ canceled: false, path: selected })
      },
    )
  })
}

async function readJsonBody(req: any): Promise<any> {
  const chunks: Buffer[] = []
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    if (chunks.reduce((acc, b) => acc + b.length, 0) > 2 * 1024 * 1024) {
      throw new Error('Request payload too large')
    }
  }
  const text = Buffer.concat(chunks).toString('utf8').trim()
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
  const storagePath = resolveSettingsPath()

  const loadData = (): XiaHuaSettingsData => {
    try {
      if (existsSync(storagePath)) {
        const parsed = JSON.parse(readFileSync(storagePath, 'utf8'))
        const rawProfiles = Array.isArray(parsed?.profiles) && parsed.profiles.length > 0
          ? parsed.profiles
          : [createDefaultProfile()]
        const profiles = rawProfiles.map((p: any, idx: number) => normalizeProfile(p, idx))
        const activeId = cleanString(parsed?.activeProfileId)
        const activeExists = profiles.some((p: XiaHuaProfile) => p.id === activeId)
        const rawMap = parsed?.workspaceMap && typeof parsed.workspaceMap === 'object' ? parsed.workspaceMap : {}
        const workspaceMap: Record<string, string> = {}
        for (const [k, v] of Object.entries(rawMap as Record<string, unknown>)) {
          const ck = cleanString(k)
          const cv = cleanString(v)
          if (ck && cv) workspaceMap[ck] = cv
        }
        return {
          version: 1,
          activeProfileId: activeExists ? activeId : profiles[0].id,
          profiles,
          workspaceMap,
        }
      }
    } catch {
      // Fall back to clean default state if file is unreadable
    }
    const def = createDefaultProfile()
    return { version: 1, activeProfileId: def.id, profiles: [def], workspaceMap: {} }
  }

  let state: XiaHuaSettingsData = loadData()
  const sseClients = new Set<any>()

  const saveData = (next: XiaHuaSettingsData): XiaHuaSettingsData => {
    const dir = resolve(storagePath, '..')
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    const normalizedNext: XiaHuaSettingsData = {
      version: 1,
      activeProfileId: next.activeProfileId,
      profiles: next.profiles,
      workspaceMap: next.workspaceMap ?? state.workspaceMap ?? {},
    }
    const tmpPath = `${storagePath}.${process.pid}.tmp`
    writeFileSync(tmpPath, `${JSON.stringify(normalizedNext, null, 2)}\n`, 'utf8')
    renameSync(tmpPath, storagePath)
    state = normalizedNext
    return state
  }

  const getActiveProfile = (): XiaHuaProfile => {
    return state.profiles.find((p) => p.id === state.activeProfileId) || state.profiles[0]
  }

  let workspaceSync: ReturnType<typeof createBranchWorkspaceSync>

  const buildSnapshot = () => {
    const activeProfile = getActiveProfile()
    const paths = resolveXiaHuaPaths()
    const enginesSvc = typeof ctx.get === 'function' ? ctx.get('xiahuaGameEngines') : ctx.xiahuaGameEngines
    let engineInfo: unknown = null
    if (enginesSvc && typeof enginesSvc.resolveProfileEngine === 'function') {
      try {
        engineInfo = enginesSvc.resolveProfileEngine(activeProfile)
      } catch {
        engineInfo = null
      }
    }
    return {
      ok: true,
      dataDir: paths.dataDir,
      storagePath,
      settings: state,
      activeProfile,
      engineInfo,
      managedWorkspaces: workspaceSync
        ? workspaceSync.getManagedWorkspaces()
        : { profileToWorkspace: {}, workspaceToProfile: {}, managedWorkspaceIds: [] },
      dirStatus: {
        excelExists: dirExists(activeProfile.excelFolder),
        projectExists: dirExists(activeProfile.projectFolder),
        knowledgeExists: dirExists(activeProfile.knowledgeFolder),
      },
    }
  }

  const changeListeners = new Set<(active: XiaHuaProfile, full: XiaHuaSettingsData) => void>()

  const broadcastSnapshot = () => {
    const active = getActiveProfile()
    for (const fn of [...changeListeners]) {
      try { fn(active, state) } catch { /* ignore listener errors */ }
    }
    if (sseClients.size === 0) return
    const line = `data: ${JSON.stringify({ type: 'snapshot', ...buildSnapshot() })}\n\n`
    for (const client of [...sseClients]) {
      try {
        client.write(line)
      } catch {
        sseClients.delete(client)
      }
    }
  }

  workspaceSync = createBranchWorkspaceSync(ctx, {
    getSettings: () => state,
    persistWorkspaceMap: (workspaceMap) => {
      saveData({ ...state, workspaceMap })
    },
    onChanged: () => {
      broadcastSnapshot()
    },
  })

  // 确保首次运行时落盘一份干净的本地初始文件（位于 gitignored 的 .dsh-home 中）
  if (!existsSync(storagePath)) {
    try { saveData(state) } catch { /* ignore */ }
  }

  // 暴露宿主服务给后续 M1/M2 插件使用（通过 Cordis 标准 ctx.provide 注册，卸载时自动回收）
  const setProfileKnowledgeFolder = (folderPath: string, profileId?: string): XiaHuaProfile => {
    const targetId = cleanString(profileId) || state.activeProfileId
    const cleaned = normalizePath(folderPath)
    const profiles = state.profiles.map((p) =>
      p.id === targetId ? { ...p, knowledgeFolder: cleaned, updatedAt: new Date().toISOString() } : p,
    )
    saveData({ ...state, profiles })
    broadcastSnapshot()
    return getActiveProfile()
  }

  const service = {
    getSettings: () => state,
    getActiveProfile,
    setProfileKnowledgeFolder,
    pickDirectory: (title?: string, initialPath?: string) => pickDirectoryNative(cleanString(title), cleanString(initialPath)),
    subscribe: (listener: (active: XiaHuaProfile, full: XiaHuaSettingsData) => void) => {
      changeListeners.add(listener)
      return () => { changeListeners.delete(listener) }
    },
    getManagedWorkspaces: () => workspaceSync.getManagedWorkspaces(),
    reconcileWorkspaces: () => workspaceSync.reconcile(state),
    storagePath,
  }
  ctx.provide('xiahuaSettings', service)

  const handleApi = async (req: any, res: any) => {
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      const subPath = url.pathname.replace(/^\/xiahua\/settings\/?/, '').replace(/\/+$/, '')
      const method = String(req.method || 'GET').toUpperCase()

      if (method === 'GET' && subPath === 'events') {
        res.writeHead(200, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache, no-transform',
          connection: 'keep-alive',
        })
        res.write(`data: ${JSON.stringify({ type: 'snapshot', ...buildSnapshot() })}\n\n`)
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
        sendJson(res, 200, buildSnapshot())
        return
      }

      if (method === 'GET' && subPath === 'tables') {
        const active = getActiveProfile()
        const folderParam = cleanString(url.searchParams.get('folder'))
        const targetFolder = folderParam || active.excelFolder
        const scan = scanTablesInFolder(targetFolder)
        sendJson(res, 200, {
          ok: true,
          excelFolder: targetFolder,
          exists: scan.exists,
          truncated: scan.truncated,
          files: scan.files,
        })
        return
      }

      if (method === 'GET' && subPath === 'legacy/inspect') {
        sendJson(res, 200, {
          ok: true,
          legacy: inspectLegacyData(),
        })
        return
      }

      if (method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'Method Not Allowed' })
        return
      }

      const body = await readJsonBody(req)

      if (subPath === 'legacy/import') {
        const skillManager = typeof ctx.get === 'function' ? ctx.get('xiahuaSkillManager') : ctx.xiahuaSkillManager
        const memoryService = typeof ctx.get === 'function' ? ctx.get('xiahuaMemory') : ctx.xiahuaMemory
        const resImport = runLegacyImport(
          {
            importProfilesAndPrefs: body?.importProfilesAndPrefs !== false,
            importSkills: body?.importSkills === true,
            importMemory: body?.importMemory === true,
          },
          {
            currentState: state,
            saveSettings: saveData,
            normalizeWarmup,
            normalizeSimpleMode,
            skillManager,
            memoryService,
          },
        )
        await workspaceSync.reconcile(state)
        broadcastSnapshot()
        sendJson(res, 200, {
          ...buildSnapshot(),
          importReport: resImport.report,
          legacy: resImport.inspection,
        })
        return
      }

      if (subPath === 'profile/create') {
        const newName = cleanString(body?.name).slice(0, 60)
        if (!newName) {
          sendJson(res, 400, { ok: false, error: '环境名称不能为空' })
          return
        }
        if (state.profiles.some((p) => p.name === newName)) {
          sendJson(res, 400, { ok: false, error: `已存在同名环境「${newName}」` })
          return
        }
        const current = getActiveProfile()
        const copyFromCurrent = body?.copyFromCurrent === true
        const nextProfile: XiaHuaProfile = {
          id: randomUUID(),
          name: newName,
          excelFolder: normalizePath(body?.excelFolder ?? (copyFromCurrent ? current.excelFolder : '')),
          projectFolder: normalizePath(body?.projectFolder ?? (copyFromCurrent ? current.projectFolder : '')),
          knowledgeFolder: normalizePath(body?.knowledgeFolder ?? (copyFromCurrent ? current.knowledgeFolder : '')),
          engineType: normalizeEngineType(body?.engineType ?? (copyFromCurrent ? current.engineType : 'auto')),
          quickSearchWarmup: copyFromCurrent
            ? normalizeWarmup({ ...current.quickSearchWarmup, lastRefreshedAt: '', lastIndexedCount: 0 })
            : { ...DEFAULT_WARMUP, selectedFiles: [] },
          // 继承个人简洁模式习惯（使用者名、高亮色、行高、忽略关键词、防误触），但清空按项目绑定的自动只看自己表清单
          simpleMode: normalizeSimpleMode({
            ...current.simpleMode,
            autoOnlyMineFiles: copyFromCurrent ? [...current.simpleMode.autoOnlyMineFiles] : [],
          }),
          updatedAt: new Date().toISOString(),
        }
        saveData({
          ...state,
          activeProfileId: nextProfile.id,
          profiles: [...state.profiles, nextProfile],
        })
        await workspaceSync.reconcile(state)
        broadcastSnapshot()
        sendJson(res, 200, buildSnapshot())
        return
      }

      if (subPath === 'profile/switch') {
        const profileId = cleanString(body?.profileId)
        if (!state.profiles.some((p) => p.id === profileId)) {
          sendJson(res, 404, { ok: false, error: '目标项目环境不存在' })
          return
        }
        saveData({ ...state, activeProfileId: profileId })
        await workspaceSync.reconcile(state)
        broadcastSnapshot()
        sendJson(res, 200, buildSnapshot())
        return
      }

      if (subPath === 'profile/rename') {
        const profileId = cleanString(body?.profileId) || state.activeProfileId
        const newName = cleanString(body?.name).slice(0, 60)
        if (!newName) {
          sendJson(res, 400, { ok: false, error: '环境名称不能为空' })
          return
        }
        if (state.profiles.some((p) => p.id !== profileId && p.name === newName)) {
          sendJson(res, 400, { ok: false, error: `已存在同名环境「${newName}」` })
          return
        }
        const profiles = state.profiles.map((p) =>
          p.id === profileId ? { ...p, name: newName, updatedAt: new Date().toISOString() } : p,
        )
        saveData({ ...state, profiles })
        await workspaceSync.reconcile(state)
        broadcastSnapshot()
        sendJson(res, 200, buildSnapshot())
        return
      }

      if (subPath === 'profile/save') {
        const profileId = cleanString(body?.profileId) || state.activeProfileId
        const target = state.profiles.find((p) => p.id === profileId)
        if (!target) {
          sendJson(res, 404, { ok: false, error: '目标项目环境不存在' })
          return
        }
        const patch = body?.patch && typeof body.patch === 'object' ? body.patch : {}
        const updated: XiaHuaProfile = {
          ...target,
          excelFolder: patch.excelFolder !== undefined ? normalizePath(patch.excelFolder) : target.excelFolder,
          projectFolder: patch.projectFolder !== undefined ? normalizePath(patch.projectFolder) : target.projectFolder,
          knowledgeFolder: patch.knowledgeFolder !== undefined ? normalizePath(patch.knowledgeFolder) : target.knowledgeFolder,
          engineType: patch.engineType !== undefined ? normalizeEngineType(patch.engineType) : target.engineType,
          quickSearchWarmup: patch.quickSearchWarmup !== undefined
            ? normalizeWarmup({ ...target.quickSearchWarmup, ...patch.quickSearchWarmup })
            : target.quickSearchWarmup,
          simpleMode: patch.simpleMode !== undefined
            ? normalizeSimpleMode({ ...target.simpleMode, ...patch.simpleMode })
            : target.simpleMode,
          updatedAt: new Date().toISOString(),
        }
        const profiles = state.profiles.map((p) => (p.id === profileId ? updated : p))
        saveData({ ...state, profiles })
        await workspaceSync.reconcile(state)
        broadcastSnapshot()
        sendJson(res, 200, buildSnapshot())
        return
      }

      if (subPath === 'profile/overwrite') {
        const targetProfileId = cleanString(body?.targetProfileId)
        const target = state.profiles.find((p) => p.id === targetProfileId)
        if (!target) {
          sendJson(res, 404, { ok: false, error: '待覆盖的目标环境不存在' })
          return
        }
        const src = body?.source && typeof body.source === 'object' ? body.source : getActiveProfile()
        const updated: XiaHuaProfile = {
          ...target,
          excelFolder: normalizePath(src.excelFolder ?? target.excelFolder),
          projectFolder: normalizePath(src.projectFolder ?? target.projectFolder),
          knowledgeFolder: normalizePath(src.knowledgeFolder ?? target.knowledgeFolder),
          engineType: normalizeEngineType(src.engineType ?? target.engineType),
          quickSearchWarmup: src.quickSearchWarmup
            ? normalizeWarmup(src.quickSearchWarmup)
            : target.quickSearchWarmup,
          simpleMode: src.simpleMode
            ? normalizeSimpleMode(src.simpleMode)
            : target.simpleMode,
          updatedAt: new Date().toISOString(),
        }
        const profiles = state.profiles.map((p) => (p.id === targetProfileId ? updated : p))
        saveData({ ...state, activeProfileId: targetProfileId, profiles })
        await workspaceSync.reconcile(state)
        broadcastSnapshot()
        sendJson(res, 200, buildSnapshot())
        return
      }

      if (subPath === 'profile/delete') {
        const profileId = cleanString(body?.profileId) || state.activeProfileId
        if (state.profiles.length <= 1) {
          sendJson(res, 400, { ok: false, error: '至少需要保留 1 套项目环境，无法删除最后一套' })
          return
        }
        const remaining = state.profiles.filter((p) => p.id !== profileId)
        const nextActiveId = state.activeProfileId === profileId ? remaining[0].id : state.activeProfileId
        saveData({ ...state, activeProfileId: nextActiveId, profiles: remaining })
        await workspaceSync.reconcile(state)
        broadcastSnapshot()
        sendJson(res, 200, buildSnapshot())
        return
      }

      if (subPath === 'index/refresh') {
        const active = getActiveProfile()
        const scan = scanTablesInFolder(active.excelFolder)
        const existingSet = new Set(scan.files.map((f) => f.relPath))
        const selected = active.quickSearchWarmup.selectedFiles
        const verifiedCount = selected.length > 0
          ? selected.filter((rel) => existingSet.has(rel)).length
          : scan.files.length
        const nowIso = new Date().toISOString()
        const updated: XiaHuaProfile = {
          ...active,
          quickSearchWarmup: {
            ...active.quickSearchWarmup,
            lastRefreshedAt: nowIso,
            lastIndexedCount: verifiedCount,
            lastTotalTables: scan.files.length,
          },
          updatedAt: nowIso,
        }
        const profiles = state.profiles.map((p) => (p.id === active.id ? updated : p))
        saveData({ ...state, profiles })
        sendJson(res, 200, {
          ...buildSnapshot(),
          refreshResult: {
            exists: scan.exists,
            totalTables: scan.files.length,
            indexedCount: verifiedCount,
            refreshedAt: nowIso,
          },
        })
        return
      }

      if (subPath === 'pick-directory') {
        const picked = await pickDirectoryNative(cleanString(body?.title), cleanString(body?.initialPath))
        sendJson(res, 200, { ok: true, ...picked })
        return
      }

      sendJson(res, 404, { ok: false, error: `Unknown settings endpoint: ${subPath}` })
    } catch (err: any) {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  }

  ctx.inject(['webServer'], (webCtx: any) => {
    webCtx.effect(
      () => {
        const dispose = webCtx.webServer.register({
          kind: 'prefix',
          path: '/xiahua/settings',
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
      'xiahua-settings: http api',
    )
  })
}
