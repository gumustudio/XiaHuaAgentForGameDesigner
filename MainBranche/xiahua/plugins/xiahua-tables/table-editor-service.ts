/**
 * 虾滑 V2 安全改表引擎（三重防冲突保险 + 字段级 Diff 明细 + 原子备份与一键撤回）。
 *
 * 三重防冲突保险（写入前按顺序严格校验）：
 * 1. Univer 编辑器脏状态协同锁：目标表在桌面端编辑器处于 `isDirty: true` 时硬性拦截，绝不静默覆盖；
 * 2. 乐观基线校验：对比基准 `mtimeMs` 与磁盘最新 `mtimeMs`，发现思考期间外部改动立即拦截；
 * 3. 外部 Excel / WPS 占用检测 + 写前自动备份到 `$DSH_HOME/table-backups/` + 临时文件写后校验 + 原子 rename。
 */
import { randomBytes } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { checkEditorTableLock, checkExternalFileLock } from './lock-reader.ts'
import { applyLosslessOoxmlPatch } from '../../scripts/ooxml-lossless-writer.ts'
import { withTableWriteMutex, fileRevision, assertFileRevision, readTableText } from '../../scripts/table-concurrency.ts'
import type { SheetColumnDef } from './spreadsheet-loader.ts'
import {
  coerceCellWriteValue,
  extractCellText,
  loadExcelJS,
  parseDelimitedText,
  readTableMatrices,
  resolveColumnOrSuggest,
  serializeDelimitedRows,
  SUPPORTED_EDIT_EXTS,
} from './spreadsheet-loader.ts'
import type { CrossTableIndexEngine } from './table-index.ts'

const MAX_HISTORY_RECORDS = 200

export interface TableCellDiffItem {
  readonly op: 'update' | 'add' | 'clone'
  readonly row: number // 1-based Excel 行号
  readonly primaryKey: string
  readonly colLetter: string
  readonly colKey: string
  readonly colLabel: string
  readonly oldValue: string
  readonly newValue: string
}

export interface TableEditUpdateOp {
  readonly row?: number
  readonly primaryKey?: string | number
  readonly match?: Readonly<Record<string, unknown>>
  readonly set: Readonly<Record<string, unknown>>
}

export interface TableEditCloneOp {
  readonly templateRow?: number
  readonly templatePrimaryKey?: string | number
  readonly overrides: Readonly<Record<string, unknown>>
}

export interface TableEditRequest {
  readonly table: string
  readonly sheet?: string
  readonly sessionId?: string
  readonly expectedMtimeMs?: number
  readonly forceOverwriteEditorDirty?: boolean
  readonly updates?: readonly TableEditUpdateOp[]
  readonly appendRows?: readonly Readonly<Record<string, unknown>>[]
  readonly cloneRows?: readonly TableEditCloneOp[]
  readonly reason?: string
}

export interface TableEditConflictResult {
  readonly ok: false
  readonly conflict: 'EDITOR_DIRTY' | 'STALE_BASELINE' | 'UNREAD_BASELINE' | 'EXTERNAL_LOCK'
  readonly message: string
  readonly filePath: string
  readonly fileName: string
  readonly relPath: string
  readonly sheet?: string
  readonly diskMtimeMs?: number
  readonly expectedMtimeMs?: number
  readonly hint: string
}

export interface TableEditSuccessResult {
  readonly ok: true
  readonly editId: string
  readonly filePath: string
  readonly fileName: string
  readonly relPath: string
  readonly sheet: string
  readonly affectedRowCount: number
  readonly totalCellChanges: number
  readonly backupPath: string
  readonly newMtimeMs: number
  readonly changes: readonly TableCellDiffItem[]
  readonly truncatedChanges: boolean
}

export type TableEditResult = TableEditSuccessResult | TableEditConflictResult

export interface UndoCellPatchItem {
  readonly row: number
  readonly colIndex: number
  readonly colLetter: string
  readonly colKey: string
  readonly oldText: string
  readonly newText: string
  readonly primaryKey: string
  readonly newValue: string | number | boolean
}

export interface EditHistoryRecord {
  readonly editId: string
  readonly filePath: string
  readonly fileName: string
  readonly relPath: string
  readonly sheet: string
  readonly backupPath: string
  readonly createdAt: string
  readonly afterMtimeMs?: number
  readonly afterRevision?: string
  readonly beforeRevision?: string
  readonly hadRowAdditions?: boolean
  readonly undoCells?: readonly UndoCellPatchItem[]
  readonly affectedRowCount: number
  readonly totalCellChanges: number
  reverted: boolean
  revertedAt?: string
}

function makeEditId(): string {
  const ts = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)
  return `tbl_${ts}_${randomBytes(3).toString('hex')}`
}

function sanitizeBaseName(name: string): string {
  return name.replace(/[^a-zA-Z0-9\u4e00-\u9fff._-]/g, '_').slice(0, 64)
}

export class SafeTableEditorService {
  private readonly tablesCacheDir: string
  private readonly indexEngine: CrossTableIndexEngine

  constructor(tablesCacheDir: string, indexEngine: CrossTableIndexEngine) {
    this.tablesCacheDir = tablesCacheDir
    this.indexEngine = indexEngine
  }

  private get backupsDir(): string {
    return join(this.tablesCacheDir, 'backups')
  }

  private get historyFile(): string {
    return join(this.backupsDir, 'history.json')
  }

  private readHistory(): EditHistoryRecord[] {
    if (!existsSync(this.historyFile)) return []
    try {
      const parsed = JSON.parse(readFileSync(this.historyFile, 'utf8'))
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  }

  private writeHistory(records: readonly EditHistoryRecord[]): void {
    mkdirSync(this.backupsDir, { recursive: true })
    const trimmed = records.slice(-MAX_HISTORY_RECORDS)
    const tmp = `${this.historyFile}.${process.pid}.tmp`
    writeFileSync(tmp, `${JSON.stringify(trimmed, null, 2)}\n`, 'utf8')
    renameSync(tmp, this.historyFile)
  }

  getEditStatus(editId: string): { exists: boolean; reverted: boolean; revertedAt?: string; filePath?: string; fileName?: string; sheet?: string } {
    const clean = String(editId || '').trim()
    if (!clean) return { exists: false, reverted: false }
    const hit = this.readHistory().find((r) => r.editId === clean)
    if (!hit) return { exists: false, reverted: false }
    return {
      exists: true,
      reverted: Boolean(hit.reverted),
      revertedAt: hit.revertedAt,
      filePath: hit.filePath,
      fileName: hit.fileName,
      sheet: hit.sheet,
    }
  }

  // 解析和临时文件验证期间用户可能继续输入，不能只在操作开始时检查。
  private assertWritable(path: string, revision: string, force = false): void {
    const lock = checkEditorTableLock(this.tablesCacheDir, path)
    if (!force && (lock?.isDirty || lock?.isEditing)) throw new Error('工作台有新编辑，本次写入已停止')
    if (checkExternalFileLock(path).locked) throw new Error('文件已被外部程序占用')
    assertFileRevision(path, revision)
  }

  /** 对目标表执行三重防冲突安全写入，返回精确字段级 Diff。 */
  async applyEdit(
    excelFolder: string,
    req: TableEditRequest,
    ignoredKeywords: readonly string[] = [],
  ): Promise<TableEditResult> {
    const { store } = await this.indexEngine.ensureSynced(excelFolder, ignoredKeywords)
    const fileRec = this.indexEngine.resolveTableFile(store, req.table)
    const targetPath = fileRec.absPath
    const ext = extname(targetPath).toLowerCase()
    if (!SUPPORTED_EDIT_EXTS.has(ext)) {
      throw new Error(`暂不支持直接写回 ${ext} 格式，请转换为 .xlsx / .csv / .tsv 后再修改`)
    }

    const updates = Array.isArray(req.updates) ? req.updates : []
    const appendRows = Array.isArray(req.appendRows) ? req.appendRows : []
    const cloneRows = Array.isArray(req.cloneRows) ? req.cloneRows : []
    if (updates.length === 0 && appendRows.length === 0 && cloneRows.length === 0) {
      throw new Error('未提供任何修改操作（请至少传入 updates、appendRows 或 cloneRows 之一）')
    }

    return await withTableWriteMutex(this.tablesCacheDir, targetPath, 'ai-table-edit', async (): Promise<TableEditResult> => {
      // ── Gate 1：Univer 编辑器未保存脏状态或正在输入单元格协同锁（硬性拦截） ──
      const editorLock = checkEditorTableLock(this.tablesCacheDir, targetPath)
      if ((editorLock?.isDirty || editorLock?.isEditing) && !req.forceOverwriteEditorDirty) {
        const isMidTyping = Boolean(editorLock?.isEditing && !editorLock?.isDirty)
        const cellHint = editorLock?.editingCellRef ? `（当前输入格：${editorLock.editingCellRef}）` : ''
        return {
          ok: false,
          conflict: 'EDITOR_DIRTY',
          filePath: targetPath,
          fileName: fileRec.fileName,
          relPath: fileRec.relPath,
          sheet: req.sheet,
          message: isMidTyping
            ? `写入已拦截：策划当前正在表格编辑器中输入「${fileRec.fileName}」的单元格内容${cellHint}（尚未按回车提交）。为防止打断输入与吞字，本次未落盘。`
            : `写入已拦截：策划表格「${fileRec.fileName}」当前正在表格编辑器中打开且存在未保存修改（isDirty: true）。为防止冲掉策划手头编辑，本次未落盘。`,
          hint: '请主动向策划确认（建议使用 ask_user_question 或明确提示）：1) 请策划先切换到「表格」页完成输入并按 Ctrl+S 保存后再重试；2) 或由策划明确同意放弃编辑器内未保存修改后，再带 forceOverwriteEditorDirty=true 重新写入。',
        }
      }

      // ── Gate 2：会话级强制「先读后改」+ 乐观基线 mtimeMs 校验 ────────────────
      const currentStat = statSync(targetPath)
      const explicitBaseline =
        typeof req.expectedMtimeMs === 'number' && Number.isFinite(req.expectedMtimeMs) && req.expectedMtimeMs > 0
          ? req.expectedMtimeMs
          : undefined
      const sessionBaseline = this.indexEngine.getObservedBaseline(targetPath, req.sessionId)
      const baselineMtime = sessionBaseline?.mtimeMs

      if (!sessionBaseline || !baselineMtime) {
        return {
          ok: false,
          conflict: 'UNREAD_BASELINE',
          filePath: targetPath,
          fileName: fileRec.fileName,
          relPath: fileRec.relPath,
          sheet: req.sheet,
          diskMtimeMs: currentStat.mtimeMs,
          message: `写入已拦截：当前对话尚未读取过表格「${fileRec.fileName}」的最新磁盘数据（可能是重启续聊或跨会话未先查表）。为防止凭历史旧记忆覆盖最新数据，必须先查后改。`,
          hint: '请先调用 xiahua_table_query 读取目标 Sheet 与目标行的最新数据核对后，再调用 xiahua_table_edit 执行修改。',
        }
      }

      const beforeRevision = fileRevision(targetPath)
      if (beforeRevision !== sessionBaseline.revision || baselineMtime !== currentStat.mtimeMs
        || (explicitBaseline !== undefined && explicitBaseline !== baselineMtime)) {
        return {
          ok: false,
          conflict: 'STALE_BASELINE',
          filePath: targetPath,
          fileName: fileRec.fileName,
          relPath: fileRec.relPath,
          sheet: req.sheet,
          diskMtimeMs: currentStat.mtimeMs,
          expectedMtimeMs: baselineMtime,
          message: `写入已拦截：表格「${fileRec.fileName}」自上次读取后已被磁盘更新（基准 mtimeMs=${Math.round(baselineMtime)}，当前磁盘 mtimeMs=${Math.round(currentStat.mtimeMs)}，可能策划刚刚在表格工作台保存了新修改）。`,
          hint: '请先重新调用 xiahua_table_query 读取最新行数据核对后再执行修改。',
        }
      }

      // ── Gate 3：外部 Excel / WPS 占用检测 ────────────────────────────────────
      const extLock = checkExternalFileLock(targetPath)
      if (extLock.locked) {
        return {
          ok: false,
          conflict: 'EXTERNAL_LOCK',
          filePath: targetPath,
          fileName: fileRec.fileName,
          relPath: fileRec.relPath,
          sheet: req.sheet,
          message: `写入已拦截：${extLock.reason}`,
          hint: '请提醒策划先关闭外部 Excel / WPS 中打开的该文件，然后重试。',
        }
      }

      // 解析目标 Sheet 结构与数据
      const sheets = await readTableMatrices(targetPath)
    let targetMatrix = req.sheet
      ? sheets.find((s) => s.sheetName.toLowerCase() === req.sheet!.trim().toLowerCase())
      : sheets.find((s) => !ignoredKeywords.some((kw) => kw && s.sheetName.toLowerCase().includes(kw.toLowerCase()))) ?? sheets[0]

    if (!targetMatrix) {
      throw new Error(`表格「${fileRec.fileName}」中未找到 Sheet「${req.sheet || ''}」。可用 Sheet：${sheets.map((s) => s.sheetName).join('、')}`)
    }

    const schema = targetMatrix.schema
    if (sessionBaseline.sheet && sessionBaseline.sheet.toLowerCase() !== schema.sheetName.toLowerCase()) {
      throw new Error('目标 Sheet 与最近读表不一致，请明确指定 Sheet 后重新查表')
    }
    const cols = schema.columns
    const pkCol = cols.find((c) => c.colIndex === schema.idColIndex) ?? cols[0]
    if (!pkCol) {
      throw new Error(`Sheet「${schema.sheetName}」未检测到有效表头列`)
    }

    const resolveColStrict = (colName: string): SheetColumnDef => {
      const r = resolveColumnOrSuggest(cols, colName)
      if (!r.ok) {
        throw new Error(`改表列名错误（${fileRec.fileName} → ${schema.sheetName}）：${r.error}`)
      }
      return r.column
    }

    // 预先严格校验全部列名并规划变更计划（任何错误都在写盘前抛出，保证原子零副作用）
    const changes: TableCellDiffItem[] = []
    const affectedRows = new Set<number>()
    const resolvedUpdates: Array<{ rowNum: number; pk: string; fields: Array<{ col: SheetColumnDef; value: string | number | boolean; newText: string }> }> = []

    const findRowNumByMatch = (op: TableEditUpdateOp): number[] => {
      if (op.row !== undefined) {
        if (!Number.isInteger(op.row) || op.primaryKey != null || op.match != null) {
          throw new Error('请单独使用整数行号定位，不能同时指定主键或匹配条件')
        }
        if (op.row < schema.dataStartRow) {
          throw new Error(`禁止修改表头区行号 R${op.row}（数据行从第 ${schema.dataStartRow} 行开始）`)
        }
        if (op.row > targetMatrix!.rows.length) {
          throw new Error(`行号 R${op.row} 超出当前总行数（${targetMatrix!.rows.length}），如需新增请使用 appendRows 或 cloneRows`)
        }
        return [op.row]
      }

      const matchPairs: Array<{ col: SheetColumnDef; val: string }> = []
      if (op.primaryKey !== undefined && op.primaryKey !== null && String(op.primaryKey).trim() !== '') {
        matchPairs.push({ col: pkCol, val: String(op.primaryKey).trim().toLowerCase() })
      }
      if (op.match && typeof op.match === 'object') {
        for (const [k, v] of Object.entries(op.match)) {
          matchPairs.push({ col: resolveColStrict(k), val: String(v ?? '').trim().toLowerCase() })
        }
      }
      if (matchPairs.length === 0) {
        throw new Error('每条 update 操作必须指定 row、primaryKey 或 match 定位条件')
      }

      const hits: number[] = []
      for (let r = schema.dataStartRow - 1; r < targetMatrix!.rows.length; r++) {
        const rowArr = targetMatrix!.rows[r] ?? []
        const ok = matchPairs.every((p) => (rowArr[p.col.colIndex] ?? '').trim().toLowerCase() === p.val)
        if (ok) hits.push(r + 1)
      }
      if (hits.length === 0) {
        throw new Error(`在 ${fileRec.fileName} → ${schema.sheetName} 未找到符合条件的数据行：${JSON.stringify(op.primaryKey ?? op.match)}`)
      }
      if (op.primaryKey != null && hits.length !== 1) throw new Error('主键不唯一，请使用行号明确定位')
      return hits
    }

    for (const op of updates) {
      if (!op?.set || typeof op.set !== 'object' || Object.keys(op.set).length === 0) {
        throw new Error('update 操作的 set 字段不能为空')
      }
      const rowNums = findRowNumByMatch(op)
      const parsedFields = Object.entries(op.set).map(([colName, rawVal]) => {
        const col = resolveColStrict(colName)
        const coerced = coerceCellWriteValue(rawVal, col)
        return { col, value: coerced, newText: extractCellText(coerced) }
      })

      for (const rowNum of rowNums) {
        const rowArr = targetMatrix.rows[rowNum - 1] ?? []
        const pk = (rowArr[pkCol.colIndex] ?? '').trim() || `R${rowNum}`
        const changedFields: typeof parsedFields = []
        for (const f of parsedFields) {
          const oldText = (rowArr[f.col.colIndex] ?? '').trim()
          if (oldText !== f.newText) {
            changedFields.push(f)
            changes.push({
              op: 'update',
              row: rowNum,
              primaryKey: pk,
              colLetter: f.col.colLetter,
              colKey: f.col.key,
              colLabel: f.col.cnShortName || f.col.cnName || f.col.key,
              oldValue: oldText,
              newValue: f.newText,
            })
            affectedRows.add(rowNum)
          }
        }
        if (changedFields.length > 0) {
          resolvedUpdates.push({ rowNum, pk, fields: changedFields })
        }
      }
    }

    // 计算新增/复制行的起始行号
    let nextAppendRow = Math.max(schema.dataStartRow, targetMatrix.rows.length + 1)

    const resolvedAppends: Array<{ rowNum: number; fields: Array<{ col: SheetColumnDef; value: string | number | boolean; newText: string }> }> = []
    for (const rowObj of appendRows) {
      if (!rowObj || typeof rowObj !== 'object' || Object.keys(rowObj).length === 0) {
        throw new Error('appendRows 中每一行必须是非空字段对象')
      }
      const rowNum = nextAppendRow++
      const fields = Object.entries(rowObj).map(([colName, rawVal]) => {
        const col = resolveColStrict(colName)
        const coerced = coerceCellWriteValue(rawVal, col)
        return { col, value: coerced, newText: extractCellText(coerced) }
      })
      const pkField = fields.find((f) => f.col.colIndex === pkCol.colIndex)
      const pk = pkField?.newText || `R${rowNum}`
      resolvedAppends.push({ rowNum, fields })
      affectedRows.add(rowNum)
      for (const f of fields) {
        changes.push({
          op: 'add',
          row: rowNum,
          primaryKey: pk,
          colLetter: f.col.colLetter,
          colKey: f.col.key,
          colLabel: f.col.cnShortName || f.col.cnName || f.col.key,
          oldValue: '',
          newValue: f.newText,
        })
      }
    }

    const resolvedClones: Array<{ rowNum: number; templateRowNum: number; overrides: Array<{ col: SheetColumnDef; value: string | number | boolean; newText: string }> }> = []
    for (const cloneOp of cloneRows) {
      let templateRowNum = 0
      if (cloneOp.templateRow != null && cloneOp.templatePrimaryKey != null) throw new Error('模板行号与主键只能指定一个')
      if (typeof cloneOp.templateRow === 'number' && Number.isInteger(cloneOp.templateRow)) {
        templateRowNum = cloneOp.templateRow
      } else if (cloneOp.templatePrimaryKey !== undefined && cloneOp.templatePrimaryKey !== null) {
        const targetPk = String(cloneOp.templatePrimaryKey).trim().toLowerCase()
        for (let r = schema.dataStartRow - 1; r < targetMatrix.rows.length; r++) {
          if ((targetMatrix.rows[r]?.[pkCol.colIndex] ?? '').trim().toLowerCase() === targetPk) {
            if (templateRowNum) throw new Error('模板主键不唯一，请使用模板行号')
            templateRowNum = r + 1
          }
        }
      }
      if (templateRowNum < schema.dataStartRow || templateRowNum > targetMatrix.rows.length) {
        throw new Error(`未找到可复制的模板行（templateRow=${cloneOp.templateRow ?? ''}, templatePrimaryKey=${cloneOp.templatePrimaryKey ?? ''}）`)
      }
      const rowNum = nextAppendRow++
      const overrides = Object.entries(cloneOp.overrides || {}).map(([colName, rawVal]) => {
        const col = resolveColStrict(colName)
        const coerced = coerceCellWriteValue(rawVal, col)
        return { col, value: coerced, newText: extractCellText(coerced) }
      })
      const tplArr = targetMatrix.rows[templateRowNum - 1] ?? []
      const pkOverride = overrides.find((f) => f.col.colIndex === pkCol.colIndex)
      const pk = pkOverride?.newText || (tplArr[pkCol.colIndex] ?? '').trim() || `R${rowNum}`
      resolvedClones.push({ rowNum, templateRowNum, overrides })
      affectedRows.add(rowNum)

      // 记录模板复制中被覆写的关键字段差异（若无 override 则记录主键列）
      if (overrides.length > 0) {
        for (const f of overrides) {
          const tplOld = (tplArr[f.col.colIndex] ?? '').trim()
          changes.push({
            op: 'clone',
            row: rowNum,
            primaryKey: pk,
            colLetter: f.col.colLetter,
            colKey: f.col.key,
            colLabel: f.col.cnShortName || f.col.cnName || f.col.key,
            oldValue: tplOld ? `(模板R${templateRowNum}) ${tplOld}` : `(模板R${templateRowNum})`,
            newValue: f.newText,
          })
        }
      } else {
        changes.push({
          op: 'clone',
          row: rowNum,
          primaryKey: pk,
          colLetter: pkCol.colLetter,
          colKey: pkCol.key,
          colLabel: pkCol.cnShortName || pkCol.cnName || pkCol.key,
          oldValue: `(复制自模板R${templateRowNum})`,
          newValue: pk,
        })
      }
    }

    if (changes.length === 0) {
      throw new Error('目标单元格的值与新值完全一致，本次无需修改磁盘文件。')
    }

    // ── 写前自动备份到 $DSH_HOME/table-backups/ ──────────────────────────────
    const editId = makeEditId()
    mkdirSync(this.backupsDir, { recursive: true })
    const backupName = `${editId}_${sanitizeBaseName(basename(targetPath, ext))}${ext}`
    const backupPath = join(this.backupsDir, backupName)
    assertFileRevision(targetPath, beforeRevision)
    copyFileSync(targetPath, backupPath)
    assertFileRevision(backupPath, beforeRevision)

    // ── 写入同目录临时文件 -> 二次解析完整性校验 -> 原子 rename ──────────────
    let afterRevision = ''
    const tmpPath = join(dirname(targetPath), `.${basename(targetPath, ext)}.${process.pid}.${Date.now()}.xiahua-tmp${ext}`)
    try {
      if (ext === '.csv' || ext === '.tsv') {
        const delimiter = ext === '.tsv' ? '\t' : ','
        const rawText = readTableText(targetPath)
        const hasBom = rawText.charCodeAt(0) === 0xfeff
        const rows = parseDelimitedText(rawText, delimiter).map((r) => [...r])
        const ensureRowLen = (rowArr: string[], minLen: number) => {
          while (rowArr.length < minLen) rowArr.push('')
        }
        for (const u of resolvedUpdates) {
          const rowArr = rows[u.rowNum - 1]
          for (const f of u.fields) {
            ensureRowLen(rowArr, f.col.colIndex + 1)
            rowArr[f.col.colIndex] = f.newText
          }
        }
        for (const a of resolvedAppends) {
          const newRow = new Array<string>(schema.totalCols).fill('')
          for (const f of a.fields) {
            ensureRowLen(newRow, f.col.colIndex + 1)
            newRow[f.col.colIndex] = f.newText
          }
          rows.push(newRow)
        }
        for (const c of resolvedClones) {
          const baseRow = [...(rows[c.templateRowNum - 1] ?? [])]
          for (const f of c.overrides) {
            ensureRowLen(baseRow, f.col.colIndex + 1)
            baseRow[f.col.colIndex] = f.newText
          }
          rows.push(baseRow)
        }
        const serialized = (hasBom ? '\uFEFF' : '') + serializeDelimitedRows(rows, delimiter)
        writeFileSync(tmpPath, serialized, 'utf8')
      } else {
        // 无损 OOXML ZIP+XML 局部保真回写（原字节保留 VBA 宏、批注、线程评论、条件格式、数据验证、绘图、图表及未修改工作表）
        const styleTemplateRowNum = Math.max(schema.dataStartRow, targetMatrix.rows.length)
        const cellUpdates = resolvedUpdates.flatMap((u) =>
          u.fields.map((f) => ({
            row: u.rowNum,
            col: f.col.colIndex + 1,
            value: f.value === '' ? null : f.value,
          })),
        )
        const appendRowPlans = resolvedAppends.map((a) => ({
          row: a.rowNum,
          totalCols: schema.totalCols,
          fields: a.fields.map((f) => ({
            col: f.col.colIndex + 1,
            value: f.value === '' ? null : f.value,
          })),
        }))
        const cloneRowPlans = resolvedClones.map((cl) => ({
          row: cl.rowNum,
          templateRow: cl.templateRowNum,
          totalCols: schema.totalCols,
          overrides: cl.overrides.map((f) => ({
            col: f.col.colIndex + 1,
            value: f.value === '' ? null : f.value,
          })),
        }))

        applyLosslessOoxmlPatch(targetPath, tmpPath, [
          {
            sheetName: schema.sheetName,
            styleTemplateRow: styleTemplateRowNum,
            cellUpdates,
            appendRows: appendRowPlans,
            cloneRows: cloneRowPlans,
          },
        ])

        // 写后二次解析完整性校验（确保临时文件结构完好再原子替换）
        const ExcelJS = loadExcelJS()
        const verifyWb = new ExcelJS.Workbook()
        await verifyWb.xlsx.readFile(tmpPath)
        const verified = verifyWb.getWorksheet(schema.sheetName)
        if (!verified) {
          throw new Error('写后完整性校验失败：目标 Sheet 缺失，已中止替换以保护原表')
        }
        for (const change of changes) {
          const actual = extractCellText(verified.getCell(change.colLetter + change.row).value)
          if (actual !== change.newValue) throw new Error('写后校验失败，请检查目标字段和类型')
        }
      }

      afterRevision = fileRevision(tmpPath)
      this.assertWritable(targetPath, beforeRevision, req.forceOverwriteEditorDirty)
      if (this.indexEngine.getObservedBaseline(targetPath, req.sessionId) !== sessionBaseline) {
        throw new Error('读表基线已变化，请确认当前分支后重试')
      }
      renameSync(tmpPath, targetPath)
    } catch (err) {
      if (existsSync(tmpPath)) {
        try {
          unlinkSync(tmpPath)
        } catch {
          // ignore
        }
      }
      throw err
    }

      const undoCells: UndoCellPatchItem[] = resolvedUpdates.flatMap((u) =>
        u.fields.map((f) => {
          const oldText = (targetMatrix.rows[u.rowNum - 1]?.[f.col.colIndex] ?? '').trim()
          return {
            row: u.rowNum,
            colIndex: f.col.colIndex,
            colLetter: f.col.colLetter,
            colKey: f.col.key,
            oldText,
            newText: f.newText,
            primaryKey: u.pk,
            newValue: f.value,
          }
        }),
      )

      const newStat = statSync(targetPath)
      this.indexEngine.recordObservedBaseline(targetPath, newStat.mtimeMs, req.sessionId, schema.sheetName, afterRevision)
      // 立即增量刷新索引，保证后续查询毫秒同步
      await this.indexEngine.ensureSynced(excelFolder, ignoredKeywords).catch(() => {})

      // 写入可追溯历史，支持卡片「安全精准撤回」
      const history = this.readHistory()
      history.push({
        editId,
        filePath: targetPath,
        fileName: fileRec.fileName,
        relPath: fileRec.relPath,
        sheet: schema.sheetName,
        backupPath,
        createdAt: new Date().toISOString(),
        afterMtimeMs: newStat.mtimeMs,
        beforeRevision, afterRevision,
        hadRowAdditions: resolvedAppends.length > 0 || resolvedClones.length > 0,
        undoCells,
        affectedRowCount: affectedRows.size,
        totalCellChanges: changes.length,
        reverted: false,
      })
      this.writeHistory(history)

      const MAX_DIFF_PREVIEW = 40
      return {
        ok: true,
        editId,
        filePath: targetPath,
        fileName: fileRec.fileName,
        relPath: fileRec.relPath,
        sheet: schema.sheetName,
        affectedRowCount: affectedRows.size,
        totalCellChanges: changes.length,
        backupPath,
        newMtimeMs: newStat.mtimeMs,
        changes: changes.slice(0, MAX_DIFF_PREVIEW),
        truncatedChanges: changes.length > MAX_DIFF_PREVIEW,
      }
    })
  }

  /**
   * 安全撤回指定 editId 的表格修改：
   * - 若当前文件摘要与修改后的版本完全一致，直接从备份原子恢复；
   * - 若此后策划在 Univer 改了其他行并保存（或 AI 执行了后续其他行修改）：
   *   1) 若本次修改为纯单元格更新且目标格未被后续二次覆写，执行「外科手术级反向单元格撤回」，100% 保留后续所有其他行修改！
   *   2) 若目标格已被后续二次修改或涉及增删行偏移，默认硬性暂停并返回 `SUBSEQUENT_EDITS_EXIST` 提醒用户，绝不静默抹掉后续心血。
   */
  async revertEdit(
    editId: string,
    options: {
      excelFolder?: string
      ignoredKeywords?: readonly string[]
      forceOverwriteEditorDirty?: boolean
      forceFullBackupRestore?: boolean
    } = {},
  ): Promise<
    | {
        ok: true
        editId: string
        filePath: string
        fileName: string
        sheet: string
        restoredMtimeMs: number
        revertMode: 'exact-backup' | 'surgical-cell-revert' | 'forced-full-backup'
        preservedSubsequentEdits: boolean
      }
    | { ok: false; conflict?: string; canForceFullRestore?: boolean; error: string }
  > {
    const cleanId = String(editId || '').trim()
    if (!cleanId) return { ok: false, error: '缺少 editId 参数' }

    const initHistory = this.readHistory()
    const initRecord = initHistory.find((r) => r.editId === cleanId)
    if (!initRecord) return { ok: false, error: `未找到修改记录（${cleanId}）` }

    return await withTableWriteMutex(this.tablesCacheDir, initRecord.filePath, 'ai-table-revert', async () => {
      const history = this.readHistory()
      const record = history.find((r) => r.editId === cleanId)
      if (!record) return { ok: false, error: `未找到修改记录（${cleanId}）` }
      if (record.reverted) return { ok: false, error: '本次修改已经撤回过，无需重复撤回' }
      if (!record.backupPath || !existsSync(record.backupPath)) {
        return { ok: false, error: '备份文件已不存在，无法撤回' }
      }

      const editorLock = checkEditorTableLock(this.tablesCacheDir, record.filePath)
      if ((editorLock?.isDirty || editorLock?.isEditing) && !options.forceOverwriteEditorDirty) {
        return {
          ok: false,
          conflict: 'EDITOR_DIRTY',
          error: editorLock?.isEditing && !editorLock?.isDirty
            ? `表格「${record.fileName}」当前正在编辑器中输入单元格内容，请先完成输入并保存后再撤回。`
            : `表格「${record.fileName}」在编辑器中存在未保存修改，请先保存或关闭后再撤回（防止冲掉当前编辑）。`,
        }
      }

      const extLock = checkExternalFileLock(record.filePath)
      if (extLock.locked) {
        return {
          ok: false,
          conflict: 'EXTERNAL_LOCK',
          error: extLock.reason || '目标表格正被外部程序占用，无法撤回。',
        }
      }

      const ext = extname(record.filePath).toLowerCase()
      const fileExists = existsSync(record.filePath)
      const currentRevision = fileRevision(record.filePath)
      if (record.beforeRevision) assertFileRevision(record.backupPath, record.beforeRevision)
      const untouchedSinceEdit = fileExists && currentRevision === record.afterRevision
      const commitRestore = (tmp: string) => {
        this.assertWritable(record.filePath, currentRevision, options.forceOverwriteEditorDirty)
        renameSync(tmp, record.filePath)
      }

      let revertMode: 'exact-backup' | 'surgical-cell-revert' | 'forced-full-backup' = 'exact-backup'
      let preservedSubsequentEdits = false

      if (untouchedSinceEdit) {
        // 情况 A：此后文件未被任何外部/后续操作修改，整表备份还原 100% 精确无损
        const tmpRestore = join(dirname(record.filePath), `.${basename(record.filePath, ext)}.${process.pid}.${Date.now()}.revert-tmp${ext}`)
        try {
          copyFileSync(record.backupPath, tmpRestore)
          commitRestore(tmpRestore)
        } catch (err) {
          if (existsSync(tmpRestore)) {
            try { unlinkSync(tmpRestore) } catch { /* ignore */ }
          }
          return { ok: false, error: `撤回恢复失败：${err instanceof Error ? err.message : String(err)}` }
        }
      } else if (options.forceFullBackupRestore) {
        // 情况 B：用户明确知晓风险并点击强制整表回退（回退前先把当前最新磁盘状态备份一份兜底！）
        revertMode = 'forced-full-backup'
        const preForceBackup = join(this.backupsDir, `pre_force_revert_${makeEditId()}_${sanitizeBaseName(basename(record.filePath, ext))}${ext}`)
        if (fileExists) {
          mkdirSync(this.backupsDir, { recursive: true })
          copyFileSync(record.filePath, preForceBackup)
          assertFileRevision(preForceBackup, currentRevision)
        }

        const tmpRestore = join(dirname(record.filePath), `.${basename(record.filePath, ext)}.${process.pid}.${Date.now()}.revert-tmp${ext}`)
        try {
          copyFileSync(record.backupPath, tmpRestore)
          commitRestore(tmpRestore)
        } catch (err) {
          if (existsSync(tmpRestore)) {
            try { unlinkSync(tmpRestore) } catch { /* ignore */ }
          }
          return { ok: false, error: `强制回退失败：${err instanceof Error ? err.message : String(err)}` }
        }
      } else {
        // 情况 C：文件在此后已被人或后续操作修改保存过！尝试执行「外科手术级反向单元格补丁」以保护后续其他行改动
        const canAttemptSurgical =
          fileExists && !!record.beforeRevision && !record.hadRowAdditions
          && Array.isArray(record.undoCells)
          && record.undoCells.length > 0

        if (!canAttemptSurgical) {
          return {
            ok: false,
            conflict: 'SUBSEQUENT_EDITS_EXIST',
            canForceFullRestore: true,
            error: `安全拦截：「${record.fileName}」在此后已被再次修改保存，且本次记录包含新增行或无单元格级回退补丁。直接还原旧备份会丢失后续修改，如需强制整表回退请点击确认按钮。`,
          }
        }

        const liveSheets = await readTableMatrices(record.filePath)
        const targetSheet = liveSheets.find((s) => s.sheetName.toLowerCase() === record.sheet.trim().toLowerCase())
        if (!targetSheet) {
          return {
            ok: false,
            conflict: 'SUBSEQUENT_EDITS_EXIST',
            canForceFullRestore: true,
            error: `安全拦截：「${record.fileName}」在此后已被修改且未找到原 Sheet「${record.sheet}」，无法自动局部撤回。`,
          }
        }

        // 按原主键、列标识、值和类型共同判断。重新排序后相同的显示值不能证明是原记录。
        const csv = ext === '.csv' || ext === '.tsv'
        const loadSheet = async (file: string) => {
          const book = new (loadExcelJS().Workbook)()
          await book.xlsx.readFile(file)
          return book.getWorksheet(targetSheet.sheetName)
        }
        const live = csv ? null : await loadSheet(record.filePath)
        const keyIndex = targetSheet.schema.idColIndex
        const counts = new Map<string, number>()
        for (const row of targetSheet.rows.slice(targetSheet.schema.dataStartRow - 1)) {
          const id = row[keyIndex]?.trim()
          if (id) counts.set(id, (counts.get(id) || 0) + 1)
        }
        const overwrittenLater = record.undoCells.filter((u) => {
          const row = targetSheet.rows[u.row - 1]
          const column = targetSheet.schema.columns.find(c => c.colIndex === u.colIndex)
          if (!u.primaryKey || row?.[keyIndex]?.trim() !== u.primaryKey || counts.get(u.primaryKey) !== 1
            || u.colIndex === keyIndex || column?.key !== u.colKey) return true
          if (csv) return (row[u.colIndex] ?? '') !== u.newText
          const actual = live?.getCell(u.row, u.colIndex + 1).value
          return u.newValue === '' ? actual != null && actual !== '' : actual !== u.newValue
        })

        if (overwrittenLater.length > 0) {
          const sample = overwrittenLater
            .slice(0, 3)
            .map((u) => `${u.colLetter}${u.row}(当前值「${(targetSheet.rows[u.row - 1]?.[u.colIndex] ?? '').trim()}」)`)
            .join('、')
          return {
            ok: false,
            conflict: 'SUBSEQUENT_EDITS_EXIST',
            canForceFullRestore: true,
            error: `安全拦截：「${record.fileName}」在此后已被修改，且要撤回的单元格中有 ${overwrittenLater.length} 处（${sample}）已被更新为其他新值，已阻止静默覆盖。`,
          }
        }

        // 所有目标格均未被后续覆写：仅将本次改过的单元格反向回退为 oldValue，100% 保留后续其他行的所有修改！
        revertMode = 'surgical-cell-revert'
        preservedSubsequentEdits = true
        const preSurgicalBackup = join(this.backupsDir, `pre_surgical_revert_${makeEditId()}_${sanitizeBaseName(basename(record.filePath, ext))}${ext}`)
        mkdirSync(this.backupsDir, { recursive: true })
        copyFileSync(record.filePath, preSurgicalBackup)

        const tmpPatch = join(dirname(record.filePath), `.${basename(record.filePath, ext)}.${process.pid}.${Date.now()}.revert-patch-tmp${ext}`)
        try {
          if (ext === '.csv' || ext === '.tsv') {
            const delimiter = ext === '.tsv' ? '\t' : ','
            const rawText = readTableText(record.filePath)
            const original = parseDelimitedText(readTableText(record.backupPath), delimiter)
            const hasBom = rawText.charCodeAt(0) === 0xfeff
            const rows = parseDelimitedText(rawText, delimiter).map((r) => [...r])
            for (const u of record.undoCells) {
              while (rows.length < u.row) rows.push([])
              const rowArr = rows[u.row - 1]
              while (rowArr.length <= u.colIndex) rowArr.push('')
              rowArr[u.colIndex] = original[u.row - 1]?.[u.colIndex] ?? ''
            }
            writeFileSync(tmpPatch, (hasBom ? '\uFEFF' : '') + serializeDelimitedRows(rows, delimiter), 'utf8')
          } else {
            const original = await loadSheet(record.backupPath)
            const originalValue = (u: UndoCellPatchItem) => {
              const cell = original.getCell(u.row, u.colIndex + 1)
              if (cell.formula) return { formula: cell.formula, result: cell.result }
              const value = cell.value
              if (value != null && typeof value === 'object' && !(value instanceof Date)) {
                throw new Error('复杂单元格无法安全局部撤回，请对照备份恢复')
              }
              return value
            }
            applyLosslessOoxmlPatch(record.filePath, tmpPatch, [
              {
                sheetName: targetSheet.sheetName,
                styleTemplateRow: Math.max(targetSheet.schema.dataStartRow, targetSheet.rows.length),
                cellUpdates: record.undoCells.map((u) => ({
                  row: u.row,
                  col: u.colIndex + 1,
                  value: originalValue(u),
                })),
              },
            ])
            const ExcelJS = loadExcelJS()
            const verifyWb = new ExcelJS.Workbook()
            await verifyWb.xlsx.readFile(tmpPatch)
            if (!verifyWb.getWorksheet(targetSheet.sheetName)) {
              throw new Error('反向补丁写后校验失败：目标 Sheet 缺失')
            }
          }
          commitRestore(tmpPatch)
        } catch (err) {
          if (existsSync(tmpPatch)) {
            try { unlinkSync(tmpPatch) } catch { /* ignore */ }
          }
          return { ok: false, error: `局部精准撤回失败：${err instanceof Error ? err.message : String(err)}` }
        }
      }

      const st = statSync(record.filePath)
      this.indexEngine.clearBaselines()
      if (options.excelFolder) {
        await this.indexEngine.ensureSynced(options.excelFolder, options.ignoredKeywords ?? []).catch(() => {})
      }

      record.reverted = true
      record.revertedAt = new Date().toISOString()
      this.writeHistory(history)

      return {
        ok: true,
        editId: record.editId,
        filePath: record.filePath,
        fileName: record.fileName,
        sheet: record.sheet,
        restoredMtimeMs: st.mtimeMs,
        revertMode,
        preservedSubsequentEdits,
      }
    })
  }
}
