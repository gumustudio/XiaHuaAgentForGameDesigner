/**
 * 虾滑 V2 双端表格跨进程并发互斥锁 & 人机手动改表事件日志（ESM TypeScript 包装，供 DSH 插件侧调用）。
 */
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const core = require('./table-concurrency.cjs') as {
  fileRevision: (filePath: string) => string
  assertFileRevision: (filePath: string, expected: string) => void
  readTableText: (filePath: string) => string
  normalizeTablePathKey: (filePath: string) => string
  withTableWriteMutex: <T>(
    tablesCacheDir: string,
    targetFilePath: string,
    owner: string,
    fn: () => Promise<T> | T,
    options?: { staleMs?: number; timeoutMs?: number; retryDelayMs?: number },
  ) => Promise<T>
  recordHumanTableEdit: (
    tablesCacheDir: string,
    entry: {
      filePath: string
      fileName?: string
      savedAt?: number
      mtimeMs?: number
      changedCells?: number
      changedSheets?: string[]
      sampleRefs?: string[]
      mergedWithExternal?: boolean
    },
  ) => HumanTableEditRecord | null
  readRecentHumanTableEdits: (
    tablesCacheDir: string,
    options?: { maxAgeMs?: number; excelFolder?: string },
  ) => HumanTableEditRecord[]
  HUMAN_EDITS_FILENAME: string
}

export interface HumanTableEditRecord {
  readonly id: string
  readonly filePath: string
  readonly normPath: string
  readonly fileName: string
  readonly savedAt: number
  readonly mtimeMs: number
  readonly changedCells: number
  readonly changedSheets: readonly string[]
  readonly sampleRefs: readonly string[]
  readonly mergedWithExternal: boolean
}

export const { fileRevision, assertFileRevision, readTableText } = core
export const normalizeTablePathKey = core.normalizeTablePathKey
export const withTableWriteMutex = core.withTableWriteMutex
export const recordHumanTableEdit = core.recordHumanTableEdit
export const readRecentHumanTableEdits = core.readRecentHumanTableEdits
export const HUMAN_EDITS_FILENAME = core.HUMAN_EDITS_FILENAME
