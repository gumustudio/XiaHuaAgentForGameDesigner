/**
 * 虾滑免费聚合搜索插件内部数据结构定义。
 */

export type SearchEngineId =
  | 'bing-cn-rss'
  | 'bing-cn-html'
  | 'so360-web'
  | 'so360-news'
  | 'ddg-html'
  | 'ddg-lite'

export interface RawEngineHit {
  readonly engine: SearchEngineId
  readonly rank: number
  readonly url: string
  readonly title: string
  readonly snippet: string
  readonly publishedAt?: string
}

export interface EngineFetchOutcome {
  readonly engine: SearchEngineId
  readonly weight: number
  readonly hits: readonly RawEngineHit[]
  readonly error?: string
  readonly decoyRejected?: boolean
}

export interface AggregatedSource {
  readonly url: string
  readonly title?: string
  readonly snippet?: string
  readonly publishedAt?: string
}

export interface AggregatedSearchResult {
  readonly sources: readonly AggregatedSource[]
  readonly truncated: boolean
}
