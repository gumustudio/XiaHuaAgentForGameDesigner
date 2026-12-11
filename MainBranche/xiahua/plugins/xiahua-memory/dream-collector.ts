/**
 * 虾滑 V2 AutoDream 宿主侧增量会话摘要采集器。
 *
 * 职责：
 * 1. 优先通过 DSH 原生 `ctx.sessionPersistence`（只读句柄）读取所有持久化会话，必要时兜底直读 `$DSH_HOME/sessions/*.jsonl.zstd`（多帧 Zstd）；
 * 2. 以 `dream-state.json` 的 `lastDreamAt` 为增量游标，仅采集自上次整理以来新增或有新轮次更新的会话；
 * 3. 在代码层严格过滤：
 *    - AutoDream 自身会话（按 dreamSessionId / currentSessionId / 标题与调用特征多重拦截）；
 *    - 子代理 / 委派会话（delegationDepth > 0 或 origin === 'subagent'）；
 *    - 空会话（无真实用户提问或无回复）；
 *    - 纯寒暄 / 单轮短问候会话（如“你好”“在吗”“测试”等且无工具调用）；
 *    - DSH 内部注入的 `<system-reminder>` 消息（仅保留 `source.kind === 'user'` 的真实用户对话与助手正文回复）；
 * 4. 严格控制单次采集会话数与字符预算，确保 AutoDream 快速稳定收敛；游标在整理完成后通过 `commit` 推进。
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'
import { resolveDshHome, type XiaHuaMemoryStore } from './memory-store.ts'

const ZSTD_MAGIC = 0xFD2FB528
const DEFAULT_MAX_SESSIONS = 12
const HARD_MAX_SESSIONS = 25
const DEFAULT_FIRST_RUN_LOOKBACK_DAYS = 30
const MAX_TURNS_PER_SESSION = 10
const MAX_USER_CHARS = 550
const MAX_ASSISTANT_CHARS = 450
const MAX_TOTAL_DIGEST_CHARS = 14000

const PURE_GREETING_RE = /^(你好|您好|哈喽|嗨|嗨喽|在吗|在不在|有人吗|早|早安|早上好|中午好|下午好|晚上好|晚安|hi|hello|hey|yo|ping|test|测试|测试一下|你好呀|你好啊|ok|okay|好的|好哒|收到|谢谢|感谢|多谢|拜拜|再见|嗯|嗯嗯|哦|哈哈|哈哈哈|1|111|666)$/i

const AUTODREAM_TITLE_RE = /每日记忆整理|AutoDream/i
const AUTODREAM_TEXT_RE = /xiahua_dream_collect|每日记忆整理（AutoDream）|\[AutoDream\]/i

interface CollectedTurn {
  role: 'user' | 'assistant'
  time: string
  text: string
}

export interface CollectedSessionDigest {
  sessionId: string
  title: string
  agentPreset?: string
  cwd?: string
  updatedAt: string
  toolsUsed: string[]
  turnCount: number
  turns: CollectedTurn[]
}

export interface DreamCollectResult {
  action: 'collect'
  cursorFrom: string | null
  collectedUntil: string
  totalScanned: number
  includedCount: number
  truncated: boolean
  skipped: {
    beforeCursor: number
    dreamSelf: number
    subagent: number
    empty: number
    greetingOnly: number
    readError: number
  }
  sessions: CollectedSessionDigest[]
}

export interface DreamCollectOptions {
  maxSessions?: number
  currentSessionId?: string
  ignoreCursor?: boolean
}

interface RawSessionData {
  id: string
  createdAt: number
  cwd?: string
  agentPreset?: string
  delegationDepth: number
  origin?: string
  events: any[]
}

function scanZstdFrames(buffer: Buffer): Array<{ start: number; end: number }> {
  const frames: Array<{ start: number; end: number }> = []
  let offset = 0
  while (offset < buffer.length) {
    const start = offset
    if (buffer.length - offset < 4 || buffer.readUInt32LE(offset) !== ZSTD_MAGIC) break
    offset += 4
    if (offset >= buffer.length) break
    const descriptor = buffer.readUInt8(offset++)
    const contentSizeFlag = descriptor >>> 6
    const singleSegment = (descriptor & 0x20) !== 0
    const checksum = (descriptor & 0x04) !== 0
    const dictionaryFlag = descriptor & 0x03
    const dictionaryBytes = dictionaryFlag === 3 ? 4 : dictionaryFlag
    const contentSizeBytes = contentSizeFlag === 0 ? (singleSegment ? 1 : 0) : (1 << contentSizeFlag)
    const headerTail = (singleSegment ? 0 : 1) + dictionaryBytes + contentSizeBytes
    if (buffer.length - offset < headerTail) break
    offset += headerTail
    let broken = false
    while (true) {
      if (buffer.length - offset < 3) {
        broken = true
        break
      }
      const bh = buffer.readUIntLE(offset, 3)
      offset += 3
      const lastBlock = (bh & 1) !== 0
      const blockType = (bh >>> 1) & 0x03
      const blockSize = bh >>> 3
      const payloadBytes = blockType === 0x01 ? 1 : blockSize
      if (buffer.length - offset < payloadBytes) {
        broken = true
        break
      }
      offset += payloadBytes
      if (lastBlock) break
    }
    if (broken) break
    if (checksum) {
      if (buffer.length - offset < 4) break
      offset += 4
    }
    frames.push({ start, end: offset })
  }
  return frames
}

function walkSessionFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      walkSessionFiles(full, out)
    } else if (entry.name.endsWith('.jsonl.zstd') || entry.name.endsWith('.jsonl')) {
      out.push(full)
    }
  }
  return out
}

function readSessionsFromDiskFallback(): RawSessionData[] {
  const root = join(resolveDshHome(), 'sessions')
  const files = walkSessionFiles(root)
  const results: RawSessionData[] = []

  for (const filePath of files) {
    try {
      let text = ''
      if (filePath.endsWith('.jsonl.zstd')) {
        const buf = readFileSync(filePath)
        const frames = scanZstdFrames(buf)
        const parts: string[] = []
        for (const frame of frames) {
          parts.push(zstdDecompressSync(buf.subarray(frame.start, frame.end)).toString('utf8'))
        }
        text = parts.join('')
      } else {
        text = readFileSync(filePath, 'utf8')
      }

      const lines = text.split('\n').filter((line) => line.trim().length > 0)
      if (lines.length === 0) continue
      const header = JSON.parse(lines[0])
      if (header?.type !== 'session' || typeof header?.id !== 'string') continue

      const events: any[] = []
      for (let i = 1; i < lines.length; i++) {
        try {
          events.push(JSON.parse(lines[i]))
        } catch {
          // 跳过尾部残缺行
        }
      }

      results.push({
        id: header.id,
        createdAt: Number(header.createdAt) || 0,
        cwd: typeof header.cwd === 'string' ? header.cwd : undefined,
        agentPreset: typeof header.agentPreset === 'string' ? header.agentPreset : undefined,
        delegationDepth: Number(header.delegationDepth) || 0,
        origin: typeof header.origin === 'string' ? header.origin : undefined,
        events,
      })
    } catch {
      // 单文件损坏不影响其余会话采集
    }
  }
  return results
}

function extractTextFromBlocks(blocks: unknown): string {
  if (typeof blocks === 'string') return blocks.trim()
  if (!Array.isArray(blocks)) return ''
  const parts: string[] = []
  for (const block of blocks) {
    if (!block || typeof block !== 'object') continue
    if ((block as any).type === 'text' && typeof (block as any).text === 'string') {
      const txt = (block as any).text.trim()
      if (txt) parts.push(txt)
    }
  }
  return parts.join('\n').trim()
}

function cleanSnippet(raw: string, maxChars: number): string {
  const cleaned = raw
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/gi, '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  if (cleaned.length <= maxChars) return cleaned
  return `${cleaned.slice(0, maxChars - 12).trimEnd()}…（已截断）`
}

function normalizeForGreetingCheck(text: string): string {
  return text
    .trim()
    .replace(/[\s~～!！?？。.,，、·\-_…'"“”‘’()（）[\]【】]+/g, '')
}

function isPureGreetingOrShortChitchat(text: string): boolean {
  const normalized = normalizeForGreetingCheck(text)
  if (!normalized) return true
  if (PURE_GREETING_RE.test(normalized)) return true
  if (normalized.length <= 4 && !/[表配值图技能任务规则配置bug报错ID]/i.test(normalized)) {
    return true
  }
  return false
}

async function loadAllSessions(ctx: any): Promise<{ sessions: RawSessionData[]; readErrors: number }> {
  const persistence = typeof ctx?.get === 'function' ? ctx.get('sessionPersistence') : ctx?.sessionPersistence
  if (!persistence || typeof persistence.list !== 'function' || typeof persistence.open !== 'function') {
    return { sessions: readSessionsFromDiskFallback(), readErrors: 0 }
  }

  const snapshots = await persistence.list()
  const sessions: RawSessionData[] = []
  let readErrors = 0

  for (const snap of snapshots) {
    const header = snap?.header
    if (!header || typeof header.id !== 'string') continue
    let handle: any = null
    try {
      handle = await persistence.open(header.id, 'read')
      const res = await handle.read()
      sessions.push({
        id: header.id,
        createdAt: Number(header.createdAt) || 0,
        cwd: typeof header.cwd === 'string' ? header.cwd : undefined,
        agentPreset: typeof header.agentPreset === 'string' ? header.agentPreset : undefined,
        delegationDepth: Number(header.delegationDepth) || 0,
        origin: typeof header.origin === 'string' ? header.origin : undefined,
        events: Array.isArray(res?.events) ? res.events : [],
      })
    } catch {
      readErrors += 1
    } finally {
      if (handle && typeof handle.close === 'function') {
        try { await handle.close() } catch { /* ignore */ }
      }
    }
  }
  return { sessions, readErrors }
}

export async function collectDreamDigests(
  ctx: any,
  store: XiaHuaMemoryStore,
  options: DreamCollectOptions = {},
): Promise<DreamCollectResult> {
  const scanStartedAt = Date.now()
  const state = store.readDreamState()
  const maxSessions = Math.max(
    1,
    Math.min(HARD_MAX_SESSIONS, Number(options.maxSessions) || DEFAULT_MAX_SESSIONS),
  )

  const cursorFrom = options.ignoreCursor ? null : state.lastDreamAt
  const parsedCursor = cursorFrom ? Date.parse(cursorFrom) : Number.NaN
  const cursorMs = Number.isFinite(parsedCursor)
    ? parsedCursor
    : (options.ignoreCursor ? 0 : scanStartedAt - DEFAULT_FIRST_RUN_LOOKBACK_DAYS * 24 * 60 * 60 * 1000)

  const { sessions: rawSessions, readErrors } = await loadAllSessions(ctx)

  const skipped = {
    beforeCursor: 0,
    dreamSelf: 0,
    subagent: 0,
    empty: 0,
    greetingOnly: 0,
    readError: readErrors,
  }

  const candidates: Array<CollectedSessionDigest & { updatedAtMs: number }> = []

  for (const raw of rawSessions) {
    // 1. 过滤子代理 / 委派会话
    if (raw.delegationDepth > 0 || raw.origin === 'subagent') {
      skipped.subagent += 1
      continue
    }

    // 2. 按 ID 过滤做梦任务自身与当前会话
    if (
      (state.dreamSessionId && raw.id === state.dreamSessionId)
      || (options.currentSessionId && raw.id === options.currentSessionId)
    ) {
      skipped.dreamSelf += 1
      continue
    }

    let title = ''
    let latestActivityMs = raw.createdAt || 0
    let isDreamSelfByContent = false
    const toolsSet = new Set<string>()
    const incrementalTurns: CollectedTurn[] = []
    let allUserMsgCount = 0

    for (const ev of raw.events) {
      if (!ev || typeof ev !== 'object') continue
      const evTime = typeof ev.time === 'number' && Number.isFinite(ev.time) ? ev.time : 0

      if (ev.type === 'session/title' && typeof ev.data?.title === 'string') {
        title = ev.data.title.trim()
        if (AUTODREAM_TITLE_RE.test(title)) {
          isDreamSelfByContent = true
        }
        continue
      }

      if (ev.type === 'tool/call') {
        const toolName = String(ev.data?.name || '').trim()
        if (toolName === 'xiahua_dream_collect') {
          isDreamSelfByContent = true
        }
        if (evTime > cursorMs && toolName) {
          toolsSet.add(toolName)
        }
        continue
      }

      if (ev.type === 'user/message') {
        const sourceKind = ev.data?.source?.kind
        const rawText = extractTextFromBlocks(ev.data?.content)
        if (AUTODREAM_TEXT_RE.test(rawText)) {
          isDreamSelfByContent = true
        }
        if (sourceKind !== 'user') continue
        if (!rawText || rawText.startsWith('<system-reminder>') || rawText.startsWith('[SCHEDULE CHANGE]')) {
          continue
        }
        allUserMsgCount += 1
        if (evTime > latestActivityMs) latestActivityMs = evTime
        if (evTime > cursorMs) {
          const text = cleanSnippet(rawText, MAX_USER_CHARS)
          if (text) {
            incrementalTurns.push({
              role: 'user',
              time: new Date(evTime || raw.createdAt || scanStartedAt).toISOString(),
              text,
            })
          }
        }
        continue
      }

      if (ev.type === 'assistant/message') {
        const contentBlocks = ev.data?.message?.content
        if (Array.isArray(contentBlocks)) {
          for (const block of contentBlocks) {
            if (block?.type === 'tool-call' && typeof block?.name === 'string') {
              if (block.name === 'xiahua_dream_collect') {
                isDreamSelfByContent = true
              }
              if (evTime > cursorMs) {
                toolsSet.add(block.name)
              }
            }
          }
        }
        const assistantText = extractTextFromBlocks(contentBlocks)
        if (assistantText && evTime > latestActivityMs) latestActivityMs = evTime
        if (assistantText && evTime > cursorMs) {
          const text = cleanSnippet(assistantText, MAX_ASSISTANT_CHARS)
          if (text) {
            incrementalTurns.push({
              role: 'assistant',
              time: new Date(evTime || raw.createdAt || scanStartedAt).toISOString(),
              text,
            })
          }
        }
      }
    }

    if (isDreamSelfByContent) {
      skipped.dreamSelf += 1
      continue
    }

    // 3. 空会话拦截
    if (allUserMsgCount === 0) {
      skipped.empty += 1
      continue
    }

    // 4. 增量游标拦截
    if (latestActivityMs <= cursorMs) {
      skipped.beforeCursor += 1
      continue
    }

    const userTurns = incrementalTurns.filter((t) => t.role === 'user')
    if (userTurns.length === 0) {
      skipped.empty += 1
      continue
    }

    // 5. 纯寒暄 / 单轮短问候拦截（无工具调用且全部用户消息均为短问候）
    const toolsUsed = [...toolsSet].slice(0, 12)
    if (
      toolsUsed.length === 0
      && userTurns.every((t) => isPureGreetingOrShortChitchat(t.text))
    ) {
      skipped.greetingOnly += 1
      continue
    }

    // 控制单会话轮次上限（保留最新轮次，确保最近纠偏优先可见）
    const trimmedTurns = incrementalTurns.length > MAX_TURNS_PER_SESSION * 2
      ? incrementalTurns.slice(-(MAX_TURNS_PER_SESSION * 2))
      : incrementalTurns

    candidates.push({
      sessionId: raw.id,
      title: title || '未命名会话',
      agentPreset: raw.agentPreset,
      cwd: raw.cwd,
      updatedAt: new Date(latestActivityMs).toISOString(),
      updatedAtMs: latestActivityMs,
      toolsUsed,
      turnCount: userTurns.length,
      turns: trimmedTurns,
    })
  }

  // 按时间升序排列（旧 -> 新），确保较新的纠正自然覆盖较旧结论；超限时优先保留最新的 N 条再按时间升序
  candidates.sort((a, b) => a.updatedAtMs - b.updatedAtMs)
  let truncated = false
  let selected = candidates
  if (selected.length > maxSessions) {
    truncated = true
    selected = selected.slice(-maxSessions)
  }

  // 按总字符预算二次限流，防止超长对话撑爆做梦上下文
  const finalSessions: CollectedSessionDigest[] = []
  let totalChars = 0
  for (let i = selected.length - 1; i >= 0; i--) {
    const { updatedAtMs: _ignore, ...digest } = selected[i]
    const cost = JSON.stringify(digest).length
    if (finalSessions.length > 0 && totalChars + cost > MAX_TOTAL_DIGEST_CHARS) {
      truncated = true
      break
    }
    finalSessions.unshift(digest)
    totalChars += cost
  }

  return {
    action: 'collect',
    cursorFrom,
    collectedUntil: new Date(scanStartedAt).toISOString(),
    totalScanned: rawSessions.length,
    includedCount: finalSessions.length,
    truncated,
    skipped,
    sessions: finalSessions,
  }
}
