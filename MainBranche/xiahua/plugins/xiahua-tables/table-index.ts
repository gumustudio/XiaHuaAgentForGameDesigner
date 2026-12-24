/**
 * 虾滑 V2 毫秒级增量跨表索引与结构化查询引擎。
 *
 * 特性：
 * 1. 按当前活跃项目环境的 excelFolder 隔离索引并持久化缓存至 `$DSH_HOME/xiahua-table-index-v1.json`；
 * 2. 每次查询前按文件 `mtimeMs + size` 增量同步（仅重新解析新增/变更的表格，未变更表格零解析开销）；
 * 3. 构建内存倒排索引：O(1) 主键 ID 精确命中 + 跨表外键引用秒查（支持 `;` / `|` / `,` 分隔列表）+ 全表关键词毫秒检索；
 * 4. 提供表结构查看与严格列名条件筛选（错列名直接报错并给 Top-5 相似列名提示，严禁静默退化）；
 * 5. 记录每次读表时的文件基准 `mtimeMs`，供改表工具执行乐观基线防冲突校验。
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { extname, join, relative, resolve } from 'node:path'
import type { SheetColumnDef, SheetSchema } from './spreadsheet-loader.ts'
import {
  formatColumnTag,
  readTableMatrices,
  resolveColumnOrSuggest,
  SUPPORTED_EDIT_EXTS,
} from './spreadsheet-loader.ts'

import { fileRevision, assertFileRevision } from '../../scripts/table-concurrency.ts'

const INDEX_VERSION = 2
const MAX_INDEX_FILES = 1500
const MAX_WALK_DEPTH = 10
const EXCLUDED_DIRS = new Set([
  '.git', '.hg', '.svn', '.dsh-home', 'node_modules', 'dist', 'build',
  'Library', 'Temp', 'Logs', 'Saved', 'Intermediate', 'Binaries',
])

export interface IndexedRowRecord {
  readonly row: number // 1-based Excel 行号
  readonly pk: string
  readonly summary: string
  readonly cells: readonly string[] // 按 schema.columns 下标对齐
}

export interface IndexedSheetRecord {
  readonly schema: SheetSchema
  readonly ignored: boolean
  readonly rows: readonly IndexedRowRecord[]
}

export interface IndexedFileRecord {
  readonly absPath: string
  readonly relPath: string
  readonly fileName: string
  readonly ext: string
  readonly mtimeMs: number
  readonly size: number
  readonly revision: string
  readonly ctimeMs: number
  readonly sheets: readonly IndexedSheetRecord[]
}

interface PersistedIndexFile {
  readonly version: number
  readonly folder: string
  readonly updatedAt: string
  readonly files: Record<string, IndexedFileRecord>
}

export interface InvestigateHit {
  readonly fileName: string
  readonly relPath: string
  readonly absPath: string
  readonly sheet: string
  readonly row: number
  readonly primaryKey: string
  readonly matchedColumn: string
  readonly matchedValue: string
  readonly summary: string
  readonly fileMtimeMs: number
}

export interface InvestigateResult {
  readonly query: string
  readonly excelFolder: string
  readonly indexedFileCount: number
  readonly reindexedCount: number
  readonly elapsedMs: number
  readonly primaryHits: readonly InvestigateHit[]
  readonly referenceHits: readonly InvestigateHit[]
  readonly keywordHits: readonly InvestigateHit[]
}

export interface QueryFilter {
  readonly column: string
  readonly op?: 'eq' | 'neq' | 'contains' | 'gt' | 'gte' | 'lt' | 'lte' | 'in' | 'empty' | 'not_empty'
  readonly value?: unknown
}

function normalizePathKey(p: string): string {
  const r = resolve(String(p || '').trim())
  return process.platform === 'win32' ? r.toLowerCase() : r
}

function folderHash(folder: string): string {
  return createHash('sha1').update(normalizePathKey(folder)).digest('hex').slice(0, 12)
}

function isIgnoredSheet(sheetName: string, ignoredKeywords: readonly string[]): boolean {
  const lower = sheetName.toLowerCase()
  return ignoredKeywords.some((kw) => kw && lower.includes(kw.toLowerCase()))
}

function buildRowSummary(schema: SheetSchema, cells: readonly string[]): string {
  const parts: string[] = []
  const maxCols = Math.min(schema.columns.length, 6)
  for (let i = 0; i < maxCols; i++) {
    const col = schema.columns[i]
    const val = (cells[i] ?? '').trim()
    if (!val) continue
    const label = col.cnShortName || col.enName || col.colLetter
    parts.push(`${label}=${val.length > 36 ? `${val.slice(0, 36)}…` : val}`)
  }
  return parts.join(' | ')
}

function extractRefTokens(cellVal: string): string[] {
  const trimmed = cellVal.trim()
  if (!trimmed || trimmed.length > 200) return []
  const tokens: string[] = []
  // 匹配独立 ID 或以 ; | , 空格分隔的 ID 片段（至少 4 位数字或带下划线的标识符编码）
  for (const part of trimmed.split(/[;|,\s]+/u)) {
    const p = part.trim()
    if (/^\d{4,12}$/u.test(p)) {
      tokens.push(p)
    }
  }
  return tokens
}

interface InMemoryInvertedIndex {
  readonly folderKey: string
  readonly files: Map<string, IndexedFileRecord> // key = normalized absPath
  readonly pkMap: Map<string, InvestigateHit[]> // exact lowercase PK -> hits
  readonly refMap: Map<string, InvestigateHit[]> // exact ref ID token -> non-PK hits
  dirtyPersist: boolean
}

export class CrossTableIndexEngine {
  private readonly tablesCacheDir: string
  private readonly byFolder = new Map<string, InMemoryInvertedIndex>()
  /** 按会话（SessionId）隔离记录 AI 最近一次通过查表/检视看到的磁盘 mtimeMs，杜绝跨会话基线污染与无基线盲改 */
  private readonly observedBaselinesBySession = new Map<string, Map<string, {
    mtimeMs: number; revision: string; sheet?: string
  }>>()

  clearBaselines(): void {
    this.observedBaselinesBySession.clear()
  }

  constructor(tablesCacheDir: string) {
    this.tablesCacheDir = tablesCacheDir
  }

  private normalizeSessionScope(sessionId?: string): string {
    const clean = typeof sessionId === 'string' ? sessionId.trim() : ''
    return clean || '__default__'
  }

  recordObservedBaseline(absPath: string, mtimeMs: number, sessionId?: string, sheet?: string, revision = fileRevision(absPath)): void {
    if (!absPath || !Number.isFinite(mtimeMs) || mtimeMs <= 0) return
    const scope = this.normalizeSessionScope(sessionId)
    let bucket = this.observedBaselinesBySession.get(scope)
    if (!bucket) {
      bucket = new Map<string, number>()
      this.observedBaselinesBySession.set(scope, bucket)
      // 限制缓存的会话桶数量上限，防止长驻内存膨胀
      if (this.observedBaselinesBySession.size > 64) {
        const oldestKey = this.observedBaselinesBySession.keys().next().value
        if (oldestKey && oldestKey !== scope) {
          this.observedBaselinesBySession.delete(oldestKey)
        }
      }
    }
    bucket.set(normalizePathKey(absPath), { mtimeMs, revision, sheet })
  }

  getObservedBaseline(absPath: string, sessionId?: string) {
    const scope = this.normalizeSessionScope(sessionId)
    return this.observedBaselinesBySession.get(scope)?.get(normalizePathKey(absPath))
  }

  private indexCachePath(folder: string): string {
    return join(this.tablesCacheDir, 'indexes', `index-${folderHash(folder)}-v${INDEX_VERSION}.json`)
  }

  private loadOrCreateStore(folder: string): InMemoryInvertedIndex {
    const key = normalizePathKey(folder)
    const existing = this.byFolder.get(key)
    if (existing) return existing

    const store: InMemoryInvertedIndex = {
      folderKey: key,
      files: new Map(),
      pkMap: new Map(),
      refMap: new Map(),
      dirtyPersist: false,
    }

    const cacheFile = this.indexCachePath(folder)
    if (existsSync(cacheFile)) {
      try {
        const parsed = JSON.parse(readFileSync(cacheFile, 'utf8')) as PersistedIndexFile
        if (parsed?.version === INDEX_VERSION && parsed.files && typeof parsed.files === 'object') {
          for (const [k, rec] of Object.entries(parsed.files)) {
            if (rec && rec.absPath && Array.isArray(rec.sheets)) {
              store.files.set(k, rec)
            }
          }
          this.rebuildInvertedMaps(store)
        }
      } catch {
        // 损坏缓存忽略重建
      }
    }

    this.byFolder.set(key, store)
    return store
  }

  private persistStore(folder: string, store: InMemoryInvertedIndex): void {
    if (!store.dirtyPersist) return
    store.dirtyPersist = false
    const cacheFile = this.indexCachePath(folder)
    try {
      mkdirSync(join(this.tablesCacheDir, 'indexes'), { recursive: true })
      const payload: PersistedIndexFile = {
        version: INDEX_VERSION,
        folder: resolve(folder),
        updatedAt: new Date().toISOString(),
        files: Object.fromEntries(store.files.entries()),
      }
      const tmp = `${cacheFile}.${process.pid}.tmp`
      writeFileSync(tmp, JSON.stringify(payload), 'utf8')
      renameSync(tmp, cacheFile)
    } catch {
      // 缓存写盘失败不影响内存查询
    }
  }

  private rebuildInvertedMaps(store: InMemoryInvertedIndex): void {
    store.pkMap.clear()
    store.refMap.clear()

    for (const file of store.files.values()) {
      for (const sheet of file.sheets) {
        if (sheet.ignored) continue
        const cols = sheet.schema.columns
        const pkColPos = cols.findIndex((c) => c.colIndex === sheet.schema.idColIndex)
        const pkColTag = pkColPos >= 0 ? formatColumnTag(cols[pkColPos]) : 'A(ID)'

        for (const rowRec of sheet.rows) {
          if (rowRec.pk) {
            const pkKey = rowRec.pk.toLowerCase()
            const hit: InvestigateHit = {
              fileName: file.fileName,
              relPath: file.relPath,
              absPath: file.absPath,
              sheet: sheet.schema.sheetName,
              row: rowRec.row,
              primaryKey: rowRec.pk,
              matchedColumn: pkColTag,
              matchedValue: rowRec.pk,
              summary: rowRec.summary,
              fileMtimeMs: file.mtimeMs,
            }
            const bucket = store.pkMap.get(pkKey)
            if (bucket) bucket.push(hit)
            else store.pkMap.set(pkKey, [hit])
          }

          // 建立跨表/同表外键引用倒排索引
          for (let ci = 0; ci < cols.length; ci++) {
            if (ci === pkColPos) continue
            const cellVal = rowRec.cells[ci] ?? ''
            if (!cellVal) continue
            const tokens = extractRefTokens(cellVal)
            if (tokens.length === 0) continue
            const colTag = formatColumnTag(cols[ci])
            for (const tok of tokens) {
              const tokKey = tok.toLowerCase()
              const hit: InvestigateHit = {
                fileName: file.fileName,
                relPath: file.relPath,
                absPath: file.absPath,
                sheet: sheet.schema.sheetName,
                row: rowRec.row,
                primaryKey: rowRec.pk,
                matchedColumn: colTag,
                matchedValue: cellVal.slice(0, 80),
                summary: rowRec.summary,
                fileMtimeMs: file.mtimeMs,
              }
              const bucket = store.refMap.get(tokKey)
              if (bucket) bucket.push(hit)
              else store.refMap.set(tokKey, [hit])
            }
          }
        }
      }
    }
  }

  private scanDiskTables(folder: string): Array<{ absPath: string; relPath: string; fileName: string; ext: string; mtimeMs: number; size: number }> {
    const resolvedRoot = resolve(folder)
    if (!existsSync(resolvedRoot)) return []
    const out: Array<{ absPath: string; relPath: string; fileName: string; ext: string; mtimeMs: number; size: number }> = []

    const walk = (dir: string, depth: number) => {
      if (depth > MAX_WALK_DEPTH || out.length >= MAX_INDEX_FILES) return
      let entries: any[]
      try {
        entries = readdirSync(dir, { withFileTypes: true })
      } catch {
        return
      }
      for (const entry of entries) {
        if (out.length >= MAX_INDEX_FILES) return
        const name = entry.name
        if (!name || name.startsWith('~$') || name.startsWith('.')) continue
        if (entry.isDirectory()) {
          if (name.startsWith('.') || EXCLUDED_DIRS.has(name)) continue
          walk(join(dir, name), depth + 1)
          continue
        }
        if (!entry.isFile()) continue
        const ext = extname(name).toLowerCase()
        if (!SUPPORTED_EDIT_EXTS.has(ext)) continue
        const absPath = join(dir, name)
        try {
          const st = statSync(absPath)
          out.push({
            absPath,
            relPath: relative(resolvedRoot, absPath).replace(/\\/g, '/'),
            fileName: name,
            ext: ext.replace(/^\./, '').toUpperCase(),
            mtimeMs: st.mtimeMs,
            size: st.size,
          })
        } catch {
          // skip unreadable file
        }
      }
    }
    walk(resolvedRoot, 0)
    return out
  }

  private async indexSingleFile(
    meta: { absPath: string; relPath: string; fileName: string; ext: string; mtimeMs: number; size: number },
    ignoredKeywords: readonly string[],
  ): Promise<IndexedFileRecord> {
    const revision = fileRevision(meta.absPath)
    const parsedSheets = await readTableMatrices(meta.absPath)
    assertFileRevision(meta.absPath, revision)
    const sheets: IndexedSheetRecord[] = []

    for (const ps of parsedSheets) {
      const ignored = isIgnoredSheet(ps.sheetName, ignoredKeywords)
      const cols = ps.schema.columns
      const pkColPos = cols.findIndex((c) => c.colIndex === ps.schema.idColIndex)
      const dataRows: IndexedRowRecord[] = []

      for (let r = ps.schema.dataStartRow - 1; r < ps.rows.length; r++) {
        const rawRow = ps.rows[r] ?? []
        const cells = cols.map((col) => (rawRow[col.colIndex] ?? '').trim())
        if (cells.every((v) => v === '')) continue
        const pk = pkColPos >= 0 ? (cells[pkColPos] ?? '') : (cells[0] ?? '')
        dataRows.push({
          row: r + 1, // 1-based Excel 行号
          pk,
          summary: buildRowSummary(ps.schema, cells),
          cells,
        })
      }

      sheets.push({
        schema: ps.schema,
        ignored,
        rows: dataRows,
      })
    }

    return {
      revision,
      ctimeMs: statSync(meta.absPath).ctimeMs,
      absPath: meta.absPath,
      relPath: meta.relPath,
      fileName: meta.fileName,
      ext: meta.ext,
      mtimeMs: meta.mtimeMs,
      size: meta.size,
      sheets,
    }
  }

  /** 增量同步当前项目 excelFolder 索引，仅解析变更文件。 */
  async ensureSynced(folder: string, ignoredKeywords: readonly string[] = []): Promise<{ store: InMemoryInvertedIndex; reindexedCount: number }> {
    const cleanFolder = String(folder || '').trim()
    if (!cleanFolder || !existsSync(cleanFolder)) {
      throw new Error('当前项目环境尚未配置有效的「表格文件夹（excelFolder）」，请先在「设置 → 游戏项目」绑定目录。')
    }

    const store = this.loadOrCreateStore(cleanFolder)
    const diskFiles = this.scanDiskTables(cleanFolder)
    const aliveKeys = new Set<string>()
    let changed = false
    let reindexedCount = 0

    const toParse: typeof diskFiles = []
    for (const meta of diskFiles) {
      const key = normalizePathKey(meta.absPath)
      aliveKeys.add(key)
      const prev = store.files.get(key)
      if (!prev || prev.mtimeMs !== meta.mtimeMs || prev.size !== meta.size || prev.ctimeMs !== statSync(meta.absPath).ctimeMs) {
        toParse.push(meta)
      } else if (prev.sheets.some(s => s.ignored !== isIgnoredSheet(s.schema.sheetName, ignoredKeywords))) {
        // 设置变化不一定伴随文件变化。同步更新检索和默认工作表选择。
        store.files.set(key, { ...prev, sheets: prev.sheets.map(s => ({
          ...s, ignored: isIgnoredSheet(s.schema.sheetName, ignoredKeywords),
        })) })
        changed = true
      }
    }

    // 清理已删除文件
    for (const key of [...store.files.keys()]) {
      if (!aliveKeys.has(key)) {
        store.files.delete(key)
        changed = true
      }
    }

    // 并发增量解析变更文件（每批 6 个避免 I/O 尖峰）
    for (let i = 0; i < toParse.length; i += 6) {
      const batch = toParse.slice(i, i + 6)
      const results = await Promise.allSettled(
        batch.map((meta) => this.indexSingleFile(meta, ignoredKeywords)),
      )
      for (const [offset, r] of results.entries()) {
        if (r.status === 'fulfilled') {
          const rec = r.value
          store.files.set(normalizePathKey(rec.absPath), rec)
          changed = true
          reindexedCount += 1
        } else {
          const failed = batch[offset]
          store.files.delete(normalizePathKey(failed.absPath))
          changed = true
          console.warn('[xiahua-tables] 解析失败，已剔除旧索引', failed.relPath, r.reason?.message)
        }
      }
    }

    if (changed) {
      this.rebuildInvertedMaps(store)
      store.dirtyPersist = true
      this.persistStore(cleanFolder, store)
    }

    return { store, reindexedCount }
  }

  /** 按文件名/相对路径/模糊名解析单张目标表。 */
  resolveTableFile(store: InMemoryInvertedIndex, tableRef: string): IndexedFileRecord {
    const ref = String(tableRef || '').trim()
    if (!ref) {
      throw new Error('请提供目标表格名称或相对路径（如 SkillConfig.xlsx）')
    }
    const normRef = ref.replace(/\\/g, '/').toLowerCase()
    const all = [...store.files.values()]

    // 裸文件名不能优先命中根目录同名表。可用 ./Name.xlsx 消歧。
    const byPath = ref.includes('/') || ref.includes('\\') || resolve(ref) === ref
    const exact = all.filter(f => byPath
      ? normalizePathKey(f.absPath) === normalizePathKey(ref) || f.relPath.toLowerCase() === normRef.replace(/^\.\//, '')
      : f.fileName.toLowerCase() === normRef || f.fileName.replace(/\.[^.]+$/u, '').toLowerCase() === normRef)
    if (exact.length === 1) return exact[0]
    if (exact.length > 1) throw new Error('匹配到多张同名表，请指定相对路径：' + exact.map(f => f.relPath).join('、'))

    // 2. 子串匹配（唯一命中直接返回，多命中报错让调用方消歧）
    const partials = all.filter(
      (f) => f.fileName.toLowerCase().includes(normRef) || f.relPath.toLowerCase().includes(normRef),
    )
    if (partials.length === 1) return partials[0]
    if (partials.length > 1) {
      throw new Error(`表名「${ref}」匹配到多张表，请指定更完整的相对路径：${partials.slice(0, 6).map((f) => f.relPath).join('、')}`)
    }

    const sample = all.slice(0, 8).map((f) => f.relPath).join('、')
    throw new Error(`未在当前表格目录找到「${ref}」。当前目录可用表格：${sample || '（空目录）'}`)
  }

  /** 能力①：毫秒级跨表 ID / 关键词秒查（含主键定义 + 跨表外键引用 + 全文关键词命中）。 */
  async investigate(
    folder: string,
    rawQuery: string,
    options: { ignoredKeywords?: readonly string[]; maxHits?: number; sessionId?: string } = {},
  ): Promise<InvestigateResult> {
    const startedAt = performance.now()
    const query = String(rawQuery || '').trim()
    if (!query) {
      throw new Error('query 不能为空')
    }
    const maxHits = Math.max(1, Math.min(50, Number(options.maxHits || 20)))
    const { store, reindexedCount } = await this.ensureSynced(folder, options.ignoredKeywords ?? [])

    const needle = query.toLowerCase()
    const primaryHits = (store.pkMap.get(needle) ?? []).slice(0, maxHits)
    const referenceHits = (store.refMap.get(needle) ?? []).slice(0, maxHits)

    // 按当前会话记录命中文件的乐观基线 mtimeMs
    for (const h of [...primaryHits, ...referenceHits]) {
      const file = store.files.get(normalizePathKey(h.absPath))
      if (file) this.recordObservedBaseline(h.absPath, h.fileMtimeMs, options.sessionId, h.sheet, file.revision)
    }

    const seenKeys = new Set<string>(
      [...primaryHits, ...referenceHits].map((h) => `${h.relPath}::${h.sheet}::${h.row}`),
    )
    const keywordHits: InvestigateHit[] = []

    // 毫秒级全表关键词检索（支持多词空格 AND 匹配）
    const terms = needle.split(/\s+/u).filter(Boolean)
    outer: for (const file of store.files.values()) {
      for (const sheet of file.sheets) {
        if (sheet.ignored) continue
        const cols = sheet.schema.columns
        for (const rowRec of sheet.rows) {
          const rowKey = `${file.relPath}::${sheet.schema.sheetName}::${rowRec.row}`
          if (seenKeys.has(rowKey)) continue

          const joined = rowRec.cells.join('\u0001').toLowerCase()
          if (!terms.every((t) => joined.includes(t))) continue

          // 找出首个命中的具体列
          let matchedColIdx = 0
          for (let ci = 0; ci < rowRec.cells.length; ci++) {
            const cLower = rowRec.cells[ci].toLowerCase()
            if (terms.some((t) => cLower.includes(t))) {
              matchedColIdx = ci
              break
            }
          }
          const matchedCol = cols[matchedColIdx]
          keywordHits.push({
            fileName: file.fileName,
            relPath: file.relPath,
            absPath: file.absPath,
            sheet: sheet.schema.sheetName,
            row: rowRec.row,
            primaryKey: rowRec.pk,
            matchedColumn: matchedCol ? formatColumnTag(matchedCol) : 'A',
            matchedValue: (rowRec.cells[matchedColIdx] ?? '').slice(0, 100),
            summary: rowRec.summary,
            fileMtimeMs: file.mtimeMs,
          })
          this.recordObservedBaseline(file.absPath, file.mtimeMs, options.sessionId, sheet.schema.sheetName, file.revision)
          if (keywordHits.length >= maxHits) break outer
        }
      }
    }

    return {
      query,
      excelFolder: resolve(folder),
      indexedFileCount: store.files.size,
      reindexedCount,
      elapsedMs: Number((performance.now() - startedAt).toFixed(2)),
      primaryHits,
      referenceHits,
      keywordHits,
    }
  }

  /** 能力②-A：查看指定表与 Sheet 的完整表头结构（含多行中英文列名、列字母、类型与数据起始行）。 */
  async inspectSchema(
    folder: string,
    tableRef: string,
    options: { sheet?: string; ignoredKeywords?: readonly string[]; sessionId?: string } = {},
  ) {
    const startedAt = performance.now()
    const { store } = await this.ensureSynced(folder, options.ignoredKeywords ?? [])
    const file = this.resolveTableFile(store, tableRef)

    const targetSheets = options.sheet
      ? file.sheets.filter((s) => s.schema.sheetName.toLowerCase() === options.sheet!.trim().toLowerCase())
      : file.sheets

    if (options.sheet && targetSheets.length === 0) {
      const available = file.sheets.map((s) => s.schema.sheetName).join('、')
      throw new Error(`表格「${file.fileName}」中未找到 Sheet「${options.sheet}」。可用 Sheet：${available}`)
    }

    assertFileRevision(file.absPath, file.revision)
    this.recordObservedBaseline(file.absPath, file.mtimeMs, options.sessionId, options.sheet, file.revision)
    return {
      fileName: file.fileName,
      relPath: file.relPath,
      absPath: file.absPath,
      fileMtimeMs: file.mtimeMs,
      elapsedMs: Number((performance.now() - startedAt).toFixed(2)),
      sheets: targetSheets.map((s) => ({
        sheetName: s.schema.sheetName,
        ignoredByDefault: s.ignored,
        headerRowCount: s.schema.headerRowCount,
        dataStartRow: s.schema.dataStartRow,
        dataRowCount: s.rows.length,
        primaryKeyColumn: s.schema.columns.find((c) => c.colIndex === s.schema.idColIndex)?.key || 'ID',
        columns: s.schema.columns.map((c) => ({
          colLetter: c.colLetter,
          key: c.key,
          enName: c.enName,
          cnName: c.cnShortName || c.cnName,
          ...(c.typeHint ? { type: c.typeHint } : {}),
          ...(c.defaultHint ? { constraint: c.defaultHint } : {}),
        })),
      })),
    }
  }

  /** 能力②-B：按真实列名条件筛选数据行（严禁静默容错错列名）。 */
  async queryRows(
    folder: string,
    tableRef: string,
    options: {
      sheet?: string
      filters?: readonly QueryFilter[]
      columns?: readonly string[]
      rowNumbers?: readonly number[]
      limit?: number
      offset?: number
      ignoredKeywords?: readonly string[]
      sessionId?: string
    } = {},
  ) {
    const startedAt = performance.now()
    const { store } = await this.ensureSynced(folder, options.ignoredKeywords ?? [])
    const file = this.resolveTableFile(store, tableRef)

    let targetSheet: IndexedSheetRecord | undefined
    if (options.sheet) {
      targetSheet = file.sheets.find((s) => s.schema.sheetName.toLowerCase() === options.sheet!.trim().toLowerCase())
      if (!targetSheet) {
        throw new Error(`表格「${file.fileName}」中未找到 Sheet「${options.sheet}」。可用 Sheet：${file.sheets.map((s) => s.schema.sheetName).join('、')}`)
      }
    } else {
      targetSheet = file.sheets.find((s) => !s.ignored) ?? file.sheets[0]
    }
    if (!targetSheet) {
      throw new Error(`表格「${file.fileName}」不包含可读 Sheet`)
    }

    const schemaCols = targetSheet.schema.columns

    // 严格校验所有筛选条件列名（错列名立刻报错并给最相近真实列名）
    const resolvedFilters: Array<{ colPos: number; col: SheetColumnDef; op: string; value: unknown }> = []
    for (const f of options.filters ?? []) {
      const res = resolveColumnOrSuggest(schemaCols, f.column)
      if (!res.ok) {
        throw new Error(`筛选条件列名错误（${file.fileName} → ${targetSheet.schema.sheetName}）：${res.error}`)
      }
      const colPos = schemaCols.findIndex((c) => c.colIndex === res.column.colIndex)
      resolvedFilters.push({ colPos, col: res.column, op: f.op || 'eq', value: f.value })
    }

    // 严格校验输出投影列名
    let projectionIndices: number[]
    if (Array.isArray(options.columns) && options.columns.length > 0) {
      projectionIndices = []
      for (const reqCol of options.columns) {
        const res = resolveColumnOrSuggest(schemaCols, reqCol)
        if (!res.ok) {
          throw new Error(`返回列名错误（${file.fileName} → ${targetSheet.schema.sheetName}）：${res.error}`)
        }
        const colPos = schemaCols.findIndex((c) => c.colIndex === res.column.colIndex)
        if (colPos >= 0 && !projectionIndices.includes(colPos)) projectionIndices.push(colPos)
      }
    } else {
      // 未指定投影列时返回前 14 列（避免 50 列宽表撑爆上下文，提示可传 columns 精确指定）
      projectionIndices = schemaCols.slice(0, 14).map((_, idx) => idx)
    }

    const rowNumberSet = Array.isArray(options.rowNumbers) && options.rowNumbers.length > 0
      ? new Set(options.rowNumbers.map((n) => Number(n)))
      : null

    const matched = targetSheet.rows.filter((rowRec) => {
      if (rowNumberSet && !rowNumberSet.has(rowRec.row)) return false
      for (const flt of resolvedFilters) {
        const cellVal = (rowRec.cells[flt.colPos] ?? '').trim()
        if (!matchFilter(cellVal, flt.op, flt.value)) return false
      }
      return true
    })

    const offset = Math.max(0, Number(options.offset || 0))
    const limit = Math.max(1, Math.min(50, Number(options.limit || 20)))
    const page = matched.slice(offset, offset + limit)
    assertFileRevision(file.absPath, file.revision)
    this.recordObservedBaseline(file.absPath, file.mtimeMs, options.sessionId, targetSheet.schema.sheetName, file.revision)

    return {
      fileName: file.fileName,
      relPath: file.relPath,
      absPath: file.absPath,
      sheet: targetSheet.schema.sheetName,
      fileMtimeMs: file.mtimeMs,
      totalMatched: matched.length,
      returnedCount: page.length,
      truncated: offset + page.length < matched.length,
      omittedColumnCount: Math.max(0, schemaCols.length - projectionIndices.length),
      elapsedMs: Number((performance.now() - startedAt).toFixed(2)),
      columns: projectionIndices.map((idx) => formatColumnTag(schemaCols[idx])),
      rows: page.map((rowRec) => {
        const values: Record<string, string> = {}
        for (const idx of projectionIndices) {
          const col = schemaCols[idx]
          values[col.key] = rowRec.cells[idx] ?? ''
        }
        return {
          row: rowRec.row,
          primaryKey: rowRec.pk,
          values,
        }
      }),
    }
  }
}

function matchFilter(cellVal: string, op: string, target: unknown): boolean {
  const targetStr = target === null || target === undefined ? '' : String(target).trim()
  switch (op) {
    case 'eq':
      return cellVal.toLowerCase() === targetStr.toLowerCase()
    case 'neq':
      return cellVal.toLowerCase() !== targetStr.toLowerCase()
    case 'contains':
      return cellVal.toLowerCase().includes(targetStr.toLowerCase())
    case 'empty':
      return cellVal === ''
    case 'not_empty':
      return cellVal !== ''
    case 'in': {
      const list = Array.isArray(target)
        ? target.map((v) => String(v).trim().toLowerCase())
        : targetStr.split(/[,;|]/u).map((v) => v.trim().toLowerCase()).filter(Boolean)
      return list.includes(cellVal.toLowerCase())
    }
    case 'gt':
    case 'gte':
    case 'lt':
    case 'lte': {
      const a = Number(cellVal)
      const b = Number(targetStr)
      if (!Number.isFinite(a) || !Number.isFinite(b)) return false
      if (op === 'gt') return a > b
      if (op === 'gte') return a >= b
      if (op === 'lt') return a < b
      return a <= b
    }
    default:
      return cellVal.toLowerCase() === targetStr.toLowerCase()
  }
}
