/**
 * 虾滑 V2 技能格式与安全校验器（参考 V1 skills-validator.ts 并对齐 DSH ctx.skills 命名契约）。
 *
 * 职责：
 * 1. 解析 SKILL.md YAML frontmatter 与正文内容；
 * 2. 校验技能名（对齐 DSH kebab-case 规范）与必填描述字段；
 * 3. 安全扫描目录结构：黑名单目录、黑名单扩展名、分级文件大小上限、文本扩展名 NUL 字节防伪造；
 * 4. 运行时依赖检查：检测 requires.env、requires.bins 与 os 平台兼容性，生成非致命告警列表。
 */
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs'
import { delimiter, extname, join, relative } from 'node:path'

/** 与 DeepSeek Harness ctx.skills 完全一致的技能标识符规则 */
export const SKILL_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/** 运行时缓存或系统垃圾目录/文件：扫描时忽略 */
const IGNORED_NAMES = new Set<string>([
  '__pycache__',
  '__MACOSX',
  '.DS_Store',
  'Thumbs.db',
])

/** 禁止出现在技能包中的高危/膨胀目录 */
const BLOCKED_DIR_NAMES = new Set<string>([
  'node_modules', 'venv', '.venv', 'env',
  '.git', '.svn', '.hg',
  '.idea', '.vscode',
  'dist', 'build', 'out', '.next', 'target',
])

/** 禁止出现在技能包中的文件扩展名（可执行文件、嵌套压缩包、大型媒体、字体） */
const BLOCKED_EXTENSIONS = new Set<string>([
  '.exe', '.dll', '.so', '.dylib', '.bin', '.lib', '.a', '.o', '.obj', '.com', '.msi',
  '.zip', '.tar', '.gz', '.tgz', '.7z', '.rar', '.bz2', '.xz',
  '.mp4', '.mp3', '.wav', '.flac', '.avi', '.mov', '.mkv', '.webm', '.ogg',
  '.ttf', '.otf', '.woff', '.woff2', '.eot',
])

/** 声称是文本的文件扩展名：抽样检测 NUL 字节防二进制伪装 */
const TEXT_EXTENSIONS_NUL_CHECK = new Set<string>([
  '.md', '.txt', '.json', '.yaml', '.yml', '.toml', '.xml',
  '.py', '.sh', '.js', '.ts', '.csv', '.html', '.css',
  '.lua', '.sql', '.bat', '.cmd', '.ps1',
])

const MAX_FILE_SIZE_DEFAULT = 1 * 1024 * 1024
const MAX_FILE_SIZE_SCRIPTS = 5 * 1024 * 1024
const MAX_FILE_SIZE_DATA = 50 * 1024 * 1024

export interface SkillManifest {
  name: string
  description: string
  whenToUse?: string
  disableModelInvocation?: boolean
  version?: string
  author?: string
  tags?: string[]
  os?: string[]
  requires?: {
    env?: string[]
    bins?: string[]
  }
  raw: Record<string, unknown>
}

export interface ParsedSkillDocument {
  manifest: SkillManifest
  body: string
}

export interface SkillValidationResult {
  valid: boolean
  manifest: SkillManifest | null
  body: string
  issues: string[]
  warnings: string[]
  missingEnv: string[]
  missingBins: string[]
  osSupported: boolean
  files: string[]
}

export function shouldIgnoreEntryName(entryName: string): boolean {
  return IGNORED_NAMES.has(entryName)
}

function parseScalar(raw: string): unknown {
  const v = raw.trim()
  if (v === '') return ''
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    return v.slice(1, -1)
  }
  if (v.startsWith('[') && v.endsWith(']')) {
    const inner = v.slice(1, -1).trim()
    if (!inner) return []
    return inner.split(',').map((item) => parseScalar(item)).filter((x) => x !== '')
  }
  if (v === 'true') return true
  if (v === 'false') return false
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v)
  return v
}

function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.map((item) => String(item ?? '').trim()).filter(Boolean)
}

/**
 * 解析 SKILL.md 的 YAML frontmatter 与 Markdown 正文（兼容 CRLF/LF、块标量 > / |、嵌套对象与数组）。
 */
export function parseSkillMarkdown(content: string): ParsedSkillDocument {
  const normalized = content.replace(/^\uFEFF/, '')
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(normalized)
  if (!match) {
    throw new Error('SKILL.md 缺少合法的 YAML frontmatter（需以 --- 开头并结束）')
  }

  const block = match[1]
  const body = normalized.slice(match[0].length).trim()
  const lines = block.split(/\r?\n/)
  let index = 0

  const nextMeaningfulLine = (start: number): { indent: number; line: string } | null => {
    for (let i = start; i < lines.length; i++) {
      const trimmed = lines[i].trim()
      if (!trimmed || trimmed.startsWith('#')) continue
      return { indent: lines[i].match(/^\s*/)?.[0].length || 0, line: trimmed }
    }
    return null
  }

  const parseBlock = (baseIndent: number, mode: 'object' | 'array'): any => {
    const result: any = mode === 'object' ? {} : []

    while (index < lines.length) {
      const rawLine = lines[index]
      const trimmed = rawLine.trim()
      if (!trimmed || trimmed.startsWith('#')) {
        index++
        continue
      }
      const indent = rawLine.match(/^\s*/)?.[0].length || 0
      if (indent < baseIndent) break

      if (mode === 'array') {
        if (!trimmed.startsWith('- ')) break
        result.push(parseScalar(trimmed.slice(2)))
        index++
        continue
      }

      const keyMatch = trimmed.match(/^([A-Za-z0-9_.-]+):\s*(.*)$/)
      if (!keyMatch) {
        throw new Error(`frontmatter 语法无法解析：${trimmed}`)
      }
      const [, key, rest] = keyMatch
      index++

      if (rest === '>' || rest === '|') {
        const peek = nextMeaningfulLine(index)
        if (!peek || peek.indent <= indent) {
          result[key] = ''
          continue
        }
        const blockLines: string[] = []
        while (index < lines.length) {
          const nextRaw = lines[index]
          const nextTrimmed = nextRaw.trim()
          const nextIndent = nextRaw.match(/^\s*/)?.[0].length || 0
          if (!nextTrimmed) {
            blockLines.push('')
            index++
            continue
          }
          if (nextIndent <= indent) break
          blockLines.push(nextRaw.slice(peek.indent))
          index++
        }
        result[key] = rest === '>'
          ? blockLines.join(' ').replace(/\s+/g, ' ').trim()
          : blockLines.join('\n').trim()
        continue
      }

      if (rest !== '') {
        result[key] = parseScalar(rest)
        continue
      }

      const peek = nextMeaningfulLine(index)
      if (!peek || peek.indent <= indent) {
        result[key] = {}
        continue
      }
      result[key] = parseBlock(peek.indent, peek.line.startsWith('- ') ? 'array' : 'object')
    }

    return result
  }

  const raw = parseBlock(0, 'object') as Record<string, unknown>
  const reqObj = typeof raw.requires === 'object' && raw.requires !== null
    ? (raw.requires as Record<string, unknown>)
    : undefined

  const disableModel =
    raw['disable-model-invocation'] === true
    || raw.disableModelInvocation === true
    || raw['model-invocable'] === false
    || raw.modelInvocable === false

  const whenToUse = typeof raw['when-to-use'] === 'string'
    ? raw['when-to-use'].trim()
    : typeof raw.whenToUse === 'string'
      ? raw.whenToUse.trim()
      : undefined

  const manifest: SkillManifest = {
    name: typeof raw.name === 'string' ? raw.name.trim() : '',
    description: typeof raw.description === 'string' ? raw.description.trim() : '',
    ...(whenToUse ? { whenToUse } : {}),
    disableModelInvocation: disableModel,
    ...(typeof raw.version === 'string' && raw.version.trim() ? { version: raw.version.trim() } : {}),
    ...(typeof raw.author === 'string' && raw.author.trim() ? { author: raw.author.trim() } : {}),
    ...(Array.isArray(raw.tags) ? { tags: toStringArray(raw.tags) } : {}),
    ...(Array.isArray(raw.os) ? { os: toStringArray(raw.os) } : {}),
    ...(reqObj
      ? {
        requires: {
          env: toStringArray(reqObj.env),
          bins: toStringArray(reqObj.bins),
        },
      }
      : {}),
    raw,
  }

  return { manifest, body }
}

function hasBinOnPath(binName: string): boolean {
  const cleaned = binName.trim()
  if (!cleaned) return true
  const envPath = process.env.PATH || ''
  const dirs = envPath.split(delimiter).filter(Boolean)
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : ['']
  return dirs.some((dir) => exts.some((ext) => existsSync(join(dir, cleaned + ext))))
}

/**
 * 对单个技能目录做完整格式、安全与运行时依赖校验。
 */
export function validateSkillDirectory(skillDir: string): SkillValidationResult {
  const issues: string[] = []
  const warnings: string[] = []
  const files: string[] = []
  const skillFile = join(skillDir, 'SKILL.md')

  if (!existsSync(skillFile)) {
    return {
      valid: false,
      manifest: null,
      body: '',
      issues: ['缺少 SKILL.md 文件'],
      warnings: [],
      missingEnv: [],
      missingBins: [],
      osSupported: true,
      files: [],
    }
  }

  let manifest: SkillManifest | null = null
  let body = ''
  try {
    const parsed = parseSkillMarkdown(readFileSync(skillFile, 'utf8'))
    manifest = parsed.manifest
    body = parsed.body
  } catch (err: any) {
    return {
      valid: false,
      manifest: null,
      body: '',
      issues: [err instanceof Error ? err.message : String(err)],
      warnings: [],
      missingEnv: [],
      missingBins: [],
      osSupported: true,
      files: ['SKILL.md'],
    }
  }

  if (!manifest.name) {
    issues.push('frontmatter 缺少必填字段 name')
  } else if (!SKILL_NAME_RE.test(manifest.name)) {
    issues.push(`技能标识 "${manifest.name}" 格式无效：仅允许小写字母、数字和连字符（如 game-balance-check）`)
  }
  if (!manifest.description) {
    issues.push('frontmatter 缺少必填字段 description')
  }
  if (!body) {
    warnings.push('SKILL.md 正文为空，建议补充具体的操作指令与步骤')
  }

  const walk = (dir: string) => {
    const entries = readdirSync(dir, { withFileTypes: true })
    for (const entry of entries) {
      if (shouldIgnoreEntryName(entry.name)) continue
      const abs = join(dir, entry.name)
      const rel = relative(skillDir, abs).replace(/\\/g, '/')
      const top = rel.split('/')[0] || ''

      if (entry.isSymbolicLink()) {
        issues.push(`不允许包含符号链接：${rel}`)
        continue
      }

      if (entry.isDirectory()) {
        if (BLOCKED_DIR_NAMES.has(entry.name)) {
          issues.push(`不允许的目录：${rel}（${entry.name} 在安全黑名单中）`)
          continue
        }
        walk(abs)
        continue
      }

      if (!entry.isFile()) continue
      files.push(rel)

      const ext = extname(entry.name).toLowerCase()
      if (BLOCKED_EXTENSIONS.has(ext)) {
        issues.push(`不允许的文件类型：${rel}（${ext} 在安全黑名单中）`)
        continue
      }

      const st = statSync(abs)
      const maxSize = top === 'data'
        ? MAX_FILE_SIZE_DATA
        : top === 'scripts'
          ? MAX_FILE_SIZE_SCRIPTS
          : MAX_FILE_SIZE_DEFAULT
      if (st.size > maxSize) {
        issues.push(
          `文件体积超限：${rel}（${(st.size / 1024 / 1024).toFixed(1)} MB，上限 ${(maxSize / 1024 / 1024).toFixed(0)} MB）`,
        )
        continue
      }

      if (TEXT_EXTENSIONS_NUL_CHECK.has(ext) && st.size > 0) {
        const sampleSize = Math.min(st.size, 64 * 1024)
        const fd = openSync(abs, 'r')
        try {
          const buf = Buffer.alloc(sampleSize)
          readSync(fd, buf, 0, sampleSize, 0)
          if (buf.includes(0)) {
            issues.push(`文件疑似二进制伪造：${rel}（扩展名 ${ext} 但包含 NUL 字节）`)
          }
        } finally {
          closeSync(fd)
        }
      }
    }
  }

  walk(skillDir)
  files.sort((a, b) => a.localeCompare(b))

  const missingEnv = (manifest.requires?.env || []).filter((k) => !process.env[k])
  const missingBins = (manifest.requires?.bins || []).filter((b) => !hasBinOnPath(b))
  const osSupported = !manifest.os || manifest.os.length === 0 || manifest.os.includes(process.platform)

  if (missingEnv.length > 0) {
    warnings.push(`缺少环境变量：${missingEnv.join(', ')}`)
  }
  if (missingBins.length > 0) {
    warnings.push(`缺少命令行依赖：${missingBins.join(', ')}`)
  }
  if (!osSupported) {
    warnings.push(`当前操作系统（${process.platform}）不在声明支持列表中（${manifest.os?.join(', ')}）`)
  }

  return {
    valid: issues.length === 0,
    manifest,
    body,
    issues,
    warnings,
    missingEnv,
    missingBins,
    osSupported,
    files,
  }
}
