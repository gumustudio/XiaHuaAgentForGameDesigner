/**
 * 虾滑 V2 知识库 Markdown 结构解析、章节切片、相对链接解析与第 0 层预算守卫。
 *
 * 设计原则：
 * 1. 严格跳过围栏代码块（``` / ~~~）内的 `#` 注释行，避免把代码注释误识别为标题；
 * 2. 解析 H1~H4 章节骨架（行号范围、字数、锚点），支撑第 1 层 `xiahua_kb_outline` 与右侧大纲栏；
 * 3. 按标题或行号精准切片正文，并解析文内相对路径 Markdown 链接供 AI 与前端继续下钻；
 * 4. 第 0 层上下文严格遵守硬预算（≤ 120 行 且 ≤ 3.5KB UTF-8），超限时按行边界安全截断。
 */
import { posix as posixPath } from 'node:path'

export interface OutlineHeading {
  level: number
  title: string
  anchor: string
  startLine: number // 1-based inclusive
  endLine: number // 1-based inclusive
  charCount: number
}

export interface MarkdownLinkRef {
  label: string
  rawHref: string
  targetPath: string // normalized virtual path
  fragment: string
  line: number
}

export const LAYER0_MAX_LINES = 120
export const LAYER0_MAX_BYTES = 3500

export function normalizeLineEndings(text: string): string {
  return String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
}

export function slugifyAnchor(title: string, seen: Map<string, number>): string {
  const base = String(title || '')
    .trim()
    .toLowerCase()
    .replace(/[`*_~[\]()]/g, '')
    .replace(/[^\p{L}\p{N}\u4e00-\u9fff\s-]/gu, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '') || 'section'
  const count = seen.get(base) || 0
  seen.set(base, count + 1)
  return count === 0 ? base : `${base}-${count}`
}

/** 估算中英混排 Token 数量（中文约 1 字 ≈ 1.5 token，ASCII 约 4 字符 ≈ 1 token） */
export function estimateTokens(text: string): number {
  const s = String(text || '')
  if (!s) return 0
  let cjk = 0
  let other = 0
  for (let i = 0; i < s.length; i += 1) {
    const code = s.charCodeAt(i)
    if (
      (code >= 0x4e00 && code <= 0x9fff)
      || (code >= 0x3000 && code <= 0x30ff)
      || (code >= 0xff00 && code <= 0xffef)
    ) {
      cjk += 1
    } else {
      other += 1
    }
  }
  return Math.max(1, Math.round(cjk * 1.35 + other / 3.8))
}

/** 解析 H1~H4 章节大纲（忽略围栏代码块内的 `#`） */
export function parseMarkdownOutline(rawContent: string, maxLevel = 4): OutlineHeading[] {
  const text = normalizeLineEndings(rawContent)
  const lines = text.split('\n')
  const rawHeadings: Array<{ level: number; title: string; startLine: number }> = []

  let fenceChar: '' | '`' | '~' = ''
  let fenceLen = 0

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const trimmed = line.trim()

    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})/)
    if (fenceMatch) {
      const ch = fenceMatch[1][0] as '`' | '~'
      const len = fenceMatch[1].length
      if (!fenceChar) {
        fenceChar = ch
        fenceLen = len
      } else if (fenceChar === ch && len >= fenceLen && trimmed.slice(len).trim() === '') {
        fenceChar = ''
        fenceLen = 0
      }
      continue
    }
    if (fenceChar) continue

    const m = line.match(/^\s{0,3}(#{1,4})\s+(.+?)\s*#*\s*$/)
    if (m) {
      const level = m[1].length
      if (level <= maxLevel) {
        rawHeadings.push({
          level,
          title: m[2].trim(),
          startLine: i + 1,
        })
      }
    }
  }

  const seenAnchors = new Map<string, number>()
  const totalLines = lines.length

  return rawHeadings.map((item, idx) => {
    let endLine = totalLines
    for (let j = idx + 1; j < rawHeadings.length; j += 1) {
      if (rawHeadings[j].level <= item.level) {
        endLine = rawHeadings[j].startLine - 1
        break
      }
    }
    const sectionText = lines.slice(item.startLine - 1, endLine).join('\n')
    return {
      level: item.level,
      title: item.title,
      anchor: slugifyAnchor(item.title, seenAnchors),
      startLine: item.startLine,
      endLine: Math.max(item.startLine, endLine),
      charCount: sectionText.length,
    }
  })
}

/** 提取文档主标题（首个 H1）与一句话摘要 */
export function extractDocMeta(rawContent: string, fallbackName: string): {
  title: string
  summary: string
  lineCount: number
  charCount: number
  byteCount: number
  estimatedTokens: number
} {
  const text = normalizeLineEndings(rawContent)
  const lines = text.split('\n')
  let title = ''
  let summary = ''
  let inFence = false
  let inFrontmatter = false

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim()
    if (i === 0 && trimmed === '---') {
      inFrontmatter = true
      continue
    }
    if (inFrontmatter) {
      if (trimmed === '---') inFrontmatter = false
      continue
    }
    if (/^(`{3,}|~{3,})/.test(trimmed)) {
      inFence = !inFence
      continue
    }
    if (inFence || !trimmed) continue
    if (trimmed.startsWith('<!--') && trimmed.endsWith('-->')) continue

    const h1 = trimmed.match(/^#\s+(.+?)\s*#*\s*$/)
    if (h1 && !title) {
      title = h1[1].trim()
      continue
    }
    if (trimmed.startsWith('#') || trimmed.startsWith('|') || /^[-*_]{3,}$/.test(trimmed)) {
      continue
    }
    if (!summary) {
      const cleaned = trimmed
        .replace(/^[-*+]\s+/, '')
        .replace(/^\d+\.\s+/, '')
        .replace(/^>\s+/, '')
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .replace(/[`*_~]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
      if (cleaned.length >= 4) {
        summary = cleaned.length > 92 ? `${cleaned.slice(0, 90)}…` : cleaned
      }
    }
    if (title && summary) break
  }

  const baseName = fallbackName.replace(/\.(md|markdown|txt)$/i, '')
  return {
    title: title || baseName,
    summary: summary || `${baseName} 文档`,
    lineCount: lines.length,
    charCount: text.length,
    byteCount: Buffer.byteLength(text, 'utf8'),
    estimatedTokens: estimateTokens(text),
  }
}

/** 解析章节切片（按 heading 精确/模糊匹配，或按行号区间切片） */
export function extractMarkdownSlice(
  rawContent: string,
  options: { heading?: string; startLine?: number; endLine?: number; maxChars?: number } = {},
): {
  content: string
  startLine: number
  endLine: number
  totalLines: number
  matchedHeading: OutlineHeading | null
  truncated: boolean
} {
  const text = normalizeLineEndings(rawContent)
  const lines = text.split('\n')
  const totalLines = lines.length
  const maxChars = Math.min(40_000, Math.max(500, Number(options.maxChars) || 12_000))

  let sliceStart = 1
  let sliceEnd = totalLines
  let matchedHeading: OutlineHeading | null = null

  const queryHeading = typeof options.heading === 'string' ? options.heading.trim() : ''
  if (queryHeading) {
    const headings = parseMarkdownOutline(text, 4)
    const norm = (s: string) => s.replace(/^#+\s*/, '').trim().toLowerCase()
    const needle = norm(queryHeading)
    matchedHeading =
      headings.find((h) => norm(h.title) === needle || h.anchor === needle)
      || headings.find((h) => norm(h.title).includes(needle))
      || headings.find((h) => needle.includes(norm(h.title)))
      || null

    if (!matchedHeading) {
      const available = headings.map((h) => `${'#'.repeat(h.level)} ${h.title} (L${h.startLine}-${h.endLine})`).join('\n')
      throw new Error(
        `未在文档中找到章节「${queryHeading}」。`
        + (available ? `\n可用章节大纲：\n${available}` : '该文档暂无 Markdown 标题，可直接按行号或全文读取。'),
      )
    }
    sliceStart = matchedHeading.startLine
    sliceEnd = matchedHeading.endLine
  } else {
    if (Number.isFinite(options.startLine) && Number(options.startLine) >= 1) {
      sliceStart = Math.min(totalLines, Math.max(1, Math.floor(Number(options.startLine))))
    }
    if (Number.isFinite(options.endLine) && Number(options.endLine) >= sliceStart) {
      sliceEnd = Math.min(totalLines, Math.floor(Number(options.endLine)))
    }
  }

  let body = lines.slice(sliceStart - 1, sliceEnd).join('\n')
  let truncated = false
  if (body.length > maxChars) {
    body = `${body.slice(0, maxChars)}\n\n...（内容已达单次 ${maxChars} 字符读取上限，可传入 heading 或 startLine/endLine 分段读取）`
    truncated = true
  }

  return {
    content: body,
    startLine: sliceStart,
    endLine: sliceEnd,
    totalLines,
    matchedHeading,
    truncated,
  }
}

/** 解析文内相对路径 Markdown 链接（忽略代码块与外链），解析为统一虚拟路径 */
export function extractMarkdownLinks(rawContent: string, currentVirtualPath: string): MarkdownLinkRef[] {
  const text = normalizeLineEndings(rawContent)
  const lines = text.split('\n')
  const currentDir = currentVirtualPath === 'INDEX.md'
    ? 'personal'
    : posixPath.dirname(currentVirtualPath.replace(/\\/g, '/'))

  const links: MarkdownLinkRef[] = []
  const seen = new Set<string>()
  let inFence = false

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    if (/^\s*(`{3,}|~{3,})/.test(line)) {
      inFence = !inFence
      continue
    }
    if (inFence) continue

    const re = /(?<!!)\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g
    let match: RegExpExecArray | null
    while ((match = re.exec(line)) !== null) {
      const label = match[1].trim()
      const rawHref = match[2].trim().replace(/^<|>$/g, '')
      if (!rawHref || rawHref.startsWith('#') || /^[a-z][a-z0-9+.-]*:/i.test(rawHref)) continue

      const hashIdx = rawHref.indexOf('#')
      const pathPartRaw = hashIdx >= 0 ? rawHref.slice(0, hashIdx) : rawHref
      const fragment = hashIdx >= 0 ? decodeSafe(rawHref.slice(hashIdx + 1)) : ''
      const pathPart = decodeSafe(pathPartRaw).replace(/\\/g, '/')
      if (!pathPart || !/\.(md|markdown|txt)$/i.test(pathPart)) continue

      let targetPath = ''
      if (/^(personal|project|builtin)\//i.test(pathPart)) {
        targetPath = posixPath.normalize(pathPart)
      } else if (pathPart === 'INDEX.md' || pathPart === '/INDEX.md') {
        targetPath = 'INDEX.md'
      } else {
        targetPath = posixPath.normalize(posixPath.join(currentDir, pathPart))
      }

      if (targetPath.startsWith('..') || targetPath.startsWith('/')) continue
      const key = `${targetPath}#${fragment}`
      if (seen.has(key)) continue
      seen.add(key)

      links.push({
        label,
        rawHref,
        targetPath,
        fragment,
        line: i + 1,
      })
    }
  }
  return links
}

function decodeSafe(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/** 对第 0 层常驻文本强制执行预算守卫（≤ 120 行且 ≤ 3.5KB UTF-8） */
export function enforceLayer0Budget(
  rawText: string,
  maxLines = LAYER0_MAX_LINES,
  maxBytes = LAYER0_MAX_BYTES,
): {
  text: string
  truncated: boolean
  lines: number
  bytes: number
} {
  const normalized = normalizeLineEndings(rawText).trim()
  if (!normalized) {
    return { text: '', truncated: false, lines: 0, bytes: 0 }
  }

  const suffix = '\n...（总入口已达第 0 层预算上限，请调用 xiahua_kb_tree / xiahua_kb_outline / xiahua_kb_read 下钻读取完整内容）'
  const suffixBytes = Buffer.byteLength(suffix, 'utf8')
  const allLines = normalized.split('\n')
  const rawBytes = Buffer.byteLength(normalized, 'utf8')

  if (allLines.length <= maxLines && rawBytes <= maxBytes) {
    return {
      text: normalized,
      truncated: false,
      lines: allLines.length,
      bytes: rawBytes,
    }
  }

  const kept: string[] = []
  let usedBytes = 0
  const lineLimit = Math.max(1, maxLines - 2)
  const byteLimit = Math.max(256, maxBytes - suffixBytes)

  for (let i = 0; i < allLines.length && kept.length < lineLimit; i += 1) {
    const line = allLines[i]
    const addBytes = Buffer.byteLength(kept.length > 0 ? `\n${line}` : line, 'utf8')
    if (usedBytes + addBytes > byteLimit) break
    kept.push(line)
    usedBytes += addBytes
  }

  const result = `${kept.join('\n')}${suffix}`
  return {
    text: result,
    truncated: true,
    lines: result.split('\n').length,
    bytes: Buffer.byteLength(result, 'utf8'),
  }
}
