/**
 * 多公开搜索引擎并发适配器（零 API Key、零外部依赖、兼顾国内免代理直连与海外环境）。
 *
 * 内置引擎：
 * 1. so360-web   : 360 网页搜索（国内直连稳定、带 data-mdurl 真实直链与摘要日期）
 * 2. so360-news  : 360 资讯搜索（国内直连实时中文新闻与行业动态补强）
 * 3. bing-cn-rss : 必应中国 RSS（国内直连低延迟结构化 XML，配合相关性门禁防诱饵页）
 * 4. bing-cn-html: 必应中国 HTML（RSS 无有效命中时的国内直连补充，同样受相关性门禁保护）
 * 5. ddg-html / ddg-lite: DuckDuckGo HTML / Lite（中英文及海外高精度有机结果协同兜底）
 */

import type { EngineFetchOutcome, RawEngineHit } from './types.ts'
import {
  cleanDisplayUrl,
  computeRelevanceScore,
  decodeHtml,
  extractQueryTokens,
  isAdOrPollutedUrl,
  isBlockedOrCaptchaPage,
  parsePublishedAt,
  unwrapResultUrl,
} from './utils.ts'

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const COMMON_HEADERS: Readonly<Record<string, string>> = {
  'User-Agent': BROWSER_UA,
  'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
}

async function fetchText(
  url: string,
  timeoutMs: number,
  parentSignal?: AbortSignal,
  extraHeaders?: Readonly<Record<string, string>>,
): Promise<string> {
  const timeoutSignal = AbortSignal.timeout(timeoutMs)
  const signal = parentSignal ? AbortSignal.any([parentSignal, timeoutSignal]) : timeoutSignal
  const response = await fetch(url, {
    redirect: 'follow',
    signal,
    headers: extraHeaders ? { ...COMMON_HEADERS, ...extraHeaders } : COMMON_HEADERS,
  })
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`)
  }
  return await response.text()
}

function finalizeHit(
  engine: RawEngineHit['engine'],
  rank: number,
  rawUrl: string,
  rawTitle: string,
  rawSnippet: string,
  rawDate?: string,
): RawEngineHit | null {
  const unwrapped = unwrapResultUrl(rawUrl)
  if (!unwrapped || isAdOrPollutedUrl(unwrapped)) return null
  const url = cleanDisplayUrl(unwrapped)
  const title = decodeHtml(rawTitle).slice(0, 180)
  const snippet = decodeHtml(rawSnippet).slice(0, 420)
  if (!title && !snippet) return null
  const publishedAt = parsePublishedAt(rawDate ?? snippet)
  return {
    engine,
    rank,
    url,
    title: title || url,
    snippet,
    ...(publishedAt ? { publishedAt } : {}),
  }
}

/**
 * 诱饵页相关性门禁：针对无 Cookie 匿名请求偶发返回随机无关页的引擎（如 cn.bing.com），
 * 仅保留与查询词存在实际关键词交集的条目；整批零命中则判为诱饵页丢弃。
 */
function filterDecoyBatch(query: string, hits: readonly RawEngineHit[]): { hits: RawEngineHit[]; decoyRejected: boolean } {
  if (hits.length === 0) return { hits: [], decoyRejected: false }
  const tokens = extractQueryTokens(query)
  if (tokens.length === 0) return { hits: [...hits], decoyRejected: false }

  const kept: RawEngineHit[] = []
  let strongMatches = 0
  for (const hit of hits) {
    const score = computeRelevanceScore(tokens, hit.title, hit.snippet, hit.url)
    if (score >= 0.28) {
      kept.push(hit)
      if (score >= 0.45) strongMatches++
    }
  }

  // 若多词查询没有任何强命中（例如 Bing 退化只匹配了「游戏」或返回完全随机热点），整批拒绝
  if (tokens.length >= 2 && strongMatches === 0) {
    return { hits: [], decoyRejected: true }
  }
  return { hits: kept, decoyRejected: kept.length === 0 }
}

/** 1. 必应中国 RSS（国内免代理直连，250ms 级） */
export async function searchBingCnRss(
  query: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<EngineFetchOutcome> {
  const engine = 'bing-cn-rss' as const
  try {
    const url = `https://cn.bing.com/search?format=rss&q=${encodeURIComponent(query)}`
    const xml = await fetchText(url, timeoutMs, signal, {
      Accept: 'application/rss+xml,application/xml,text/xml;q=0.9,*/*;q=0.8',
    })
    if (isBlockedOrCaptchaPage(xml)) {
      return { engine, weight: 0.9, hits: [], error: 'blocked' }
    }

    const rawHits: RawEngineHit[] = []
    const itemRe = /<item>([\s\S]*?)<\/item>/giu
    let match: RegExpExecArray | null
    while ((match = itemRe.exec(xml)) !== null && rawHits.length < 12) {
      const block = match[1] ?? ''
      const title = block.match(/<title>([\s\S]*?)<\/title>/iu)?.[1] ?? ''
      const link = block.match(/<link>([\s\S]*?)<\/link>/iu)?.[1] ?? ''
      const desc = block.match(/<description>([\s\S]*?)<\/description>/iu)?.[1] ?? ''
      const pubDate = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/iu)?.[1]
      const hit = finalizeHit(engine, rawHits.length, link, title, desc, pubDate)
      if (hit) rawHits.push(hit)
    }

    const gated = filterDecoyBatch(query, rawHits)
    return { engine, weight: 0.95, hits: gated.hits, decoyRejected: gated.decoyRejected }
  } catch (err) {
    return { engine, weight: 0.95, hits: [], error: err instanceof Error ? err.message : String(err) }
  }
}

/** 2. 必应中国 HTML（国内免代理直连） */
export async function searchBingCnHtml(
  query: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<EngineFetchOutcome> {
  const engine = 'bing-cn-html' as const
  try {
    const url = `https://cn.bing.com/search?q=${encodeURIComponent(query)}&mkt=zh-CN&setlang=zh-Hans`
    const html = await fetchText(url, timeoutMs, signal)
    if (isBlockedOrCaptchaPage(html)) {
      return { engine, weight: 0.9, hits: [], error: 'blocked' }
    }

    const rawHits: RawEngineHit[] = []
    const liRe = /<li[^>]*class="[^"]*\bb_algo\b[^"]*"[^>]*>([\s\S]*?)<\/li>/giu
    let match: RegExpExecArray | null
    while ((match = liRe.exec(html)) !== null && rawHits.length < 12) {
      const block = match[1] ?? ''
      const h2 = block.match(/<h2[^>]*>[\s\S]*?<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/iu)
      if (!h2) continue
      const snippet =
        block.match(/<p[^>]*class="[^"]*b_lineclamp[^"]*"[^>]*>([\s\S]*?)<\/p>/iu)?.[1]
        ?? block.match(/<div[^>]*class="[^"]*b_caption[^"]*"[^>]*>[\s\S]*?<p[^>]*>([\s\S]*?)<\/p>/iu)?.[1]
        ?? ''
      const hit = finalizeHit(engine, rawHits.length, h2[1] ?? '', h2[2] ?? '', snippet)
      if (hit) rawHits.push(hit)
    }

    const gated = filterDecoyBatch(query, rawHits)
    return { engine, weight: 0.9, hits: gated.hits, decoyRejected: gated.decoyRejected }
  } catch (err) {
    return { engine, weight: 0.9, hits: [], error: err instanceof Error ? err.message : String(err) }
  }
}

/** 3. 360 网页搜索（国内免代理直连核心源，直接提取 data-mdurl 真实目标 URL） */
export async function searchSo360Web(
  query: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<EngineFetchOutcome> {
  const engine = 'so360-web' as const
  try {
    const url = `https://www.so.com/s?q=${encodeURIComponent(query)}`
    const html = await fetchText(url, timeoutMs, signal)
    if (isBlockedOrCaptchaPage(html)) {
      return { engine, weight: 1.0, hits: [], error: 'blocked' }
    }

    const hits: RawEngineHit[] = []
    const liRe = /<li[^>]*class="res-list"[^>]*>([\s\S]*?)<\/li>/giu
    let match: RegExpExecArray | null
    while ((match = liRe.exec(html)) !== null && hits.length < 12) {
      const block = match[1] ?? ''
      // 跳过广告与推广卡片
      if (/mohe-ai_qa_ads|e\.360\.cn|class="[^"]*\be-?ad\b/iu.test(block)) continue

      const titleMatch = block.match(/<h3[^>]*>[\s\S]*?<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/iu)
      if (!titleMatch) continue

      const mdUrl =
        block.match(/data-mdurl="([^"]+)"/iu)?.[1]
        ?? block.match(/data-url="([^"]+)"/iu)?.[1]
        ?? titleMatch[1]
        ?? ''

      const snippetRaw =
        block.match(/<p[^>]*class="[^"]*(?:res-desc|g-ellipsis|summary)[^"]*"[^>]*>([\s\S]*?)<\/p>/iu)?.[1]
        ?? block.match(/<span[^>]*class="[^"]*res-list-summary[^"]*"[^>]*>([\s\S]*?)<\/span>/iu)?.[1]
        ?? block.match(/<div[^>]*class="[^"]*(?:res-comm-con|res-rich)[^"]*"[^>]*>([\s\S]*?)<\/div>/iu)?.[1]
        ?? ''

      const hit = finalizeHit(engine, hits.length, mdUrl, titleMatch[2] ?? '', snippetRaw)
      if (hit) hits.push(hit)
    }

    return { engine, weight: 1.05, hits }
  } catch (err) {
    return { engine, weight: 1.05, hits: [], error: err instanceof Error ? err.message : String(err) }
  }
}

/** 4. 360 资讯搜索（国内免代理直连实时新闻补充） */
export async function searchSo360News(
  query: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<EngineFetchOutcome> {
  const engine = 'so360-news' as const
  try {
    const url = `https://news.so.com/ns?q=${encodeURIComponent(query)}`
    const html = await fetchText(url, timeoutMs, signal)
    if (isBlockedOrCaptchaPage(html)) {
      return { engine, weight: 0.72, hits: [], error: 'blocked' }
    }

    const hits: RawEngineHit[] = []
    const anchorRe = /<a[^>]*href="(https?:\/\/www\.360kuai\.com\/pc\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/giu
    let match: RegExpExecArray | null
    while ((match = anchorRe.exec(html)) !== null && hits.length < 8) {
      const href = match[1] ?? ''
      const inner = match[2] ?? ''
      if (/payread/iu.test(href)) continue

      // 从锚文本中拆分标题、正文摘要与时间戳
      const lines = inner
        .replace(/<[^>]+>/gu, '\n')
        .split(/\r?\n/u)
        .map((line) => decodeHtml(line))
        .filter((line) => line.length > 0)

      if (lines.length === 0) continue
      const title = lines[0] ?? ''
      if (title.length < 6) continue

      const dateLine = lines.find((line) => /^20\d{2}-\d{2}-\d{2}/u.test(line))
      const snippetParts = lines.slice(1).filter((line) => line !== dateLine)
      const snippet = snippetParts.join(' ')

      const hit = finalizeHit(engine, hits.length, href, title, snippet, dateLine)
      if (hit) hits.push(hit)
    }

    // 仅保留与查询词具备足够相关性的资讯，避免通用名词拉入无关娱乐新闻
    const tokens = extractQueryTokens(query)
    const filtered = hits.filter((h) => computeRelevanceScore(tokens, h.title, h.snippet, h.url) >= 0.35)
    return { engine, weight: 0.72, hits: filtered }
  } catch (err) {
    return { engine, weight: 0.72, hits: [], error: err instanceof Error ? err.message : String(err) }
  }
}

/** 5. DuckDuckGo HTML（主） + Lite（兜底） */
export async function searchDuckDuckGo(
  query: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<EngineFetchOutcome> {
  // 优先 DDG HTML（结构清晰、完整摘要与真实 URL）
  try {
    const htmlUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`
    const html = await fetchText(htmlUrl, timeoutMs, signal)
    if (!isBlockedOrCaptchaPage(html)) {
      const hits: RawEngineHit[] = []
      const blockRe = /<div[^>]*class="[^"]*\bresult\b[^"]*\bresults_links\b[^"]*"[^>]*>([\s\S]*?)<div class="clear"><\/div>/giu
      let match: RegExpExecArray | null
      while ((match = blockRe.exec(html)) !== null && hits.length < 12) {
        const block = match[1] ?? ''
        // 严格过滤 DDG 广告结果
        if (/result--ad|badge--ad|duckduckgo\.com\/y\.js/iu.test(block)) continue

        const linkMatch = block.match(/<a[^>]*class="[^"]*\bresult__a\b[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/iu)
        if (!linkMatch) continue

        const snippetRaw =
          block.match(/<a[^>]*class="[^"]*\bresult__snippet\b[^"]*"[^>]*>([\s\S]*?)<\/a>/iu)?.[1]
          ?? block.match(/<div[^>]*class="[^"]*\bresult__snippet\b[^"]*"[^>]*>([\s\S]*?)<\/div>/iu)?.[1]
          ?? ''

        const hit = finalizeHit('ddg-html', hits.length, linkMatch[1] ?? '', linkMatch[2] ?? '', snippetRaw)
        if (hit) hits.push(hit)
      }

      if (hits.length > 0) {
        return { engine: 'ddg-html', weight: 1.2, hits }
      }
    }
  } catch {
    // DDG HTML 失败或超时时自动降级到 DDG Lite
  }

  // 兜底：DDG Lite（更轻量，适合弱网）
  try {
    const liteUrl = `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}`
    const html = await fetchText(liteUrl, Math.min(timeoutMs, 4500), signal)
    if (isBlockedOrCaptchaPage(html)) {
      return { engine: 'ddg-lite', weight: 1.1, hits: [], error: 'blocked' }
    }

    const hits: RawEngineHit[] = []
    const linkRe = /<a[^>]*href="([^"]+)"[^>]*class=['"]result-link['"][^>]*>([\s\S]*?)<\/a>([\s\S]{0,1800}?)(?=<a[^>]*class=['"]result-link['"]|<\/table>)/giu
    let match: RegExpExecArray | null
    while ((match = linkRe.exec(html)) !== null && hits.length < 12) {
      const tail = match[3] ?? ''
      const snippetRaw = tail.match(/<td[^>]*class=['"]result-snippet['"][^>]*>([\s\S]*?)<\/td>/iu)?.[1] ?? ''
      const hit = finalizeHit('ddg-lite', hits.length, match[1] ?? '', match[2] ?? '', snippetRaw)
      if (hit) hits.push(hit)
    }

    return { engine: 'ddg-lite', weight: 1.1, hits }
  } catch (err) {
    return { engine: 'ddg-lite', weight: 1.1, hits: [], error: err instanceof Error ? err.message : String(err) }
  }
}
