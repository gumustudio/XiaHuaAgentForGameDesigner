/**
 * 老版虾滑（%APPDATA%/xiahua-excel-lite）只读检测与分项安全导入器。
 *
 * 安全红线：
 * 1. 对老版目录执行 100% 只读操作，严禁修改、重命名或删除老版目录内任何文件；
 * 2. 导入项目环境与表格偏好时，自动剔除老版废弃或特定项目耦合字段
 *    （如 flowchartFolder、kgsceneIntegration、uePath、ueProjectPath、ueLogPath、aiConfig、browserConfig、mcpServers）；
 * 3. 导入用户自装 Skill 时，自动跳过老版内置 `innerskill`，逐个执行安全与格式校验后再拷入 `<XIAHUA_DATA_DIR>/skills/`；
 * 4. 导入历史长期记忆默认不勾选（防止混入旧项目数据），勾选后去重合并写入 `<XIAHUA_DATA_DIR>/memory/` 对应分类文件。
 */
import { randomUUID } from 'node:crypto'
import {
  cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync,
} from 'node:fs'
import { basename, extname, join, resolve } from 'node:path'
import { ensureXiaHuaDataDirs, resolveXiaHuaPaths, type XiaHuaPaths } from '../../scripts/xiahua-paths.ts'
import {
  shouldIgnoreEntryName,
  validateSkillDirectory,
} from '../xiahua-skill-manager/validator.ts'

const MAX_RECENT_ITEMS = 30

const IGNORED_LEGACY_SKILL_DIRS = new Set([
  'innerskill',
  'innerskills',
  'inner-skill',
  'inner-skills',
  'builtin',
  'built-in',
  '__macosx',
  'node_modules',
])

const STRIPPED_PROJECT_COUPLED_KEYS = [
  'flowchartFolder',
  'kgsceneIntegration',
  'uePath',
  'ueProjectPath',
  'ueLogPath',
  'aiConfig',
  'browserConfig',
  'mcpServers',
  'defaultOnlyMine',
]

export interface LegacyProfileCandidate {
  readonly name: string
  readonly isActive: boolean
  readonly excelFolder: string
  readonly projectFolder: string
  readonly warmupEnabled?: boolean
  readonly warmupSelectedFiles: string[]
  readonly autoOnlyMineFiles: string[]
}

export interface LegacySimpleModeCandidate {
  readonly userName?: string
  readonly autoOnlyMineFiles: string[]
  readonly presetColor?: string
  readonly firstHeaderRowHeight?: number
  readonly compactHeaderRowHeight?: number
  readonly ignoredSheetKeywords?: string[]
  readonly disableResize?: boolean
}

export interface LegacyRecentTableCandidate {
  readonly filePath: string
  readonly fileName: string
  readonly projectName: string
  readonly lastOpenedAt: number
}

export interface LegacySkillCandidate {
  readonly folderName: string
  readonly skillName: string
  readonly srcDir: string
  readonly valid: boolean
  readonly modelInvocable: boolean
  readonly issues: string[]
}

export interface LegacyMemoryItem {
  readonly sourceFile: string
  readonly targetFile: 'preferences.md' | 'lessons.md' | 'project.md' | 'recent.md'
  readonly line: string
}

export interface LegacyInspectionSummary {
  readonly detected: boolean
  readonly hasImportableData: boolean
  readonly legacyDir: string
  readonly configPath: string
  readonly hasConfig: boolean
  readonly profiles: {
    readonly count: number
    readonly names: string[]
    readonly activeName: string
  }
  readonly tablePrefs: {
    readonly hasSimpleMode: boolean
    readonly userName: string
    readonly autoOnlyMineCount: number
    readonly warmupCount: number
  }
  readonly recentFiles: {
    readonly count: number
  }
  readonly skills: {
    readonly count: number
    readonly validNames: string[]
    readonly invalidNames: string[]
    readonly skippedBuiltin: string[]
  }
  readonly memory: {
    readonly fileCount: number
    readonly entryCount: number
    readonly categories: string[]
  }
  readonly strippedLegacyFields: string[]
}

export interface LegacyImportOptions {
  readonly importProfilesAndPrefs?: boolean
  readonly importSkills?: boolean
  readonly importMemory?: boolean
}

export interface LegacyImportReport {
  readonly profilesImported: number
  readonly profilesUpdated: number
  readonly profileNames: string[]
  readonly prefsApplied: boolean
  readonly recentFilesImported: number
  readonly skillsImported: string[]
  readonly skillsSkipped: string[]
  readonly skillsRejected: Array<{ name: string; reason: string }>
  readonly memoryEntriesImported: number
  readonly memoryFilesUpdated: string[]
  readonly strippedLegacyFields: string[]
}

interface ParsedLegacyBundle {
  readonly inspection: LegacyInspectionSummary
  readonly profiles: LegacyProfileCandidate[]
  readonly simpleMode: LegacySimpleModeCandidate | null
  readonly globalWarmup: { enabled?: boolean; selectedFiles: string[] } | null
  readonly recentTables: LegacyRecentTableCandidate[]
  readonly skills: LegacySkillCandidate[]
  readonly memoryItems: LegacyMemoryItem[]
}

function cleanString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function normalizeRelFile(value: unknown): string {
  const s = cleanString(value)
  if (!s) return ''
  return s.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\/+/, '')
}

function uniqueStrings(list: unknown, mapper: (v: unknown) => string = cleanString): string[] {
  if (!Array.isArray(list)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of list) {
    const cleaned = mapper(item)
    if (!cleaned || seen.has(cleaned)) continue
    seen.add(cleaned)
    out.push(cleaned)
  }
  return out
}

function normalizePathKey(p: string): string {
  const resolved = resolve(String(p || '').trim())
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function normalizeColor(value: unknown): string | undefined {
  const s = cleanString(value)
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toUpperCase()
  return undefined
}

function normalizeInt(value: unknown, min: number, max: number): number | undefined {
  if (value === undefined || value === null || value === '') return undefined
  const n = Number(value)
  if (!Number.isFinite(n)) return undefined
  return Math.min(max, Math.max(min, Math.round(n)))
}

function collectRecentEntries(rawList: unknown, projectName: string, out: Map<string, LegacyRecentTableCandidate>): void {
  if (!Array.isArray(rawList)) return
  for (const item of rawList) {
    let rawPath = ''
    let rawName = ''
    let rawProject = projectName
    let rawTime = 0
    if (typeof item === 'string') {
      rawPath = cleanString(item)
    } else if (item && typeof item === 'object') {
      rawPath = cleanString((item as any).path || (item as any).filePath)
      rawName = cleanString((item as any).name || (item as any).fileName)
      rawProject = cleanString((item as any).projectName) || projectName
      const t = Number((item as any).lastOpenedAt || (item as any).openedAt || (item as any).timestamp || 0)
      if (Number.isFinite(t) && t > 0) rawTime = t
    }
    if (!rawPath) continue
    const resolved = resolve(rawPath)
    const key = normalizePathKey(resolved)
    const prev = out.get(key)
    if (!prev || rawTime > prev.lastOpenedAt) {
      out.set(key, {
        filePath: resolved,
        fileName: rawName || basename(resolved),
        projectName: rawProject,
        lastOpenedAt: rawTime || Date.now(),
      })
    }
  }
}

function parseLegacyMemoryDir(memoryDir: string): { items: LegacyMemoryItem[]; files: string[]; categories: string[] } {
  const items: LegacyMemoryItem[] = []
  const files = new Set<string>()
  const categories = new Set<string>()
  if (!existsSync(memoryDir)) {
    return { items, files: [], categories: [] }
  }

  let entries: any[] = []
  try {
    entries = readdirSync(memoryDir, { withFileTypes: true })
  } catch {
    return { items, files: [], categories: [] }
  }

  const mapFileToTarget = (fileName: string): LegacyMemoryItem['targetFile'] | null => {
    const lower = fileName.toLowerCase()
    if (lower === '.meta.json' || lower === 'index.md' || lower === 'archive.md') return null
    if (!lower.endsWith('.md') && !lower.endsWith('.txt')) return null
    if (lower === 'preferences.md' || lower === 'profile.md' || lower === 'memory.md') return 'preferences.md'
    if (lower === 'lessons.md') return 'lessons.md'
    if (lower === 'project.md') return 'project.md'
    if (lower === 'recent-sessions.md' || lower === 'recent.md') return 'recent.md'
    return 'recent.md'
  }

  const seenPerTarget = new Set<string>()

  for (const dirent of entries) {
    if (!dirent.isFile()) continue
    const targetFile = mapFileToTarget(dirent.name)
    if (!targetFile) continue

    let raw = ''
    try {
      raw = readFileSync(join(memoryDir, dirent.name), 'utf8')
    } catch {
      continue
    }

    const lines = raw.replace(/\r\n/g, '\n').split('\n')
    let fileHasEntry = false
    for (const rawLine of lines) {
      const trimmed = rawLine.trim()
      if (!trimmed) continue
      if (trimmed.startsWith('#') || trimmed.startsWith('<!--')) continue

      // 清洗 V1 Memory V2 行锚点：`- [2026-04-19] \`abcd123456\` 文本` -> `- [2026-04-19] 文本`
      let normalized = trimmed
      const v1Match = trimmed.match(/^-\s+\[(\d{4}-\d{2}-\d{2})\]\s+`[a-f0-9]{8,16}`\s+(.+)$/i)
      if (v1Match) {
        normalized = `- [${v1Match[1]}] ${v1Match[2].trim()}`
      } else if (!normalized.startsWith('- ') && !normalized.startsWith('* ')) {
        normalized = `- ${normalized}`
      }

      if (normalized.length <= 3) continue
      const dedupeKey = `${targetFile}::${normalized.toLowerCase()}`
      if (seenPerTarget.has(dedupeKey)) continue
      seenPerTarget.add(dedupeKey)

      fileHasEntry = true
      items.push({
        sourceFile: dirent.name,
        targetFile,
        line: normalized,
      })
    }

    if (fileHasEntry) {
      files.add(dirent.name)
      categories.add(targetFile)
    }
  }

  return {
    items,
    files: [...files],
    categories: [...categories],
  }
}

function parseLegacySkillsDir(skillsDir: string): {
  candidates: LegacySkillCandidate[]
  skippedBuiltin: string[]
} {
  const candidates: LegacySkillCandidate[] = []
  const skippedBuiltin: string[] = []
  if (!existsSync(skillsDir)) {
    return { candidates, skippedBuiltin }
  }

  let entries: any[] = []
  try {
    entries = readdirSync(skillsDir, { withFileTypes: true })
  } catch {
    return { candidates, skippedBuiltin }
  }

  for (const dirent of entries) {
    const entryName = String(dirent.name || '')
    if (!entryName || entryName.startsWith('.') || shouldIgnoreEntryName(entryName)) continue
    if (IGNORED_LEGACY_SKILL_DIRS.has(entryName.toLowerCase())) {
      skippedBuiltin.push(entryName)
      continue
    }
    const srcDir = join(skillsDir, entryName)
    let st
    try {
      st = lstatSync(srcDir)
    } catch {
      continue
    }
    if (st.isSymbolicLink() || !st.isDirectory()) continue

    const check = validateSkillDirectory(srcDir)
    const skillName = check.manifest?.name || entryName
    candidates.push({
      folderName: entryName,
      skillName,
      srcDir,
      valid: check.valid && Boolean(check.manifest?.name),
      modelInvocable: check.manifest ? !check.manifest.disableModelInvocation : true,
      issues: check.issues,
    })
  }

  candidates.sort((a, b) => a.skillName.localeCompare(b.skillName, 'zh-CN'))
  return { candidates, skippedBuiltin }
}

function parseLegacyBundle(pathsInput?: XiaHuaPaths): ParsedLegacyBundle {
  const paths = pathsInput || resolveXiaHuaPaths()
  const legacyDir = paths.legacyAppDataDir
  const configPath = join(legacyDir, 'config.json')
  const legacyExists = existsSync(legacyDir)
  const hasConfig = legacyExists && existsSync(configPath)

  const profiles: LegacyProfileCandidate[] = []
  let simpleMode: LegacySimpleModeCandidate | null = null
  let globalWarmup: { enabled?: boolean; selectedFiles: string[] } | null = null
  const recentMap = new Map<string, LegacyRecentTableCandidate>()
  const strippedFields = new Set<string>()

  if (hasConfig) {
    try {
      const cfg = JSON.parse(readFileSync(configPath, 'utf8'))
      if (cfg && typeof cfg === 'object') {
        for (const key of STRIPPED_PROJECT_COUPLED_KEYS) {
          if (cfg[key] !== undefined && cfg[key] !== null && cfg[key] !== '') {
            strippedFields.add(key)
          }
        }

        // 1. 解析全局 simpleMode
        if (cfg.simpleMode && typeof cfg.simpleMode === 'object') {
          const sm = cfg.simpleMode
          if (sm.defaultOnlyMine !== undefined) strippedFields.add('simpleMode.defaultOnlyMine')
          const userName = cleanString(sm.userName)
          const autoOnlyMineFiles = uniqueStrings(sm.autoOnlyMineFiles, normalizeRelFile)
          const presetColor = normalizeColor(sm.presetColor || sm.highlightColor)
          const firstHeaderRowHeight = normalizeInt(sm.firstHeaderRowHeight, 40, 400)
          const compactHeaderRowHeight = normalizeInt(sm.compactHeaderRowHeight, 16, 120)
          const ignoredSheetKeywords = Array.isArray(sm.ignoredSheetKeywords)
            ? uniqueStrings(sm.ignoredSheetKeywords)
            : undefined
          const disableResize = typeof sm.disableResize === 'boolean' ? sm.disableResize : undefined

          if (
            userName ||
            autoOnlyMineFiles.length > 0 ||
            presetColor ||
            firstHeaderRowHeight !== undefined ||
            compactHeaderRowHeight !== undefined ||
            (ignoredSheetKeywords && ignoredSheetKeywords.length > 0) ||
            disableResize !== undefined
          ) {
            simpleMode = {
              userName: userName || undefined,
              autoOnlyMineFiles,
              presetColor,
              firstHeaderRowHeight,
              compactHeaderRowHeight,
              ignoredSheetKeywords,
              disableResize,
            }
          }
        }

        // 2. 解析全局 quickSearchWarmup（兼顾老字段 favoriteExcelOptimization.selectedFiles）
        const warmupRaw = cfg.quickSearchWarmup && typeof cfg.quickSearchWarmup === 'object'
          ? cfg.quickSearchWarmup
          : null
        const favSelected = uniqueStrings(cfg.favoriteExcelOptimization?.selectedFiles, normalizeRelFile)
        const warmupSelected = uniqueStrings(warmupRaw?.selectedFiles, normalizeRelFile)
        const combinedWarmupFiles = warmupSelected.length > 0 ? warmupSelected : favSelected
        if (warmupRaw || combinedWarmupFiles.length > 0) {
          globalWarmup = {
            enabled: typeof warmupRaw?.enabled === 'boolean' ? warmupRaw.enabled : undefined,
            selectedFiles: combinedWarmupFiles,
          }
        }

        // 3. 解析多项目/分支环境 projectProfiles（自动剔除 flowchartFolder / kgsceneIntegration / uePath 等）
        const activeLegacyId = cleanString(cfg.activeProjectProfileId)
        const rawProfiles = Array.isArray(cfg.projectProfiles) ? cfg.projectProfiles : []
        const seenPathPairs = new Set<string>()

        for (let i = 0; i < rawProfiles.length; i++) {
          const p = rawProfiles[i]
          if (!p || typeof p !== 'object') continue
          for (const key of STRIPPED_PROJECT_COUPLED_KEYS) {
            if (p[key] !== undefined && p[key] !== null && p[key] !== '') {
              strippedFields.add(key)
            }
          }
          const excelFolder = cleanString(p.folderPath || p.excelFolder)
          const projectFolder = cleanString(p.projectFolder)
          const name = (cleanString(p.name) || `老版环境 ${i + 1}`).slice(0, 60)
          if (!excelFolder && !projectFolder) continue

          const ws = p.workspace && typeof p.workspace === 'object' ? p.workspace : {}
          const wsWarmup = uniqueStrings(
            ws.quickSearchWarmupSelectedFiles?.length ? ws.quickSearchWarmupSelectedFiles : ws.favoriteExcelFiles,
            normalizeRelFile,
          )
          const wsAutoOnlyMine = uniqueStrings(ws.autoOnlyMineFiles, normalizeRelFile)
          collectRecentEntries(ws.recentUniverFiles, name, recentMap)

          const isActive = Boolean(activeLegacyId && cleanString(p.id) === activeLegacyId)
          profiles.push({
            name,
            isActive,
            excelFolder,
            projectFolder,
            warmupEnabled: globalWarmup?.enabled,
            warmupSelectedFiles: wsWarmup.length > 0 ? wsWarmup : (isActive ? (globalWarmup?.selectedFiles || []) : []),
            autoOnlyMineFiles: wsAutoOnlyMine.length > 0 ? wsAutoOnlyMine : (isActive ? (simpleMode?.autoOnlyMineFiles || []) : []),
          })
          seenPathPairs.add(`${excelFolder.toLowerCase()}||${projectFolder.toLowerCase()}`)
        }

        // 若顶层 folderPath / projectFolder 有配置且未被 projectProfiles 涵盖，兜底合成一套老版默认环境
        const rootExcel = cleanString(cfg.folderPath || cfg.excelFolder)
        const rootProject = cleanString(cfg.projectFolder)
        if (rootExcel || rootProject) {
          const pairKey = `${rootExcel.toLowerCase()}||${rootProject.toLowerCase()}`
          if (!seenPathPairs.has(pairKey)) {
            const inferredName = cleanString(basename(rootProject || rootExcel)) || '老版项目环境'
            profiles.push({
              name: inferredName.slice(0, 60),
              isActive: profiles.length === 0,
              excelFolder: rootExcel,
              projectFolder: rootProject,
              warmupEnabled: globalWarmup?.enabled,
              warmupSelectedFiles: globalWarmup?.selectedFiles || [],
              autoOnlyMineFiles: simpleMode?.autoOnlyMineFiles || [],
            })
          }
        }

        // 4. 解析顶层 recentUniverFiles
        const activeProfileName = profiles.find((p) => p.isActive)?.name || profiles[0]?.name || ''
        collectRecentEntries(cfg.recentUniverFiles, activeProfileName, recentMap)
      }
    } catch {
      // 损坏的老版 config.json 安全降级，不报错阻断
    }
  }

  const { candidates: skillCandidates, skippedBuiltin } = legacyExists
    ? parseLegacySkillsDir(join(legacyDir, 'skills'))
    : { candidates: [], skippedBuiltin: [] }

  const memoryParsed = legacyExists
    ? parseLegacyMemoryDir(join(legacyDir, 'memory'))
    : { items: [], files: [], categories: [] }

  const validSkillNames = skillCandidates.filter((s) => s.valid).map((s) => s.skillName)
  const invalidSkillNames = skillCandidates.filter((s) => !s.valid).map((s) => s.folderName)
  const recentTables = [...recentMap.values()].sort((a, b) => b.lastOpenedAt - a.lastOpenedAt).slice(0, MAX_RECENT_ITEMS)

  const hasSimpleMode = Boolean(simpleMode)
  const warmupCount = Math.max(
    globalWarmup?.selectedFiles.length || 0,
    ...profiles.map((p) => p.warmupSelectedFiles.length),
  )
  const autoOnlyMineCount = Math.max(
    simpleMode?.autoOnlyMineFiles.length || 0,
    ...profiles.map((p) => p.autoOnlyMineFiles.length),
  )

  const detected = legacyExists && (hasConfig || skillCandidates.length > 0 || memoryParsed.items.length > 0)
  const hasImportableData =
    profiles.length > 0 ||
    hasSimpleMode ||
    warmupCount > 0 ||
    recentTables.length > 0 ||
    validSkillNames.length > 0 ||
    memoryParsed.items.length > 0

  const inspection: LegacyInspectionSummary = {
    detected,
    hasImportableData,
    legacyDir,
    configPath,
    hasConfig,
    profiles: {
      count: profiles.length,
      names: profiles.map((p) => p.name),
      activeName: profiles.find((p) => p.isActive)?.name || profiles[0]?.name || '',
    },
    tablePrefs: {
      hasSimpleMode,
      userName: simpleMode?.userName || '',
      autoOnlyMineCount,
      warmupCount,
    },
    recentFiles: {
      count: recentTables.length,
    },
    skills: {
      count: validSkillNames.length,
      validNames: validSkillNames,
      invalidNames: invalidSkillNames,
      skippedBuiltin,
    },
    memory: {
      fileCount: memoryParsed.files.length,
      entryCount: memoryParsed.items.length,
      categories: memoryParsed.categories,
    },
    strippedLegacyFields: [...strippedFields],
  }

  return {
    inspection,
    profiles,
    simpleMode,
    globalWarmup,
    recentTables,
    skills: skillCandidates,
    memoryItems: memoryParsed.items,
  }
}

export function inspectLegacyData(pathsInput?: XiaHuaPaths): LegacyInspectionSummary {
  return parseLegacyBundle(pathsInput).inspection
}

function mergeRecentTablesFile(recentFilePath: string, incoming: readonly LegacyRecentTableCandidate[]): number {
  if (incoming.length === 0) return 0
  let existing: Array<{
    filePath: string
    fileName: string
    ext: string
    projectName: string
    lastOpenedAt: number
  }> = []

  if (existsSync(recentFilePath)) {
    try {
      const parsed = JSON.parse(readFileSync(recentFilePath, 'utf8'))
      const list = Array.isArray(parsed?.items) ? parsed.items : Array.isArray(parsed) ? parsed : []
      existing = list.filter((it: any) => it && typeof it.filePath === 'string' && it.filePath.trim())
    } catch {
      existing = []
    }
  }

  const seen = new Set(existing.map((it) => normalizePathKey(it.filePath)))
  let added = 0
  const appended: typeof existing = []
  for (const item of incoming) {
    const key = normalizePathKey(item.filePath)
    if (seen.has(key)) continue
    seen.add(key)
    appended.push({
      filePath: item.filePath,
      fileName: item.fileName || basename(item.filePath),
      ext: extname(item.filePath).replace(/^\./, '').toUpperCase() || 'TBL',
      projectName: item.projectName || '',
      lastOpenedAt: item.lastOpenedAt || Date.now(),
    })
    added += 1
  }

  if (added === 0) return 0
  const merged = [...existing, ...appended].slice(0, MAX_RECENT_ITEMS)
  mkdirSync(resolve(recentFilePath, '..'), { recursive: true })
  const tmp = `${recentFilePath}.${process.pid}.tmp`
  writeFileSync(tmp, `${JSON.stringify({ version: 1, items: merged }, null, 2)}\n`, 'utf8')
  renameSync(tmp, recentFilePath)
  return added
}

function appendMemoryItemsToV2(
  memoryDir: string,
  items: readonly LegacyMemoryItem[],
  memoryService?: { readFile?: (file: string) => any; writeFile?: (file: string, content: string, mode?: 'append' | 'replace') => any },
): { imported: number; updatedFiles: string[] } {
  if (items.length === 0) return { imported: 0, updatedFiles: [] }

  const grouped = new Map<LegacyMemoryItem['targetFile'], string[]>()
  for (const item of items) {
    const arr = grouped.get(item.targetFile) || []
    arr.push(item.line)
    grouped.set(item.targetFile, arr)
  }

  const today = new Date().toISOString().slice(0, 10)
  let imported = 0
  const updatedFiles: string[] = []

  for (const [targetFile, lines] of grouped.entries()) {
    const targetPath = join(memoryDir, targetFile)
    let existingText = ''
    try {
      if (memoryService?.readFile) {
        existingText = String(memoryService.readFile(targetFile)?.content || '')
      } else if (existsSync(targetPath)) {
        existingText = readFileSync(targetPath, 'utf8')
      }
    } catch {
      existingText = ''
    }

    const existingLines = new Set(
      existingText
        .replace(/\r\n/g, '\n')
        .split('\n')
        .map((l) => l.trim().toLowerCase())
        .filter(Boolean),
    )

    const freshLines = lines.filter((line) => !existingLines.has(line.trim().toLowerCase()))
    if (freshLines.length === 0) continue

    const block = `## 从老版虾滑导入（${today}）\n${freshLines.join('\n')}\n`

    if (memoryService?.writeFile) {
      const writeRes = memoryService.writeFile(targetFile, block, 'append')
      if (writeRes && writeRes.ok === false) {
        continue
      }
    } else {
      mkdirSync(memoryDir, { recursive: true })
      const cleanedExisting = existingText
        .replace(/^<!-- xiahua-memory:empty -->\n?/gm, '')
        .trimEnd()
      const nextContent = cleanedExisting ? `${cleanedExisting}\n\n${block}` : `# ${targetFile}\n\n${block}`
      const tmp = `${targetPath}.${process.pid}.tmp`
      writeFileSync(tmp, nextContent, 'utf8')
      renameSync(tmp, targetPath)
    }

    imported += freshLines.length
    updatedFiles.push(targetFile)
  }

  return { imported, updatedFiles }
}

export interface LegacyImportContext {
  readonly currentState: {
    version: 1
    activeProfileId: string
    profiles: any[]
    workspaceMap?: Record<string, string>
  }
  readonly saveSettings: (next: any) => any
  readonly normalizeWarmup: (raw: any) => any
  readonly normalizeSimpleMode: (raw: any) => any
  readonly skillManager?: {
    markImported?: (skillName: string, modelInvocable?: boolean) => void
    refresh?: () => void
  }
  readonly memoryService?: {
    readFile?: (file: string) => any
    writeFile?: (file: string, content: string, mode?: 'append' | 'replace') => any
  }
  readonly paths?: XiaHuaPaths
}

export function runLegacyImport(
  options: LegacyImportOptions,
  importCtx: LegacyImportContext,
): { report: LegacyImportReport; inspection: LegacyInspectionSummary } {
  const paths = ensureXiaHuaDataDirs(importCtx.paths || resolveXiaHuaPaths())
  const bundle = parseLegacyBundle(paths)

  const doProfilesAndPrefs = options.importProfilesAndPrefs !== false
  const doSkills = options.importSkills === true
  const doMemory = options.importMemory === true

  let profilesImported = 0
  let profilesUpdated = 0
  const profileNames: string[] = []
  let prefsApplied = false
  let recentFilesImported = 0
  const skillsImported: string[] = []
  const skillsSkipped: string[] = []
  const skillsRejected: Array<{ name: string; reason: string }> = []
  let memoryEntriesImported = 0
  let memoryFilesUpdated: string[] = []

  // ── 1. 项目环境 + 表格偏好 + 最近打开表格记录 ─────────────────────────────
  if (doProfilesAndPrefs) {
    const curState = importCtx.currentState
    let nextProfiles = curState.profiles.map((p) => ({
      ...p,
      quickSearchWarmup: { ...p.quickSearchWarmup, selectedFiles: [...(p.quickSearchWarmup?.selectedFiles || [])] },
      simpleMode: {
        ...p.simpleMode,
        autoOnlyMineFiles: [...(p.simpleMode?.autoOnlyMineFiles || [])],
        ignoredSheetKeywords: [...(p.simpleMode?.ignoredSheetKeywords || [])],
      },
    }))
    let nextActiveId = curState.activeProfileId
    const nowIso = new Date().toISOString()

    const applySimpleModeMerge = (base: any, extraAutoOnlyMine: string[] = []) => {
      const sm = bundle.simpleMode
      const mergedAuto = uniqueStrings([
        ...(base?.autoOnlyMineFiles || []),
        ...(extraAutoOnlyMine || []),
      ], normalizeRelFile)
      if (!sm && extraAutoOnlyMine.length === 0) return base
      return importCtx.normalizeSimpleMode({
        ...base,
        userName: cleanString(base?.userName) || sm?.userName || '',
        autoOnlyMineFiles: mergedAuto,
        presetColor: sm?.presetColor || base?.presetColor,
        firstHeaderRowHeight: sm?.firstHeaderRowHeight ?? base?.firstHeaderRowHeight,
        compactHeaderRowHeight: sm?.compactHeaderRowHeight ?? base?.compactHeaderRowHeight,
        ignoredSheetKeywords: sm?.ignoredSheetKeywords?.length
          ? sm.ignoredSheetKeywords
          : base?.ignoredSheetKeywords,
        disableResize: sm?.disableResize ?? base?.disableResize,
      })
    }

    const applyWarmupMerge = (base: any, extraSelected: string[] = [], enabledOverride?: boolean) => {
      const mergedSelected = uniqueStrings([
        ...(base?.selectedFiles || []),
        ...(extraSelected || []),
      ], normalizeRelFile)
      return importCtx.normalizeWarmup({
        ...base,
        enabled: enabledOverride ?? base?.enabled,
        selectedFiles: mergedSelected,
      })
    }

    const isSingleBlankDefault =
      nextProfiles.length === 1 &&
      nextProfiles[0].id === 'default' &&
      !cleanString(nextProfiles[0].excelFolder) &&
      !cleanString(nextProfiles[0].projectFolder)

    if (bundle.profiles.length > 0) {
      const baseTemplate = nextProfiles[0]
      if (isSingleBlankDefault) {
        nextProfiles = []
      }

      const existingNames = new Set(nextProfiles.map((p) => p.name))

      for (const candidate of bundle.profiles) {
        // 检查是否已有相同目录组合的环境，避免重复创建
        const matchedIdx = nextProfiles.findIndex(
          (p) =>
            cleanString(p.excelFolder).toLowerCase() === candidate.excelFolder.toLowerCase() &&
            cleanString(p.projectFolder).toLowerCase() === candidate.projectFolder.toLowerCase(),
        )

        if (matchedIdx >= 0) {
          const target = nextProfiles[matchedIdx]
          nextProfiles[matchedIdx] = {
            ...target,
            quickSearchWarmup: applyWarmupMerge(
              target.quickSearchWarmup,
              candidate.warmupSelectedFiles,
              candidate.warmupEnabled,
            ),
            simpleMode: applySimpleModeMerge(target.simpleMode, candidate.autoOnlyMineFiles),
            updatedAt: nowIso,
          }
          profilesUpdated += 1
          profileNames.push(target.name)
          if (candidate.isActive && isSingleBlankDefault) {
            nextActiveId = target.id
          }
          continue
        }

        let finalName = candidate.name
        if (existingNames.has(finalName)) {
          let seq = 1
          let trial = `${finalName}（老版）`
          while (existingNames.has(trial)) {
            seq += 1
            trial = `${finalName}（老版 ${seq}）`
          }
          finalName = trial.slice(0, 60)
        }
        existingNames.add(finalName)

        const newId = randomUUID()
        nextProfiles.push({
          id: newId,
          name: finalName,
          excelFolder: candidate.excelFolder,
          projectFolder: candidate.projectFolder,
          quickSearchWarmup: applyWarmupMerge(
            baseTemplate?.quickSearchWarmup || {},
            candidate.warmupSelectedFiles,
            candidate.warmupEnabled,
          ),
          simpleMode: applySimpleModeMerge(
            baseTemplate?.simpleMode || {},
            candidate.autoOnlyMineFiles,
          ),
          updatedAt: nowIso,
        })
        profilesImported += 1
        profileNames.push(finalName)
        if (candidate.isActive || (isSingleBlankDefault && profilesImported === 1)) {
          nextActiveId = newId
        }
      }

      if (!nextProfiles.some((p) => p.id === nextActiveId) && nextProfiles.length > 0) {
        nextActiveId = nextProfiles[0].id
      }
      prefsApplied = Boolean(bundle.simpleMode || bundle.globalWarmup)
    } else if (bundle.simpleMode || bundle.globalWarmup) {
      // 无项目目录，仅合并老版表格偏好到当前激活环境
      const activeIdx = Math.max(0, nextProfiles.findIndex((p) => p.id === nextActiveId))
      const active = nextProfiles[activeIdx]
      if (active) {
        nextProfiles[activeIdx] = {
          ...active,
          quickSearchWarmup: applyWarmupMerge(
            active.quickSearchWarmup,
            bundle.globalWarmup?.selectedFiles || [],
            bundle.globalWarmup?.enabled,
          ),
          simpleMode: applySimpleModeMerge(
            active.simpleMode,
            bundle.simpleMode?.autoOnlyMineFiles || [],
          ),
          updatedAt: nowIso,
        }
        prefsApplied = true
      }
    }

    if (profilesImported > 0 || profilesUpdated > 0 || prefsApplied) {
      importCtx.saveSettings({
        ...curState,
        activeProfileId: nextActiveId,
        profiles: nextProfiles,
      })
    }

    recentFilesImported = mergeRecentTablesFile(paths.recentTablesFile, bundle.recentTables)
  }

  // ── 2. 用户自装 Skill（安全校验后拷贝，跳过 innerskill，不覆盖同名已有技能） ──
  if (doSkills) {
    mkdirSync(paths.userSkillsDir, { recursive: true })
    for (const candidate of bundle.skills) {
      if (!candidate.valid) {
        skillsRejected.push({
          name: candidate.folderName,
          reason: candidate.issues.join('；') || 'SKILL.md 格式校验未通过',
        })
        continue
      }
      const targetDir = join(paths.userSkillsDir, candidate.skillName)
      if (existsSync(targetDir)) {
        skillsSkipped.push(candidate.skillName)
        continue
      }
      try {
        cpSync(candidate.srcDir, targetDir, {
          recursive: true,
          filter: (src) => {
            const name = basename(src)
            if (shouldIgnoreEntryName(name)) return false
            try {
              if (lstatSync(src).isSymbolicLink()) return false
            } catch {
              return false
            }
            return true
          },
        })
        importCtx.skillManager?.markImported?.(candidate.skillName, candidate.modelInvocable)
        skillsImported.push(candidate.skillName)
      } catch (err: any) {
        skillsRejected.push({
          name: candidate.skillName,
          reason: err instanceof Error ? err.message : String(err),
        })
      }
    }
    if (skillsImported.length > 0) {
      importCtx.skillManager?.refresh?.()
    }
  }

  // ── 3. 历史长期记忆（默认不勾，勾选后去重追加合并到 V2 memory/） ───────────
  if (doMemory) {
    const memRes = appendMemoryItemsToV2(paths.memoryDir, bundle.memoryItems, importCtx.memoryService)
    memoryEntriesImported = memRes.imported
    memoryFilesUpdated = memRes.updatedFiles
  }

  return {
    report: {
      profilesImported,
      profilesUpdated,
      profileNames,
      prefsApplied,
      recentFilesImported,
      skillsImported,
      skillsSkipped,
      skillsRejected,
      memoryEntriesImported,
      memoryFilesUpdated,
      strippedLegacyFields: bundle.inspection.strippedLegacyFields,
    },
    inspection: bundle.inspection,
  }
}
