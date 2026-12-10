/**
 * HTML 清洗、跳转链接解码、URL 归一化、广告过滤与查询词相关性校验工具。
 */

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ensp: ' ',
  emsp: ' ',
  middot: '·',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  copy: '©',
  reg: '®',
  laquo: '«',
  raquo: '»',
  ldquo: '“',
  rdquo: '”',
  lsquo: '‘',
  rsquo: '’',
}

/** 解码 HTML / XML 实体并折叠多余空白。 */
export function decodeHtml(input: string): string {
  if (!input) return ''
  const unwrapped = input.replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/u, '$1')
  const withoutTags = unwrapped
    .replace(/<script[\s\S]*?<\/script>/giu, ' ')
    .replace(/<style[\s\S]*?<\/style>/giu, ' ')
    .replace(/<\/?(?:em|b|strong|mark|span|i|u)\b[^>]*>/giu, '')
    .replace(/\[br\]/giu, ' ')
    .replace(/<br\s*\/?>/giu, ' ')
    .replace(/<[^>]+>/gu, ' ')

  return withoutTags
    .replace(/&#x([0-9a-fA-F]+);/gu, (_, hex: string) => {
      const cp = Number.parseInt(hex, 16)
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ''
    })
    .replace(/&#(\d+);/gu, (_, dec: string) => {
      const cp = Number.parseInt(dec, 10)
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ''
    })
    .replace(/&([a-zA-Z]+);/gu, (raw, name: string) => NAMED_ENTITIES[name.toLowerCase()] ?? raw)
    .replace(/[\u200B-\u200D\uFEFF]/gu, '')
    .replace(/\s+/gu, ' ')
    .trim()
}

/** 检测常见人机验证 / 反爬拦截页（严格遵循不绕过原则，命中直接放弃该源）。 */
export function isBlockedOrCaptchaPage(html: string): boolean {
  const head = html.slice(0, 6000)
  return /wappass\.baidu|百度安全验证|sogou\.com\/captcha|人机验证|安全验证|访问异常|cf-challenge|turnstile|recaptcha|hcaptcha|g-recaptcha/iu.test(head)
}

/** 解包常见搜索引擎跳转链（DDG uddg / Bing ck/a）为真实目标 URL。 */
export function unwrapResultUrl(rawUrl: string): string {
  const cleaned = decodeHtml(rawUrl).trim()
  if (!cleaned) return ''

  let candidate = cleaned
  if (candidate.startsWith('//')) {
    candidate = `https:${candidate}`
  }
  if (!/^https?:\/\//iu.test(candidate)) {
    return ''
  }

  try {
    const parsed = new URL(candidate)
    const host = parsed.hostname.toLowerCase()

    // 1. DuckDuckGo 跳转链接：//duckduckgo.com/l/?uddg=<encoded>
    if (host.endsWith('duckduckgo.com')) {
      const uddg = parsed.searchParams.get('uddg')
      if (uddg && /^https?:\/\//iu.test(uddg)) {
        return unwrapResultUrl(uddg)
      }
      return ''
    }

    // 2. Bing 点击跳转链接：bing.com/ck/a?...&u=a1<base64url>
    if (host.endsWith('bing.com') && parsed.pathname.startsWith('/ck/')) {
      const encoded = parsed.searchParams.get('u')
      if (encoded && encoded.startsWith('a1') && encoded.length > 2) {
        const b64 = encoded.slice(2).replace(/-/gu, '+').replace(/_/gu, '/')
        const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4))
        const decoded = Buffer.from(b64 + pad, 'base64').toString('utf8')
        if (/^https?:\/\//iu.test(decoded)) {
          return decoded
        }
      }
      return ''
    }

    // 3. 360 搜索 / 跳链若未能拿到 data-mdurl，检查常见 url 参数
    if (host === 'www.so.com' && parsed.pathname.startsWith('/link')) {
      const direct = parsed.searchParams.get('url')
      if (direct && /^https?:\/\//iu.test(direct)) {
        return direct
      }
      return ''
    }

    return parsed.toString()
  } catch {
    return ''
  }
}

const AD_OR_POLLUTION_HOST_PATTERNS: readonly RegExp[] = [
  /(^|\.)e\.360\.cn$/iu,
  /(^|\.)daohang\.360\.cn$/iu,
  /(^|\.)baoku\.360\.cn$/iu,
  /(^|\.)360tpcdn\.com$/iu,
  /(^|\.)360kan\.com$/iu,
  /(^|\.)so\.com$/iu,
  /(^|\.)doubleclick\.net$/iu,
  /(^|\.)googlesyndication\.com$/iu,
  /(^|\.)googleadservices\.com$/iu,
  /(^|\.)adservice\.google\./iu,
  /(^|\.)pos\.baidu\.com$/iu,
  /(^|\.)cpro\.baidu\.com$/iu,
  /(^|\.)e\.baidu\.com$/iu,
  /(^|\.)union\.sogou\.com$/iu,
  /(^|\.)bing\.com$/iu,
  /(^|\.)duckduckgo\.com$/iu,
]

const POLLUTION_URL_PATTERNS: readonly RegExp[] = [
  /360kuai\.com\/pc\/payread/iu,
  /\.exe(?:$|\?)/iu,
  /\.apk(?:$|\?)/iu,
  /\/aclick\?/iu,
  /\/y\.js\?/iu,
]

/** 判断 URL 是否属于广告、软件下载或搜索聚合污染链接。 */
export function isAdOrPollutedUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return true
    const host = parsed.hostname.toLowerCase()
    if (!host || host === 'localhost' || /^127\.|^10\.|^192\.168\./u.test(host)) return true
    if (AD_OR_POLLUTION_HOST_PATTERNS.some((re) => re.test(host))) return true
    if (POLLUTION_URL_PATTERNS.some((re) => re.test(url))) return true
    return false
  } catch {
    return true
  }
}

const TRACKING_QUERY_PARAMS = new Set([
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id',
  'spm', 'spm_id_from', 'from', 'from_source', 'vd_source', 'share_source',
  'src', 'cota', 'kuai_so', 'refer_scene', 'sign', 'fbclid', 'gclid', 'msclkid',
  'ref', 'ref_src', 'ref_url', 'nsukey', 'isappinstalled',
])

/** 清理单条 URL 中的跟踪参数（保留实际内容参数，作为最终展示和引用链接）。 */
export function cleanDisplayUrl(url: string): string {
  try {
    const parsed = new URL(url)
    for (const key of [...parsed.searchParams.keys()]) {
      const lower = key.toLowerCase()
      if (TRACKING_QUERY_PARAMS.has(lower) || lower.startsWith('utm_')) {
        parsed.searchParams.delete(key)
      }
    }
    parsed.hash = ''
    return parsed.toString()
  } catch {
    return url
  }
}

/** 生成用于多引擎去重的规范化 URL 键。 */
export function normalizeUrlKey(url: string): string {
  try {
    const parsed = new URL(cleanDisplayUrl(url))
    const host = parsed.hostname.toLowerCase().replace(/^www\./u, '')
    const pathname = parsed.pathname.replace(/\/+$/u, '') || '/'
    const sortedParams = [...parsed.searchParams.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`)
      .join('&')
    return `${host}${pathname}${sortedParams ? `?${sortedParams}` : ''}`
  } catch {
    return url.trim().toLowerCase()
  }
}

/** 解析常见中文日期、RSS 日期或 ISO 日期为标准 ISO-8601 字符串。 */
export function parsePublishedAt(raw: string): string | undefined {
  const text = decodeHtml(raw)
  if (!text) return undefined

  // 1. 中文日期：2026年5月24日 / 2024年09月19日
  const cnDate = text.match(/(20\d{2})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/u)
  if (cnDate) {
    const y = Number(cnDate[1])
    const m = String(Number(cnDate[2])).padStart(2, '0')
    const d = String(Number(cnDate[3])).padStart(2, '0')
    if (y >= 2000 && y <= 2100) return `${y}-${m}-${d}`
  }

  // 2. 标准时间：2025-09-02 23:59 或 2025-09-02
  const isoLike = text.match(/(20\d{2})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?/u)
  if (isoLike) {
    const y = Number(isoLike[1])
    const m = String(Number(isoLike[2])).padStart(2, '0')
    const d = String(Number(isoLike[3])).padStart(2, '0')
    if (y >= 2000 && y <= 2100) {
      return isoLike[4]
        ? `${y}-${m}-${d}T${String(Number(isoLike[4])).padStart(2, '0')}:${isoLike[5]}:00+08:00`
        : `${y}-${m}-${d}`
    }
  }

  // 3. RFC-2822 / 英文 RSS 日期
  const parsedMs = Date.parse(text)
  if (Number.isFinite(parsedMs)) {
    return new Date(parsedMs).toISOString().slice(0, 10)
  }

  return undefined
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'how', 'what', 'why', 'who', 'when', 'where',
  'are', 'was', 'were', 'can', 'will', 'about', 'best', 'guide', 'news', 'latest',
  '的', '了', '在', '是', '和', '与', '及', '或', '怎么', '如何', '什么', '为什么', '最新', '消息', '资料', '攻略',
])

/**
 * 提取查询关键词（支持英文单词/数字 + 中文二元词组/短语），用于相关性打分与防诱饵页门禁。
 */
export function extractQueryTokens(query: string): string[] {
  const lower = query.toLowerCase().trim()
  const tokens = new Set<string>()

  // 英文 / 数字词
  for (const m of lower.matchAll(/[a-z0-9][a-z0-9._+-]{1,}/gu)) {
    const word = m[0]
    if (!STOP_WORDS.has(word)) tokens.add(word)
  }

  // 中文连续片段 + 二元切词（确保长中文词组如「黑神话悟空」「伤害减免」都能稳定匹配）
  for (const m of lower.matchAll(/[\u4e00-\u9fff]{2,}/gu)) {
    const seg = m[0]
    if (seg.length <= 6 && !STOP_WORDS.has(seg)) {
      tokens.add(seg)
    }
    for (let i = 0; i < seg.length - 1; i++) {
      const bi = seg.slice(i, i + 2)
      if (!STOP_WORDS.has(bi)) tokens.add(bi)
    }
  }

  // 若全部被停用词过滤，退回原始非空词片
  if (tokens.size === 0) {
    for (const part of lower.split(/\s+/u)) {
      if (part.length >= 2) tokens.add(part)
    }
  }

  return [...tokens]
}

/** 计算单条候选与查询词的相关性得分（0 ~ 1）。 */
export function computeRelevanceScore(
  tokens: readonly string[],
  title: string,
  snippet: string,
  url: string,
): number {
  if (tokens.length === 0) return 0.5
  const titleLower = title.toLowerCase()
  const snippetLower = snippet.toLowerCase()
  const urlLower = url.toLowerCase()

  let weightedHits = 0
  for (const tok of tokens) {
    if (titleLower.includes(tok)) {
      weightedHits += 1.0
    } else if (snippetLower.includes(tok)) {
      weightedHits += 0.65
    } else if (urlLower.includes(tok)) {
      weightedHits += 0.35
    }
  }

  return Math.min(1, weightedHits / Math.max(1, Math.min(tokens.length, 6)))
}
