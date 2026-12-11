/**
 * 虾滑 V2 原生分层 Markdown 长期记忆存储层。
 *
 * 存储路径：`$DSH_HOME/xiahua-memory/`
 * 文件结构（人类可读、可直接手动编辑）：
 * - `MEMORY.md`      ：常驻精简核心索引（硬上限 ≤ 150 行且 ≤ 4096 字节 UTF-8），自动注入虾滑策划模式上下文
 * - `project.md`     ：项目配表规范、表头结构、数值公式与业务术语
 * - `lessons.md`     ：被用户纠正过的踩坑教训（必须包含“错误做法 -> 下次遇到怎么做”）
 * - `preferences.md` ：策划个人工作与输出偏好
 * - `recent.md`      ：带日期（YYYY-MM-DD）的近期推进事项
 * - `archive.md`     ：冷归档文件（超过 14 天未再触及的临时记录移入此文件，只归档不硬删）
 * - `dream-state.json`：AutoDream 定时任务种子记录与增量采集游标状态
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { ensureXiaHuaDataDirs, resolveXiaHuaPaths } from '../../scripts/xiahua-paths.ts'

export const MEMORY_INDEX_MAX_LINES = 150
export const MEMORY_INDEX_MAX_BYTES = 4096

const EMPTY_MARKER = '<!-- xiahua-memory:empty -->'

export type MemoryFileName =
  | 'MEMORY.md'
  | 'project.md'
  | 'lessons.md'
  | 'preferences.md'
  | 'recent.md'
  | 'archive.md'

export const MEMORY_FILES: readonly MemoryFileName[] = [
  'MEMORY.md',
  'project.md',
  'lessons.md',
  'preferences.md',
  'recent.md',
  'archive.md',
]

const FILE_ALIASES: Record<string, MemoryFileName> = {
  'memory': 'MEMORY.md',
  'memory.md': 'MEMORY.md',
  'index': 'MEMORY.md',
  'index.md': 'MEMORY.md',
  'project': 'project.md',
  'project.md': 'project.md',
  'lessons': 'lessons.md',
  'lesson': 'lessons.md',
  'lessons.md': 'lessons.md',
  'preferences': 'preferences.md',
  'preference': 'preferences.md',
  'prefs': 'preferences.md',
  'preferences.md': 'preferences.md',
  'recent': 'recent.md',
  'recent.md': 'recent.md',
  'archive': 'archive.md',
  'archive.md': 'archive.md',
}

const DEFAULT_TEMPLATES: Record<MemoryFileName, string> = {
  'MEMORY.md': [
    '# 虾滑长期记忆索引（MEMORY.md）',
    '',
    EMPTY_MARKER,
    '<!-- 精简核心索引（硬上限：<= 150 行且 <= 4KB），由日常记录与每日 AutoDream 维护。 -->',
    '',
  ].join('\n'),
  'project.md': [
    '# 项目规范与业务术语（project.md）',
    '',
    EMPTY_MARKER,
    '<!-- 记录项目配表规范、表头结构、ID 规则、数值公式与核心业务术语。 -->',
    '',
  ].join('\n'),
  'lessons.md': [
    '# 踩坑教训（lessons.md）',
    '',
    EMPTY_MARKER,
    '<!-- 记录被策划纠正过的踩坑教训，每条必须写成“错误做法 -> 下次遇到怎么做”。 -->',
    '',
  ].join('\n'),
  'preferences.md': [
    '# 策划工作与输出偏好（preferences.md）',
    '',
    EMPTY_MARKER,
    '<!-- 记录策划个人工作习惯、表格/工具偏好与回复格式偏好。 -->',
    '',
  ].join('\n'),
  'recent.md': [
    '# 近期推进事项（recent.md）',
    '',
    EMPTY_MARKER,
    '<!-- 记录带日期（YYYY-MM-DD）的近期工作进展；超过 14 天未触及的临时记录由 AutoDream 移入 archive.md。 -->',
    '',
  ].join('\n'),
  'archive.md': [
    '# 长期记忆冷归档（archive.md）',
    '',
    EMPTY_MARKER,
    '<!-- 只归档不硬删：保存从 recent.md 迁入的历史临时记录。 -->',
    '',
  ].join('\n'),
}

export interface DreamState {
  version: 1
  seededScheduleId: string | null
  dreamSessionId: string | null
  lastDreamAt: string | null
  lastRunAt: string | null
  lastSummary: string | null
  runsCount: number
}

const DEFAULT_DREAM_STATE: DreamState = {
  version: 1,
  seededScheduleId: null,
  dreamSessionId: null,
  lastDreamAt: null,
  lastRunAt: null,
  lastSummary: null,
  runsCount: 0,
}

export interface MemoryFileRecord {
  file: MemoryFileName
  path: string
  content: string
  lines: number
  bytes: number
  isEmptyTemplate: boolean
  updatedAt: string
}

export interface MemoryWriteResult {
  ok: boolean
  file?: MemoryFileName
  path?: string
  mode?: 'replace' | 'append'
  lines?: number
  bytes?: number
  code?: string
  error?: string
  maxLines?: number
  maxBytes?: number
  hint?: string
}

function cleanString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

export function resolveDshHome(): string {
  return resolveXiaHuaPaths().dshHome
}

export function resolveMemoryDir(): string {
  return ensureXiaHuaDataDirs(resolveXiaHuaPaths()).memoryDir
}

export function resolveMemoryFileName(raw: unknown): MemoryFileName | null {
  const key = cleanString(raw).toLowerCase()
  if (!key) return null
  return FILE_ALIASES[key] ?? null
}

function normalizeMarkdown(text: string): string {
  const lf = String(text ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const trimmedEnd = lf.replace(/[ \t]+$/gm, '').replace(/\n{3,}$/g, '\n')
  return trimmedEnd.endsWith('\n') ? trimmedEnd : `${trimmedEnd}\n`
}

function countLines(text: string): number {
  if (!text) return 0
  const trimmed = text.endsWith('\n') ? text.slice(0, -1) : text
  if (!trimmed) return 0
  return trimmed.split('\n').length
}

function stripTemplatePlaceholder(existing: string): string {
  return existing
    .replace(new RegExp(`^${EMPTY_MARKER}\\n?`, 'gm'), '')
    .replace(/^<!--[\s\S]*?-->\n?/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trimEnd()
}

function hasSubstantiveContent(text: string): boolean {
  if (!text || text.includes(EMPTY_MARKER)) return false
  const stripped = text
    .replace(/<!--[\s\S]*?-->/g, '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'))
  return stripped.length > 0
}

function atomicWriteText(filePath: string, content: string): void {
  mkdirSync(resolve(filePath, '..'), { recursive: true })
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`
  writeFileSync(tmpPath, content, 'utf8')
  try {
    renameSync(tmpPath, filePath)
  } catch {
    writeFileSync(filePath, content, 'utf8')
    try { rmSync(tmpPath, { force: true }) } catch { /* ignore */ }
  }
}

function truncateIndexToHardBounds(raw: string): { text: string; truncated: boolean } {
  const normalized = normalizeMarkdown(raw)
  const rawLines = normalized.replace(/\n$/, '').split('\n')
  let truncated = false
  const kept: string[] = []
  let byteCount = 0

  for (let i = 0; i < rawLines.length; i++) {
    if (kept.length >= MEMORY_INDEX_MAX_LINES) {
      truncated = true
      break
    }
    const line = rawLines[i]
    const lineBytes = Buffer.byteLength(`${line}\n`, 'utf8')
    if (byteCount + lineBytes > MEMORY_INDEX_MAX_BYTES) {
      truncated = true
      break
    }
    kept.push(line)
    byteCount += lineBytes
  }

  return {
    text: kept.join('\n'),
    truncated,
  }
}

export class XiaHuaMemoryStore {
  readonly memoryDir: string
  readonly statePath: string

  constructor(memoryDir = resolveMemoryDir()) {
    this.memoryDir = memoryDir
    this.statePath = join(memoryDir, 'dream-state.json')
    this.ensureInitialized()
  }

  ensureInitialized(): void {
    mkdirSync(this.memoryDir, { recursive: true })
    for (const file of MEMORY_FILES) {
      const fullPath = join(this.memoryDir, file)
      if (!existsSync(fullPath)) {
        atomicWriteText(fullPath, DEFAULT_TEMPLATES[file])
      }
    }
    if (!existsSync(this.statePath)) {
      atomicWriteText(this.statePath, `${JSON.stringify(DEFAULT_DREAM_STATE, null, 2)}\n`)
    }
  }

  getFilePath(file: MemoryFileName): string {
    return join(this.memoryDir, file)
  }

  readFile(rawTarget: unknown): MemoryFileRecord {
    this.ensureInitialized()
    const file = resolveMemoryFileName(rawTarget)
    if (!file) {
      throw new Error(`不支持的记忆文件名 "${String(rawTarget ?? '')}"，可选：${MEMORY_FILES.join(', ')}`)
    }
    const fullPath = this.getFilePath(file)
    const content = existsSync(fullPath) ? readFileSync(fullPath, 'utf8') : DEFAULT_TEMPLATES[file]
    let updatedAt = ''
    try {
      updatedAt = statSync(fullPath).mtime.toISOString()
    } catch {
      updatedAt = new Date().toISOString()
    }
    return {
      file,
      path: fullPath,
      content,
      lines: countLines(content),
      bytes: Buffer.byteLength(content, 'utf8'),
      isEmptyTemplate: !hasSubstantiveContent(content),
      updatedAt,
    }
  }

  listFiles(): {
    memoryDir: string
    limits: { indexMaxLines: number; indexMaxBytes: number }
    files: Array<Omit<MemoryFileRecord, 'content'>>
    dreamState: DreamState
  } {
    this.ensureInitialized()
    const files = MEMORY_FILES.map((file) => {
      const rec = this.readFile(file)
      return {
        file: rec.file,
        path: rec.path,
        lines: rec.lines,
        bytes: rec.bytes,
        isEmptyTemplate: rec.isEmptyTemplate,
        updatedAt: rec.updatedAt,
      }
    })
    return {
      memoryDir: this.memoryDir,
      limits: {
        indexMaxLines: MEMORY_INDEX_MAX_LINES,
        indexMaxBytes: MEMORY_INDEX_MAX_BYTES,
      },
      files,
      dreamState: this.readDreamState(),
    }
  }

  writeFile(rawTarget: unknown, rawContent: unknown, rawMode?: unknown): MemoryWriteResult {
    this.ensureInitialized()
    const file = resolveMemoryFileName(rawTarget)
    if (!file) {
      return {
        ok: false,
        code: 'INVALID_MEMORY_FILE',
        error: `不支持的记忆文件名 "${String(rawTarget ?? '')}"，可选：${MEMORY_FILES.join(', ')}`,
      }
    }

    const incoming = typeof rawContent === 'string' ? rawContent : ''
    if (!incoming.trim()) {
      return {
        ok: false,
        code: 'EMPTY_CONTENT',
        file,
        error: '写入内容不能为空。',
      }
    }

    const requestedMode = cleanString(rawMode).toLowerCase()
    const defaultMode: 'replace' | 'append' = file === 'archive.md' ? 'append' : 'replace'
    const mode: 'replace' | 'append' =
      requestedMode === 'append' ? 'append'
        : requestedMode === 'replace' ? 'replace'
          : defaultMode

    const current = this.readFile(file)
    let nextContent: string

    if (mode === 'append') {
      const base = stripTemplatePlaceholder(current.content)
      const chunk = incoming.replace(/\r\n/g, '\n').trim()
      nextContent = normalizeMarkdown(base ? `${base}\n\n${chunk}` : chunk)
    } else {
      // archive.md 遵循“只归档不硬删”原则，阻止通过 replace 丢弃已有归档内容
      if (file === 'archive.md' && !current.isEmptyTemplate) {
        const prevCore = stripTemplatePlaceholder(current.content)
        const nextNorm = normalizeMarkdown(incoming)
        if (Buffer.byteLength(nextNorm, 'utf8') < Buffer.byteLength(prevCore, 'utf8')) {
          return {
            ok: false,
            code: 'ARCHIVE_APPEND_ONLY',
            file,
            error: 'archive.md 为冷归档文件，遵循“只归档不硬删”原则，禁止通过 replace 删减旧归档。请改用 mode="append" 追加归档条目。',
          }
        }
      }
      nextContent = normalizeMarkdown(incoming.replace(new RegExp(`^${EMPTY_MARKER}\\n?`, 'gm'), ''))
    }

    const lines = countLines(nextContent)
    const bytes = Buffer.byteLength(nextContent, 'utf8')

    if (file === 'MEMORY.md' && (lines > MEMORY_INDEX_MAX_LINES || bytes > MEMORY_INDEX_MAX_BYTES)) {
      return {
        ok: false,
        code: 'MEMORY_INDEX_LIMIT_EXCEEDED',
        file,
        lines,
        bytes,
        maxLines: MEMORY_INDEX_MAX_LINES,
        maxBytes: MEMORY_INDEX_MAX_BYTES,
        error: `MEMORY.md 超出硬上限（当前 ${lines} 行 / ${bytes} 字节，上限 ${MEMORY_INDEX_MAX_LINES} 行 / ${MEMORY_INDEX_MAX_BYTES} 字节）。请进一步精炼索引条目，将细节放入 project.md / lessons.md / preferences.md / recent.md 后重写 MEMORY.md。`,
        hint: '只保留高频核心规则、近期关键结论与分类文件指引，避免逐字搬运详细记录。',
      }
    }

    const fullPath = this.getFilePath(file)
    atomicWriteText(fullPath, nextContent)
    return {
      ok: true,
      file,
      path: fullPath,
      mode,
      lines,
      bytes,
    }
  }

  getPromptIndex(): string {
    this.ensureInitialized()
    const indexRec = this.readFile('MEMORY.md')
    if (indexRec.isEmptyTemplate) {
      return ''
    }
    const { text, truncated } = truncateIndexToHardBounds(indexRec.content)
    const cleanText = text.trim()
    if (!cleanText) return ''

    const header = [
      `[虾滑跨会话长期记忆索引（来自 ${indexRec.path}）]`,
      '以下为已沉淀的核心长期记忆精简索引；需查阅完整细节时调用 `xiahua_memory_read`（支持 project.md / lessons.md / preferences.md / recent.md / archive.md），当策划叮嘱“记住 XXX”或纠正错误时调用 `xiahua_memory_write` 及时写入。',
      '',
      cleanText,
    ]
    if (truncated) {
      header.push('', '（注：MEMORY.md 已按 150 行 / 4KB 上限截断展示，更多细节请用 xiahua_memory_read 查阅对应分类文件。）')
    }
    return header.join('\n')
  }

  readDreamState(): DreamState {
    this.ensureInitialized()
    try {
      const raw = JSON.parse(readFileSync(this.statePath, 'utf8'))
      return {
        version: 1,
        seededScheduleId: typeof raw?.seededScheduleId === 'string' && raw.seededScheduleId.trim() ? raw.seededScheduleId.trim() : null,
        dreamSessionId: typeof raw?.dreamSessionId === 'string' && raw.dreamSessionId.trim() ? raw.dreamSessionId.trim() : null,
        lastDreamAt: typeof raw?.lastDreamAt === 'string' && raw.lastDreamAt.trim() ? raw.lastDreamAt.trim() : null,
        lastRunAt: typeof raw?.lastRunAt === 'string' && raw.lastRunAt.trim() ? raw.lastRunAt.trim() : null,
        lastSummary: typeof raw?.lastSummary === 'string' && raw.lastSummary.trim() ? raw.lastSummary.trim() : null,
        runsCount: Number.isSafeInteger(raw?.runsCount) && raw.runsCount >= 0 ? raw.runsCount : 0,
      }
    } catch {
      return { ...DEFAULT_DREAM_STATE }
    }
  }

  updateDreamState(patch: Partial<DreamState>): DreamState {
    const prev = this.readDreamState()
    const next: DreamState = {
      version: 1,
      seededScheduleId: patch.seededScheduleId !== undefined ? patch.seededScheduleId : prev.seededScheduleId,
      dreamSessionId: patch.dreamSessionId !== undefined ? patch.dreamSessionId : prev.dreamSessionId,
      lastDreamAt: patch.lastDreamAt !== undefined ? patch.lastDreamAt : prev.lastDreamAt,
      lastRunAt: patch.lastRunAt !== undefined ? patch.lastRunAt : prev.lastRunAt,
      lastSummary: patch.lastSummary !== undefined ? patch.lastSummary : prev.lastSummary,
      runsCount: patch.runsCount !== undefined ? patch.runsCount : prev.runsCount,
    }
    atomicWriteText(this.statePath, `${JSON.stringify(next, null, 2)}\n`)
    return next
  }
}
