/**
 * 虾滑 V2 知识库本地标题分块（Markdown Heading Chunking）与增量缓存检索引擎。
 *
 * 特性：
 * 1. 按 H1~H4 章节边界切分，长章节按段落切分时严格保持代码块（```/~~~）与 Markdown 表格（|...|）原子完整不被腰斩；
 * 2. 索引缓存仅保存在 `<XIAHUA_DATA_DIR>/knowledge/cache/chunks-cache.json`（按 vpath + mtimeMs + size 增量更新，绝不污染项目目录）；
 * 3. 采用中英文分词 + 关键词覆盖率 + 标题命中加权 + 短语精确加权打分，支持毫秒级兜底检索。
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { normalizeLineEndings } from './markdown-utils.ts'

export interface KnowledgeChunk {
  id: string
  vpath: string
  scope: 'personal' | 'project' | 'builtin' | 'index'
  docTitle: string
  heading: string
  headingPath: string
  startLine: number
  endLine: number
  text: string
  charCount: number
}

interface CachedDocChunks {
  source: string
  mtimeMs: number
  size: number
  docTitle: string
  scope: 'personal' | 'project' | 'builtin' | 'index'
  chunks: KnowledgeChunk[]
}

interface ChunkCacheFile {
  version: 1
  docs: Record<string, CachedDocChunks>
}

export interface SearchHit {
  vpath: string
  scope: 'personal' | 'project' | 'builtin' | 'index'
  docTitle: string
  heading: string
  headingPath: string
  startLine: number
  endLine: number
  score: number
  coverage: number
  matchedKeywords: string[]
  snippet: string
}

const MAX_CHUNK_CHARS = 1800

interface AtomicBlock {
  startLine: number
  endLine: number
  text: string
}

/** 将一个章节内的文本拆为原子块：围栏代码块与 Markdown 表格绝不腰斩，普通段落按空行分段 */
function splitAtomicBlocks(lines: string[], baseLine: number): AtomicBlock[] {
  const blocks: AtomicBlock[] = []
  let i = 0

  while (i < lines.length) {
    if (!lines[i].trim()) {
      i += 1
      continue
    }

    const start = i
    const trimmed = lines[i].trim()

    // 1. 围栏代码块（完整原子块）
    const fence = trimmed.match(/^(`{3,}|~{3,})/)
    if (fence) {
      const ch = fence[1][0]
      const len = fence[1].length
      i += 1
      while (i < lines.length) {
        const cur = lines[i].trim()
        const endMatch = cur.match(/^(`{3,}|~{3,})/)
        i += 1
        if (endMatch && endMatch[1][0] === ch && endMatch[1].length >= len && cur.slice(endMatch[1].length).trim() === '') {
          break
        }
      }
      blocks.push({
        startLine: baseLine + start,
        endLine: baseLine + i - 1,
        text: lines.slice(start, i).join('\n'),
      })
      continue
    }

    // 2. Markdown 表格（连续以 `|` 开头或含表格分隔线的行视为原子块）
    if (trimmed.startsWith('|') || (i + 1 < lines.length && /^\s*\|?\s*:?-{3,}:?\s*\|/.test(lines[i + 1]))) {
      i += 1
      while (i < lines.length && lines[i].trim().includes('|')) {
        i += 1
      }
      blocks.push({
        startLine: baseLine + start,
        endLine: baseLine + i - 1,
        text: lines.slice(start, i).join('\n'),
      })
      continue
    }

    // 3. 普通段落 / 列表段落
    i += 1
    while (i < lines.length) {
      const nextTrim = lines[i].trim()
      if (!nextTrim) break
      if (/^(`{3,}|~{3,})/.test(nextTrim)) break
      if (nextTrim.startsWith('|')) break
      i += 1
    }
    blocks.push({
      startLine: baseLine + start,
      endLine: baseLine + i - 1,
      text: lines.slice(start, i).join('\n'),
    })
  }

  return blocks
}

/** 对单篇文档按 Markdown H1~H4 标题分块（保证代码块与表格完整） */
export function chunkMarkdownDocument(
  vpath: string,
  scope: 'personal' | 'project' | 'builtin' | 'index',
  docTitle: string,
  rawContent: string,
): KnowledgeChunk[] {
  const text = normalizeLineEndings(rawContent)
  const lines = text.split('\n')

  interface RawSection {
    heading: string
    headingPath: string
    startLine: number
    lines: string[]
  }

  const sections: RawSection[] = []
  const stack: Array<{ level: number; title: string }> = []
  let current: RawSection = {
    heading: docTitle,
    headingPath: docTitle,
    startLine: 1,
    lines: [],
  }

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
      current.lines.push(line)
      continue
    }

    if (!fenceChar) {
      const headingMatch = line.match(/^\s{0,3}(#{1,4})\s+(.+?)\s*#*\s*$/)
      if (headingMatch) {
        if (current.lines.some((l) => l.trim().length > 0)) {
          sections.push(current)
        }
        const level = headingMatch[1].length
        const title = headingMatch[2].trim()
        while (stack.length > 0 && stack[stack.length - 1].level >= level) {
          stack.pop()
        }
        stack.push({ level, title })
        current = {
          heading: title,
          headingPath: stack.map((s) => s.title).join(' > '),
          startLine: i + 1,
          lines: [line],
        }
        continue
      }
    }

    current.lines.push(line)
  }

  if (current.lines.some((l) => l.trim().length > 0)) {
    sections.push(current)
  }

  const chunks: KnowledgeChunk[] = []
  let seq = 0

  for (const sec of sections) {
    const joined = sec.lines.join('\n').trim()
    if (!joined) continue

    if (joined.length <= MAX_CHUNK_CHARS) {
      chunks.push({
        id: `${vpath}#${seq++}`,
        vpath,
        scope,
        docTitle,
        heading: sec.heading,
        headingPath: sec.headingPath,
        startLine: sec.startLine,
        endLine: sec.startLine + sec.lines.length - 1,
        text: joined,
        charCount: joined.length,
      })
      continue
    }

    // 超长章节按原子块（不腰斩代码块/表格）安全聚合
    const blocks = splitAtomicBlocks(sec.lines, sec.startLine)
    let accText = ''
    let accStart = sec.startLine
    let accEnd = sec.startLine

    const flush = () => {
      const clean = accText.trim()
      if (!clean) return
      chunks.push({
        id: `${vpath}#${seq++}`,
        vpath,
        scope,
        docTitle,
        heading: sec.heading,
        headingPath: sec.headingPath,
        startLine: accStart,
        endLine: accEnd,
        text: clean,
        charCount: clean.length,
      })
      accText = ''
    }

    for (const blk of blocks) {
      if (!accText) {
        accStart = blk.startLine
        accEnd = blk.endLine
        accText = blk.text
      } else if (accText.length + blk.text.length + 2 <= MAX_CHUNK_CHARS) {
        accText += `\n\n${blk.text}`
        accEnd = blk.endLine
      } else {
        flush()
        accStart = blk.startLine
        accEnd = blk.endLine
        accText = blk.text
      }
    }
    flush()
  }

  return chunks
}

/** 轻量中英文查询分词（英文/数字单词 + 中文原片段与 2-gram） */
function extractQueryTerms(rawQuery: string): {
  phrase: string
  primaryTerms: string[]
  bigrams: string[]
} {
  const phrase = String(rawQuery || '').trim().toLowerCase()
  const primarySet = new Set<string>()
  const bigramSet = new Set<string>()

  const rawParts = phrase
    .split(/[\s,，。、;；:：!?！？/|()（）[\]【】<>《》"'`]+/)
    .map((s) => s.trim())
    .filter(Boolean)

  for (const part of rawParts) {
    if (part.length >= 2) {
      primarySet.add(part)
    } else if (/[\u4e00-\u9fff]/.test(part)) {
      primarySet.add(part)
    }

    // 提取英文/数字 token
    const asciiMatches = part.match(/[a-z0-9_.-]{2,}/g) || []
    for (const m of asciiMatches) primarySet.add(m)

    // 提取连续中文段并构建 2-gram，解决中文无空格分词问题
    const cjkRuns = part.match(/[\u4e00-\u9fff]{2,}/g) || []
    for (const run of cjkRuns) {
      primarySet.add(run)
      if (run.length <= 16) {
        for (let i = 0; i < run.length - 1; i += 1) {
          bigramSet.add(run.slice(i, i + 2))
        }
      }
    }
  }

  return {
    phrase,
    primaryTerms: [...primarySet],
    bigrams: [...bigramSet],
  }
}

function buildSnippet(text: string, terms: string[], maxLen = 360): string {
  const clean = text.replace(/\n{3,}/g, '\n\n').trim()
  if (clean.length <= maxLen) return clean
  const lower = clean.toLowerCase()
  let firstHit = -1
  for (const t of terms) {
    const idx = lower.indexOf(t)
    if (idx >= 0 && (firstHit < 0 || idx < firstHit)) firstHit = idx
  }
  if (firstHit < 0 || firstHit < 100) {
    return `${clean.slice(0, maxLen)}…`
  }
  const start = Math.max(0, firstHit - 90)
  const slice = clean.slice(start, start + maxLen)
  return `${start > 0 ? '…' : ''}${slice}${start + maxLen < clean.length ? '…' : ''}`
}

export class KnowledgeChunkIndex {
  private readonly cachePath: string
  private cache: ChunkCacheFile

  constructor(cacheFilePath: string) {
    this.cachePath = cacheFilePath
    this.cache = this.loadCache()
  }

  private loadCache(): ChunkCacheFile {
    try {
      if (existsSync(this.cachePath)) {
        const parsed = JSON.parse(readFileSync(this.cachePath, 'utf8'))
        if (parsed && parsed.version === 1 && parsed.docs && typeof parsed.docs === 'object') {
          return parsed as ChunkCacheFile
        }
      }
    } catch {
      // ignore broken cache
    }
    return { version: 1, docs: {} }
  }

  private saveCache(): void {
    try {
      const dir = dirname(this.cachePath)
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
      const tmp = `${this.cachePath}.${process.pid}.tmp`
      writeFileSync(tmp, JSON.stringify(this.cache), 'utf8')
      renameSync(tmp, this.cachePath)
    } catch {
      // non-fatal cache write error
    }
  }

  /** 增量同步当前已启用文档的分块缓存，并返回最新全部分块 */
  syncAndGetChunks(
    docs: Array<{
      vpath: string
      scope: 'personal' | 'project' | 'builtin' | 'index'
      docTitle: string
      mtimeMs: number
      size: number
      source: string
      readContent: () => string
    }>,
  ): KnowledgeChunk[] {
    let dirty = false
    const activeSet = new Set<string>()
    const allChunks: KnowledgeChunk[] = []

    for (const doc of docs) {
      activeSet.add(doc.vpath)
      const cached = this.cache.docs[doc.vpath]
      if (
        cached
        && cached.source === doc.source
        && cached.mtimeMs === doc.mtimeMs
        && cached.size === doc.size
        && cached.docTitle === doc.docTitle
        && cached.scope === doc.scope
      ) {
        allChunks.push(...cached.chunks)
        continue
      }
      const chunks = chunkMarkdownDocument(doc.vpath, doc.scope, doc.docTitle, doc.readContent())
      this.cache.docs[doc.vpath] = {
        source: doc.source,
        mtimeMs: doc.mtimeMs,
        size: doc.size,
        docTitle: doc.docTitle,
        scope: doc.scope,
        chunks,
      }
      allChunks.push(...chunks)
      dirty = true
    }

    for (const key of Object.keys(this.cache.docs)) {
      if (!activeSet.has(key)) {
        delete this.cache.docs[key]
        dirty = true
      }
    }

    if (dirty) {
      this.saveCache()
    }
    return allChunks
  }

  /** 关键词覆盖率 + 标题命中 + 短语精确打分检索 */
  search(chunks: KnowledgeChunk[], rawQuery: string, limit = 8): SearchHit[] {
    const { phrase, primaryTerms, bigrams } = extractQueryTerms(rawQuery)
    if (!phrase || (primaryTerms.length === 0 && bigrams.length === 0)) return []

    const maxResults = Math.min(20, Math.max(1, Number(limit) || 8))
    const scored: SearchHit[] = []

    for (const chunk of chunks) {
      const headingLower = `${chunk.docTitle} ${chunk.headingPath}`.toLowerCase()
      const pathLower = chunk.vpath.toLowerCase()
      const bodyLower = chunk.text.toLowerCase()

      let score = 0
      const matched = new Set<string>()

      // 1. 完整短语命中（最高加权）
      if (phrase.length >= 2) {
        if (headingLower.includes(phrase)) {
          score += 22
          matched.add(phrase)
        }
        if (bodyLower.includes(phrase)) {
          score += 14
          matched.add(phrase)
        }
      }

      // 2. 主关键词覆盖率与标题加权
      let primaryHitCount = 0
      for (const term of primaryTerms) {
        let hit = false
        if (headingLower.includes(term)) {
          score += 9
          hit = true
        }
        if (pathLower.includes(term)) {
          score += 5
          hit = true
        }
        if (bodyLower.includes(term)) {
          // 轻量词频加分（上限 3 次避免长文作弊）
          let freq = 0
          let pos = bodyLower.indexOf(term)
          while (pos >= 0 && freq < 3) {
            freq += 1
            pos = bodyLower.indexOf(term, pos + term.length)
          }
          score += 4 + freq * 1.2
          hit = true
        }
        if (hit) {
          primaryHitCount += 1
          matched.add(term)
        }
      }

      // 3. 中文 2-gram 细粒度覆盖率加权
      let bigramHitCount = 0
      for (const bg of bigrams) {
        if (headingLower.includes(bg)) {
          score += 3.5
          bigramHitCount += 1
          matched.add(bg)
        } else if (bodyLower.includes(bg)) {
          score += 1.8
          bigramHitCount += 1
          matched.add(bg)
        }
      }

      if (score <= 0) continue

      const denom = primaryTerms.length > 0 ? primaryTerms.length : Math.max(1, bigrams.length)
      const numer = primaryTerms.length > 0 ? primaryHitCount : bigramHitCount
      const coverage = Math.min(1, numer / denom)

      // 覆盖率乘数：同时命中多个关键词的块明显优于只命中单个高频词的块
      const finalScore = Number((score * (0.55 + 0.75 * coverage)).toFixed(2))
      scored.push({
        vpath: chunk.vpath,
        scope: chunk.scope,
        docTitle: chunk.docTitle,
        heading: chunk.heading,
        headingPath: chunk.headingPath,
        startLine: chunk.startLine,
        endLine: chunk.endLine,
        score: finalScore,
        coverage: Number(coverage.toFixed(2)),
        matchedKeywords: [...matched].slice(0, 8),
        snippet: buildSnippet(chunk.text, [...matched, phrase]),
      })
    }

    scored.sort((a, b) => b.score - a.score || b.coverage - a.coverage || a.vpath.localeCompare(b.vpath))
    return scored.slice(0, maxResults)
  }
}
