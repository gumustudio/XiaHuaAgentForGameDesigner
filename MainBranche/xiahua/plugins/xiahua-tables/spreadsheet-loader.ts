/**
 * 虾滑 V2 表格读写基础解析器（纯开源：ExcelJS + RFC-4180 CSV/TSV）。
 *
 * 职责：
 * 1. 动态解析 ExcelJS（优先 xiahua-tables -> xiahua-desktop -> deepseek-harness .pnpm，零额外依赖膨胀）；
 * 2. 提供 CSV/TSV 与 Excel 工作簿的统一行矩阵读取；
 * 3. 智能识别游戏策划常见多行中英文表头（1~5 行表头：中文说明 / 英文键名 / 数据类型 / 约束 / 导出域）；
 * 4. 严格列名解析与相似度纠错（找不到真实列名时绝不静默全表扫描，返回最相近的 Top-5 真实列名）。
 */
import { readTableText } from '../../scripts/table-concurrency.ts'
import { existsSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const MAIN_ROOT = resolve(__dirname, '..', '..', '..')

let cachedExcelJS: any = null

export function loadExcelJS(): any {
  if (cachedExcelJS) return cachedExcelJS

  // 优先加载打包态单文件精简 bundle（避免释放数千个 node_modules 零散小文件）
  const bundledExcel = join(__dirname, 'vendor', 'exceljs.cjs')
  if (existsSync(bundledExcel)) {
    try {
      const req = createRequire(import.meta.url)
      cachedExcelJS = req(bundledExcel)
      return cachedExcelJS
    } catch {
      // fall through to standard resolution
    }
  }

  const appRoot = (process.env.XIAHUA_APP_ROOT || '').trim()
  const probeBases = [
    appRoot ? join(appRoot, 'package.json') : '',
    join(__dirname, 'package.json'),
    join(MAIN_ROOT, 'xiahua-desktop', 'package.json'),
    join(MAIN_ROOT, 'app', 'package.json'),
  ].filter(Boolean)

  for (const base of probeBases) {
    if (!existsSync(base)) continue
    try {
      const req = createRequire(base)
      cachedExcelJS = req('exceljs')
      return cachedExcelJS
    } catch {
      // try next candidate
    }
  }

  // 兜底：从 deepseek-harness pnpm 存储目录解析已安装的 exceljs
  const pnpmDir = join(MAIN_ROOT, 'deepseek-harness', 'node_modules', '.pnpm')
  if (existsSync(pnpmDir)) {
    try {
      const hit = readdirSync(pnpmDir).find((name) => name.startsWith('exceljs@'))
      if (hit) {
        const pkgPath = join(pnpmDir, hit, 'node_modules', 'exceljs', 'package.json')
        if (existsSync(pkgPath)) {
          const req = createRequire(pkgPath)
          cachedExcelJS = req(join(pnpmDir, hit, 'node_modules', 'exceljs'))
          return cachedExcelJS
        }
      }
    } catch {
      // ignore
    }
  }

  throw new Error('未找到 exceljs 模块，请先在 MainBranche/xiahua-desktop 下执行 npm install')
}

export const SUPPORTED_EDIT_EXTS = new Set(['.xlsx', '.xlsm', '.csv', '.tsv'])

export function colIndexToLetter(index: number): string {
  let n = index + 1
  let out = ''
  while (n > 0) {
    const rem = (n - 1) % 26
    out = String.fromCharCode(65 + rem) + out
    n = Math.floor((n - 1) / 26)
  }
  return out
}

export function extractCellText(val: unknown): string {
  if (val === null || val === undefined) return ''
  if (typeof val === 'string') return val.trim()
  if (typeof val === 'number') return Number.isFinite(val) ? String(val) : ''
  if (typeof val === 'boolean') return val ? 'true' : 'false'
  if (val instanceof Date) return val.toISOString()
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>
    if ('result' in obj && obj.result !== undefined && obj.result !== null) {
      return extractCellText(obj.result)
    }
    if (Array.isArray(obj.richText)) {
      return obj.richText.map((part: any) => String(part?.text ?? '')).join('').trim()
    }
    if (typeof obj.text === 'string') return obj.text.trim()
    if (typeof obj.hyperlink === 'string') return obj.hyperlink.trim()
    if (typeof obj.formula === 'string') return `=${obj.formula}`
    if ('error' in obj && obj.error !== undefined) return String(obj.error)
  }
  return String(val).trim()
}

// ─── RFC-4180 CSV / TSV ──────────────────────────────────────────────────────

export function parseDelimitedText(text: string, delimiter: string): string[][] {
  const clean = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false
  let i = 0
  const len = clean.length

  while (i < len) {
    const ch = clean[i]
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < len && clean[i + 1] === '"') {
          field += '"'
          i += 2
          continue
        }
        inQuotes = false
        i += 1
        continue
      }
      field += ch
      i += 1
      continue
    }

    if (ch === '"' && field.length === 0) {
      inQuotes = true
      i += 1
      continue
    }
    if (ch === delimiter) {
      row.push(field)
      field = ''
      i += 1
      continue
    }
    if (ch === '\r') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
      i += i + 1 < len && clean[i + 1] === '\n' ? 2 : 1
      continue
    }
    if (ch === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
      i += 1
      continue
    }
    field += ch
    i += 1
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field)
    rows.push(row)
  }
  return rows
}

export function serializeDelimitedRows(rows: readonly (readonly string[])[], delimiter: string): string {
  const quoteCell = (value: string) => {
    const s = String(value ?? '')
    if (s.includes('"') || s.includes(delimiter) || s.includes('\n') || s.includes('\r')) {
      return `"${s.replace(/"/g, '""')}"`
    }
    return s
  }
  return rows.map((row) => row.map(quoteCell).join(delimiter)).join('\r\n')
}

export interface SheetColumnDef {
  readonly colIndex: number // 0-based
  readonly colLetter: string // A, B, ..., AA
  readonly key: string // 首选唯一字段名（优先英文键名，无则取中文短表头）
  readonly enName: string
  readonly cnName: string
  readonly cnShortName: string // 去除【分类】前缀与换行说明后的简短中文列名
  readonly typeHint: string
  readonly defaultHint: string
  readonly scopeHint: string
}

export interface SheetSchema {
  readonly sheetName: string
  readonly totalRows: number
  readonly totalCols: number
  readonly headerRowCount: number
  readonly dataStartRow: number // 1-based Excel 行号
  readonly idColIndex: number // 0-based 主键列索引（无明确主键时为 0）
  readonly columns: readonly SheetColumnDef[]
}

export interface ParsedSheetMatrix {
  readonly sheetName: string
  readonly rows: readonly (readonly string[])[] // 0-based 数组，rows[0] 对应 Excel 第 1 行
  readonly schema: SheetSchema
}

function firstLineClean(text: string): string {
  if (!text) return ''
  const first = text.split(/\r?\n/u)[0]?.trim() || ''
  // 若第一行由「短标题 + 空格 + 长说明」构成，取首个空白前的短名（限 <= 24 字）
  const parts = first.split(/\s+/u).filter(Boolean)
  if (parts.length >= 2 && parts[0].length <= 24) {
    return parts[0]
  }
  return first.slice(0, 40)
}

function stripCategoryPrefix(name: string): string {
  return name.replace(/^[\[【(（][^\]】)）]{1,10}[\]】)）]\s*/u, '').trim()
}

function isIdentifierToken(s: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_.-]{0,48}$/u.test(s.trim())
}

function isTypeRow(row: readonly string[]): boolean {
  const nonEmpty = row.map((c) => c.trim()).filter(Boolean)
  if (nonEmpty.length < 2) return false
  const hits = nonEmpty.filter((c) =>
    /^(?:MainKey\.|List\(|Map\(|Array\(|Int\b|Float\b|Double\b|Bool\b|Str\b|String\b|NoLangStr\b|Number\b|Enum\b|int32|int64|float32|bool|string|vec[23])/iu.test(c),
  ).length
  return hits / nonEmpty.length >= 0.45
}

function isConstraintRow(row: readonly string[]): boolean {
  const nonEmpty = row.map((c) => c.trim()).filter(Boolean)
  if (nonEmpty.length < 2) return false
  const hits = nonEmpty.filter((c) =>
    /^(?:Unique\(|Default\(|Range\(|Ref\(|Link\(|NotNull|Optional|Required|Min\(|Max\()/iu.test(c),
  ).length
  return hits / nonEmpty.length >= 0.4
}

function isExportScopeRow(row: readonly string[]): boolean {
  const nonEmpty = row.map((c) => c.trim()).filter(Boolean)
  if (nonEmpty.length < 2) return false
  const hits = nonEmpty.filter((c) => /^(?:c|s|cs|sc|client|server|all|none|both|editor|no|0|1)$/iu.test(c)).length
  return hits / nonEmpty.length >= 0.65
}

function isEnglishKeyRow(row: readonly string[]): boolean {
  const nonEmpty = row.map((c) => c.trim()).filter(Boolean)
  if (nonEmpty.length < 2) return false
  const hits = nonEmpty.filter(isIdentifierToken).length
  return hits / nonEmpty.length >= 0.65
}

/**
 * 智能识别游戏策划表的 1~5 行多行表头结构（兼容标准单行 CSV/Excel 及经典 5 行中英文+类型+约束+导出域表头）。
 */
export function analyzeSheetSchema(sheetName: string, rows: readonly (readonly string[])[]): SheetSchema {
  const totalRows = rows.length
  let totalCols = 0
  for (let r = 0; r < Math.min(totalRows, 10); r++) {
    totalCols = Math.max(totalCols, rows[r]?.length ?? 0)
  }

  if (totalRows === 0 || totalCols === 0) {
    return {
      sheetName,
      totalRows,
      totalCols,
      headerRowCount: 0,
      dataStartRow: 1,
      idColIndex: 0,
      columns: [],
    }
  }

  const r1 = rows[0] ?? []
  const r2 = rows[1] ?? []

  let cnRowIdx = -1
  let enRowIdx = -1
  let typeRowIdx = -1
  let defaultRowIdx = -1
  let scopeRowIdx = -1
  let headerRowCount = 1

  const r1IsEn = isEnglishKeyRow(r1)
  const r2IsEn = totalRows >= 2 && isEnglishKeyRow(r2)

  if (!r1IsEn && r2IsEn) {
    // 典型游戏策划表：第 1 行中文说明 + 第 2 行英文键名
    cnRowIdx = 0
    enRowIdx = 1
    headerRowCount = 2
  } else if (r1IsEn) {
    // 第 1 行即英文键名（可能第 2 行是中文说明或直接是数据）
    enRowIdx = 0
    headerRowCount = 1
    if (totalRows >= 2 && !isTypeRow(r2) && !isConstraintRow(r2) && !isExportScopeRow(r2)) {
      const r2NonEmpty = r2.map((c) => c.trim()).filter(Boolean)
      const cjkRatio = r2NonEmpty.length > 0
        ? r2NonEmpty.filter((c) => /[\u4e00-\u9fff]/u.test(c)).length / r2NonEmpty.length
        : 0
      const hasNumericId = /^\d{3,}$/u.test((r2[0] ?? '').trim())
      if (cjkRatio >= 0.6 && !hasNumericId) {
        cnRowIdx = 1
        headerRowCount = 2
      }
    }
  } else {
    // 纯中文单行表头
    cnRowIdx = 0
    headerRowCount = 1
  }

  // 继续向下检测最多到第 6 行的类型/约束/导出域元信息行
  for (let idx = headerRowCount; idx < Math.min(totalRows, 6); idx++) {
    const row = rows[idx] ?? []
    if (typeRowIdx < 0 && isTypeRow(row)) {
      typeRowIdx = idx
      headerRowCount = idx + 1
    } else if (defaultRowIdx < 0 && isConstraintRow(row)) {
      defaultRowIdx = idx
      headerRowCount = idx + 1
    } else if (scopeRowIdx < 0 && isExportScopeRow(row)) {
      scopeRowIdx = idx
      headerRowCount = idx + 1
    } else {
      break
    }
  }

  const usedKeys = new Set<string>()
  const columns: SheetColumnDef[] = []

  for (let c = 0; c < totalCols; c++) {
    const colLetter = colIndexToLetter(c)
    const rawCn = cnRowIdx >= 0 ? (rows[cnRowIdx]?.[c] ?? '').trim() : ''
    const rawEn = enRowIdx >= 0 ? (rows[enRowIdx]?.[c] ?? '').trim() : ''
    const cnName = firstLineClean(rawCn)
    const cnShortName = stripCategoryPrefix(cnName)
    const enName = rawEn
    const typeHint = typeRowIdx >= 0 ? (rows[typeRowIdx]?.[c] ?? '').trim() : ''
    const defaultHint = defaultRowIdx >= 0 ? (rows[defaultRowIdx]?.[c] ?? '').trim() : ''
    const scopeHint = scopeRowIdx >= 0 ? (rows[scopeRowIdx]?.[c] ?? '').trim() : ''

    if (!enName && !cnName && !typeHint) continue

    let key = enName || cnShortName || cnName || colLetter
    if (usedKeys.has(key.toLowerCase())) {
      key = `${key}_${colLetter}`
    }
    usedKeys.add(key.toLowerCase())

    columns.push({
      colIndex: c,
      colLetter,
      key,
      enName,
      cnName,
      cnShortName,
      typeHint,
      defaultHint,
      scopeHint,
    })
  }

  // 识别主键列（优先 MainKey / Unique / 名为 ID / id / 编号 的列，否则退回第 0 列）
  let idColIndex = columns[0]?.colIndex ?? 0
  const pkCol =
    columns.find((col) => /MainKey/iu.test(col.typeHint))
    ?? columns.find((col) => /^(?:id|key|uid|configid|skillid|itemid|ruleid)$/iu.test(col.enName))
    ?? columns.find((col) => /Unique\(/iu.test(col.defaultHint))
    ?? columns.find((col) => /ID$|主键|编号/iu.test(col.cnName))
  if (pkCol) {
    idColIndex = pkCol.colIndex
  }

  return {
    sheetName,
    totalRows,
    totalCols,
    headerRowCount,
    dataStartRow: headerRowCount + 1,
    idColIndex,
    columns,
  }
}

/** 读取任意支持的表格文件为统一的行矩阵数组。 */
export async function readTableMatrices(filePath: string): Promise<ParsedSheetMatrix[]> {
  const ext = extname(filePath).toLowerCase()
  if (ext === '.csv' || ext === '.tsv') {
    const delimiter = ext === '.tsv' ? '\t' : ','
    const text = readTableText(filePath)
    const rows = parseDelimitedText(text, delimiter)
    const sheetName = ext === '.tsv' ? 'TSV' : 'Sheet1'
    return [{ sheetName, rows, schema: analyzeSheetSchema(sheetName, rows) }]
  }

  const ExcelJS = loadExcelJS()
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.readFile(filePath)

  const sheets: ParsedSheetMatrix[] = []
  wb.eachSheet((ws: any) => {
    // actual*Count 统计非空项数。保留真实坐标，避免空行或空列截断末尾。
    // 仅遍历有值的行和单元格，避免格式扩展到整张表时创建大量空单元格。
    const rows: string[][] = []
    ws.eachRow({ includeEmpty: false }, (row: any, r: number) => {
      const arr: string[] = []
      row.eachCell({ includeEmpty: false }, (cell: any, c: number) => {
        while (arr.length < c - 1) arr.push('')
        arr.push(extractCellText(cell.value))
      })
      while (rows.length < r - 1) rows.push([])
      rows.push(arr)
    })
    // 裁掉尾部连续全空行
    while (rows.length > 0 && rows[rows.length - 1].every((v) => v === '')) {
      rows.pop()
    }
    sheets.push({
      sheetName: String(ws.name || 'Sheet1'),
      rows,
      schema: analyzeSheetSchema(String(ws.name || 'Sheet1'), rows),
    })
  })
  return sheets
}

// ─── 严格列名解析 + Levenshtein 相似度纠错 ───────────────────────────────────

function levenshtein(a: string, b: string): number {
  const m = a.length
  const n = b.length
  if (m === 0) return n
  if (n === 0) return m
  const dp = new Array<number>(n + 1)
  for (let j = 0; j <= n; j++) dp[j] = j
  for (let i = 1; i <= m; i++) {
    let prev = dp[0]
    dp[0] = i
    for (let j = 1; j <= n; j++) {
      const temp = dp[j]
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost)
      prev = temp
    }
  }
  return dp[n]
}

function similarity(a: string, b: string): number {
  const s1 = a.toLowerCase().trim()
  const s2 = b.toLowerCase().trim()
  if (!s1 || !s2) return 0
  if (s1 === s2) return 1
  if (s1.includes(s2) || s2.includes(s1)) {
    const ratio = Math.min(s1.length, s2.length) / Math.max(s1.length, s2.length)
    return 0.65 + 0.3 * ratio
  }
  const dist = levenshtein(s1, s2)
  return Math.max(0, 1 - dist / Math.max(s1.length, s2.length))
}

export type ColumnResolveResult =
  | { readonly ok: true; readonly column: SheetColumnDef }
  | { readonly ok: false; readonly error: string; readonly suggestions: readonly string[] }

/**
 * 严格按列名匹配真实列（支持英文键名、完整中文表头、去【分类】短中文名、以及 `G(DescParams)` 写法）；
 * 严禁静默退化，未命中时返回相似度最高的真实列名列表。
 */
export function resolveColumnOrSuggest(
  columns: readonly SheetColumnDef[],
  inputName: string,
): ColumnResolveResult {
  const raw = String(inputName || '').trim()
  if (!raw) {
    return {
      ok: false,
      error: '列名不能为空',
      suggestions: columns.slice(0, 6).map(formatColumnTag),
    }
  }

  const lower = raw.toLowerCase()
  const stripped = stripCategoryPrefix(raw).toLowerCase()

  // 1. 精确匹配英文键名 / 首选键名 / 中文名 / 去前缀中文名
  const exact = columns.find((col) => {
    const candidates = [
      col.key,
      col.enName,
      col.cnName,
      col.cnShortName,
      `${col.colLetter}(${col.key})`,
      `${col.colLetter}(${col.enName})`,
      `${col.colLetter}(${col.cnShortName})`,
    ]
      .filter(Boolean)
      .map((s) => s.toLowerCase())
    return candidates.includes(lower) || (stripped && candidates.includes(stripped))
  })
  if (exact) return { ok: true, column: exact }

  // 2. 未命中 -> 按最高相似度排序返回 Top-5 建议
  const ranked = columns
    .map((col) => {
      const names = [col.key, col.enName, col.cnName, col.cnShortName].filter(Boolean)
      const best = Math.max(...names.map((n) => similarity(raw, n)))
      return { col, score: best }
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map((x) => formatColumnTag(x.col))

  return {
    ok: false,
    error: `未找到列名「${raw}」。最相近的真实列名：${ranked.join('、')}`,
    suggestions: ranked,
  }
}

export function formatColumnTag(col: SheetColumnDef): string {
  const label = col.cnShortName && col.enName && col.cnShortName !== col.enName
    ? `${col.enName}/${col.cnShortName}`
    : col.key
  return `${col.colLetter}(${label})`
}

/** 写入单元格时按目标列类型提示尽量保持原生数字/布尔类型（避免数值列被写成文本）。 */
export function coerceCellWriteValue(rawValue: unknown, col: SheetColumnDef): string | number | boolean {
  if (rawValue === null || rawValue === undefined) return ''
  if (typeof rawValue === 'number' && Number.isInteger(rawValue) && !Number.isSafeInteger(rawValue)) {
    throw new Error('超长整数必须以字符串传入，避免精度丢失')
  }
  if (typeof rawValue === 'number' || typeof rawValue === 'boolean') return rawValue
  const str = String(rawValue)
  const trimmed = str.trim()
  if (trimmed === '') return ''

  const hint = col.typeHint || ''
  if (/\b(?:Int|Float|Double|Number|int32|int64|float32)\b/iu.test(hint) && !/^List\(|^Map\(|^Array\(/iu.test(hint)) {
    if (/^-?\d+(?:\.\d+)?$/u.test(trimmed)) {
      const num = Number(trimmed)
      if (Number.isInteger(num) && !Number.isSafeInteger(num)) return trimmed
      if (Number.isFinite(num)) return num
    }
  }
  if (/\bBool\b/iu.test(hint) && !/^List\(/iu.test(hint)) {
    if (trimmed.toLowerCase() === 'true') return true
    if (trimmed.toLowerCase() === 'false') return false
  }
  return str
}
