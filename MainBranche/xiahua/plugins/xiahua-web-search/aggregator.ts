/**
 * 多引擎并发聚合器：URL 归一化去重、RRF + 相关性融合排序与短期 LRU 内存缓存。
 */

import type { AggregatedSearchResult, AggregatedSource, EngineFetchOutcome, SearchEngineId } from './types.ts'
import { searchBingCnHtml, searchBingCnRss, searchDuckDuckGo, searchSo360News, searchSo360Web } from './engines.ts'
import { computeRelevanceScore, extractQueryTokens, normalizeUrlKey } from './utils.ts'

const RRF_K = 24
const DEFAULT_MAX_RESULTS = 10
const DEFAULT_ENGINE_TIMEOUT_MS = 5500
const DEFAULT_CACHE_TTL_MS = 5 * 60 * 1000
const DEFAULT_CACHE_MAX_ENTRIES = 120

interface CacheEntry {
  readonly expiresAt: number
  readonly value: AggregatedSearchResult
}

interface MergedBucket {
  url: string
  title: string
  snippet: string
  publishedAt?: string
  engines: Set<SearchEngineId>
  rrfScore: number
  relevanceScore: number
}

export interface AggregatorOptions {
  readonly engineTimeoutMs?: number
  readonly cacheTtlMs?: number
  readonly cacheMaxEntries?: number
}

export class FreeMetaSearchAggregator {
  private readonly engineTimeoutMs: number
  private readonly cacheTtlMs: number
  private readonly cacheMaxEntries: number
  private readonly cache = new Map<string, CacheEntry>()
  private readonly inFlight = new Map<string, Promise<AggregatedSearchResult>>()

  constructor(options: AggregatorOptions = {}) {
    this.engineTimeoutMs = options.engineTimeoutMs ?? DEFAULT_ENGINE_TIMEOUT_MS
    this.cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS
    this.cacheMaxEntries = options.cacheMaxEntries ?? DEFAULT_CACHE_MAX_ENTRIES
  }

  async search(rawQuery: string, maxResults = DEFAULT_MAX_RESULTS, signal?: AbortSignal): Promise<AggregatedSearchResult> {
    const query = rawQuery.trim()
    if (!query) {
      return { sources: [], truncated: false }
    }

    const limit = Math.max(1, Math.min(20, Math.floor(maxResults || DEFAULT_MAX_RESULTS)))
    const cacheKey = `${query.toLowerCase()}::${limit}`

    const cached = this.readCache(cacheKey)
    if (cached) return cached

    const existing = this.inFlight.get(cacheKey)
    if (existing) return await existing

    const runPromise = this.executeSearch(query, limit, signal)
      .then((result) => {
        if (result.sources.length > 0) {
          this.writeCache(cacheKey, result)
        }
        return result
      })
      .finally(() => {
        this.inFlight.delete(cacheKey)
      })

    this.inFlight.set(cacheKey, runPromise)
    return await runPromise
  }

  private readCache(key: string): AggregatedSearchResult | undefined {
    const entry = this.cache.get(key)
    if (!entry) return undefined
    if (Date.now() > entry.expiresAt) {
      this.cache.delete(key)
      return undefined
    }
    // 刷新 LRU 顺序
    this.cache.delete(key)
    this.cache.set(key, entry)
    return entry.value
  }

  private writeCache(key: string, value: AggregatedSearchResult): void {
    this.cache.delete(key)
    this.cache.set(key, { expiresAt: Date.now() + this.cacheTtlMs, value })
    while (this.cache.size > this.cacheMaxEntries) {
      const oldestKey = this.cache.keys().next().value
      if (oldestKey === undefined) break
      this.cache.delete(oldestKey)
    }
  }

  private async executeSearch(
    query: string,
    maxResults: number,
    signal?: AbortSignal,
  ): Promise<AggregatedSearchResult> {
    const timeout = this.engineTimeoutMs
    const settled = await Promise.allSettled([
      searchSo360Web(query, timeout, signal),
      searchDuckDuckGo(query, timeout, signal),
      searchBingCnRss(query, Math.min(timeout, 4000), signal),
      searchBingCnHtml(query, Math.min(timeout, 4500), signal),
      searchSo360News(query, Math.min(timeout, 4000), signal),
    ])

    const outcomes: EngineFetchOutcome[] = settled
      .filter((s): s is PromiseFulfilledResult<EngineFetchOutcome> => s.status === 'fulfilled')
      .map((s) => s.value)

    const tokens = extractQueryTokens(query)
    const buckets = new Map<string, MergedBucket>()

    for (const outcome of outcomes) {
      for (const hit of outcome.hits) {
        const key = normalizeUrlKey(hit.url)
        const rel = computeRelevanceScore(tokens, hit.title, hit.snippet, hit.url)
        const rrfIncrement = outcome.weight / (RRF_K + hit.rank + 1)

        const prev = buckets.get(key)
        if (!prev) {
          buckets.set(key, {
            url: hit.url,
            title: hit.title,
            snippet: hit.snippet,
            ...(hit.publishedAt ? { publishedAt: hit.publishedAt } : {}),
            engines: new Set([hit.engine]),
            rrfScore: rrfIncrement,
            relevanceScore: rel,
          })
        } else {
          prev.engines.add(hit.engine)
          prev.rrfScore += rrfIncrement
          prev.relevanceScore = Math.max(prev.relevanceScore, rel)
          // 优先保留更完整清晰的标题与摘要
          if (hit.title.length > prev.title.length && hit.title.length <= 120) {
            prev.title = hit.title
          }
          if (hit.snippet.length > prev.snippet.length) {
            prev.snippet = hit.snippet
          }
          if (!prev.publishedAt && hit.publishedAt) {
            prev.publishedAt = hit.publishedAt
          }
          // 若此前为 http，优先升级为 https
          if (prev.url.startsWith('http://') && hit.url.startsWith('https://')) {
            prev.url = hit.url
          }
        }
      }
    }

    if (buckets.size === 0) {
      // 如果所有引擎都因网络异常报错，抛出明确诊断；若正常响应但无匹配结果，返回空集
      const allErrored = outcomes.length > 0 && outcomes.every((o) => Boolean(o.error))
      if (allErrored) {
        const summary = outcomes.map((o) => `${o.engine}:${o.error}`).join('; ')
        throw new Error(`[xiahua-free-search] 所有公开搜索引擎均请求失败（请检查网络连接）: ${summary}`)
      }
      return { sources: [], truncated: false }
    }

    const ranked = [...buckets.values()].sort((a, b) => {
      const scoreA = a.rrfScore + a.relevanceScore * 0.035 + (a.engines.size > 1 ? 0.025 * (a.engines.size - 1) : 0)
      const scoreB = b.rrfScore + b.relevanceScore * 0.035 + (b.engines.size > 1 ? 0.025 * (b.engines.size - 1) : 0)
      return scoreB - scoreA
    })

    const truncated = ranked.length > maxResults
    const sources: AggregatedSource[] = ranked.slice(0, maxResults).map((item) => ({
      url: item.url,
      ...(item.title ? { title: item.title } : {}),
      ...(item.snippet ? { snippet: item.snippet } : {}),
      ...(item.publishedAt ? { publishedAt: item.publishedAt } : {}),
    }))

    return { sources, truncated }
  }
}
