/**
 * 虾滑 V2 内置免费多引擎聚合搜索插件（零配置、零 API Key、不绑定任何大模型厂商）。
 *
 * 通过 DeepSeek Harness 原生 `ctx.web.registerSearchProvider()` 注册 `xiahua-free-search`：
 * - 并发聚合国内免代理直连源（360 搜索/资讯、必应中国 RSS/HTML）与 DuckDuckGo HTML/Lite；
 * - 自动过滤广告、跳链与必应匿名随机诱饵页，按 URL 归一化去重并采用 RRF + 相关性融合排序；
 * - 内建 5 分钟短期内存缓存与同词并发请求合并；
 * - 挂载后在 DSH「插件 → 网页搜索与获取」页面原生可见，设为默认 `searchProvider` 即开箱可用。
 */

import { FreeMetaSearchAggregator } from './aggregator.ts'

export const name = 'xiahua-web-search'
export const inject = ['web']

export const XIAHUA_FREE_SEARCH_PROVIDER_ID = 'xiahua-free-search'

export interface Config {
  engineTimeoutMs?: number
  cacheTtlMs?: number
  cacheMaxEntries?: number
}

export function apply(ctx: any, config: Config = {}): void {
  const aggregator = new FreeMetaSearchAggregator({
    engineTimeoutMs: config.engineTimeoutMs,
    cacheTtlMs: config.cacheTtlMs,
    cacheMaxEntries: config.cacheMaxEntries,
  })

  ctx.web.registerSearchProvider({
    id: XIAHUA_FREE_SEARCH_PROVIDER_ID,
    title: '虾滑免费聚合搜索',
    description: {
      en: 'Zero-config built-in multi-engine free web search (360 Search & News, Bing CN, DuckDuckGo) with ad filtering, URL deduplication, RRF ranking, and in-memory caching. No API key required.',
      zh: '零配置内置免费多引擎聚合搜索（并发融合 360 搜索/资讯、必应中国与 DuckDuckGo），自动过滤广告与跳链、按 URL 去重并融合排序，内建短期缓存，无需任何 API Key 开箱即用。',
    },
    available: () => true,
    ready: async () => true,
    search: async (request: { query: string; maxResults?: number }, signal?: AbortSignal) => {
      return await aggregator.search(request.query, request.maxResults ?? 10, signal)
    },
  })
}
