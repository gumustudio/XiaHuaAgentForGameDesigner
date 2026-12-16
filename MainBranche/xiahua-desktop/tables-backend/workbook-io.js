/**
 * 虾滑 V2 表格读写网关（纯开源实现：ExcelJS + 自研 RFC-4180 CSV/TSV 解析器）。
 *
 * 严格遵守表格数据安全唯一闸门：
 * 1. 读取：将 .xlsx / .xlsm / .csv / .tsv 转换为 Univer 标准 IWorkbookData；
 * 2. 写回：写前快照备份（$DSH_HOME/xiahua-table-backups）→ 同目录临时文件写入
 *          → 写后二次解析完整性校验 → 原子重命名替换目标文件。
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function loadExcelJS() {
  const candidates = [
    process.resourcesPath ? path.join(process.resourcesPath, 'xiahua', 'plugins', 'xiahua-tables', 'vendor', 'exceljs.cjs') : '',
    path.resolve(__dirname, '..', '..', 'xiahua', 'plugins', 'xiahua-tables', 'vendor', 'exceljs.cjs'),
  ].filter(Boolean);
  for (const cand of candidates) {
    if (fs.existsSync(cand)) {
      return require(cand);
    }
  }
  return require('exceljs');
}
function loadLosslessOoxmlWriter() {
  const candidates = [
    process.resourcesPath ? path.join(process.resourcesPath, 'xiahua', 'scripts', 'ooxml-lossless-writer.cjs') : '',
    path.resolve(__dirname, '..', '..', 'xiahua', 'scripts', 'ooxml-lossless-writer.cjs'),
  ].filter(Boolean);
  for (const cand of candidates) {
    if (fs.existsSync(cand)) {
      return require(cand);
    }
  }
  throw new Error('未找到 ooxml-lossless-writer.cjs 模块');
}

const ExcelJS = loadExcelJS();
const { applyLosslessOoxmlPatch } = loadLosslessOoxmlWriter();

const SUPPORTED_EXTS = new Set(['.xlsx', '.xlsm', '.csv', '.tsv']);
const MAX_BACKUPS_PER_FILE = 15;

// Univer @univerjs/core 枚举常量（与 v1.6.3 typedef.d.ts 严格一致）
const CELL_TYPE = { STRING: 1, NUMBER: 2, BOOLEAN: 3, FORCE_STRING: 4 };
const BOOL_NUM = { FALSE: 0, TRUE: 1 };
const H_ALIGN = { LEFT: 1, CENTER: 2, RIGHT: 3, JUSTIFIED: 4, DISTRIBUTED: 6 };
const V_ALIGN = { TOP: 1, MIDDLE: 2, BOTTOM: 3 };
const WRAP_STRATEGY = { OVERFLOW: 1, CLIP: 2, WRAP: 3 };

function normalizeArgbToHex(argb) {
  if (!argb || typeof argb !== 'string') return null;
  const clean = argb.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{8}$/.test(clean)) {
    const alpha = parseInt(clean.slice(0, 2), 16);
    if (alpha === 0) return null;
    return `#${clean.slice(2).toUpperCase()}`;
  }
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return `#${clean.toUpperCase()}`;
  }
  return null;
}

function normalizeHexToArgb(rgb) {
  if (!rgb || typeof rgb !== 'string') return null;
  const trimmed = rgb.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
    return `FF${trimmed.slice(1).toUpperCase()}`;
  }
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const [r, g, b] = trimmed.slice(1).split('');
    return `FF${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  const m = trimmed.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (m) {
    const hex = [m[1], m[2], m[3]]
      .map((n) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase();
    return `FF${hex}`;
  }
  return null;
}

function parseA1Range(rangeStr) {
  const parts = String(rangeStr || '').split(':');
  if (parts.length !== 2) return null;
  const parseRef = (ref) => {
    const m = ref.trim().match(/^\$?([A-Za-z]+)\$?(\d+)$/);
    if (!m) return null;
    let col = 0;
    const letters = m[1].toUpperCase();
    for (let i = 0; i < letters.length; i += 1) {
      col = col * 26 + (letters.charCodeAt(i) - 64);
    }
    return { row: parseInt(m[2], 10) - 1, col: col - 1 };
  };
  const start = parseRef(parts[0]);
  const end = parseRef(parts[1]);
  if (!start || !end) return null;
  return {
    startRow: Math.min(start.row, end.row),
    endRow: Math.max(start.row, end.row),
    startColumn: Math.min(start.col, end.col),
    endColumn: Math.max(start.col, end.col),
  };
}

function colIndexToLetter(index) {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

// ─── RFC-4180 CSV / TSV ──────────────────────────────────────────────────────

function parseDelimitedText(text, delimiter) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let i = 0;
  const len = text.length;

  while (i < len) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < len && text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      field += ch;
      i += 1;
      continue;
    }

    if (ch === '"' && field.length === 0) {
      inQuotes = true;
      i += 1;
      continue;
    }
    if (ch === delimiter) {
      row.push(field);
      field = '';
      i += 1;
      continue;
    }
    if (ch === '\r') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i += i + 1 < len && text[i + 1] === '\n' ? 2 : 1;
      continue;
    }
    if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i += 1;
      continue;
    }
    field += ch;
    i += 1;
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function serializeDelimitedRows(rows, delimiter) {
  const needsQuote = (val) =>
    val.includes(delimiter) || val.includes('"') || val.includes('\n') || val.includes('\r');
  return rows
    .map((r) =>
      r
        .map((cell) => {
          const str = cell == null ? '' : String(cell);
          return needsQuote(str) ? `"${str.replace(/"/g, '""')}"` : str;
        })
        .join(delimiter),
    )
    .join('\r\n');
}

function readCsvToWorkbookData(filePath, ext) {
  const rawBuf = fs.readFileSync(filePath);
  const hasBom = rawBuf.length >= 3 && rawBuf[0] === 0xef && rawBuf[1] === 0xbb && rawBuf[2] === 0xbf;
  const text = (hasBom ? rawBuf.slice(3) : rawBuf).toString('utf8');
  const delimiter = ext === '.tsv' ? '\t' : ',';
  const rows = parseDelimitedText(text, delimiter);

  const cellData = {};
  let maxCol = 0;
  for (let r = 0; r < rows.length; r += 1) {
    const rowVals = rows[r];
    if (rowVals.length > maxCol) maxCol = rowVals.length;
    const rowObj = {};
    let hasCell = false;
    for (let c = 0; c < rowVals.length; c += 1) {
      const val = rowVals[c];
      if (val === '') continue;
      hasCell = true;
      if (/^-?\d+(\.\d+)?$/.test(val) && !/^0\d+/.test(val) && Math.abs(Number(val)) < 1e15) {
        rowObj[c] = { v: Number(val), t: CELL_TYPE.NUMBER };
      } else {
        rowObj[c] = { v: val, t: CELL_TYPE.STRING };
      }
    }
    if (hasCell) cellData[r] = rowObj;
  }

  const baseName = path.basename(filePath, ext) || 'Sheet1';
  const sheetId = 'sheet-01';
  const unitId = `xh-wb-${crypto.createHash('sha1').update(filePath).digest('hex').slice(0, 12)}`;

  return {
    id: unitId,
    name: path.basename(filePath),
    appVersion: '0.1.0',
    locale: 'zhCN',
    styles: {},
    sheetOrder: [sheetId],
    custom: { hasBom, delimiter },
    sheets: {
      [sheetId]: {
        id: sheetId,
        name: baseName.slice(0, 31),
        hidden: BOOL_NUM.FALSE,
        rowCount: Math.max(rows.length + 50, 100),
        columnCount: Math.max(maxCol + 12, 26),
        defaultColumnWidth: 112,
        defaultRowHeight: 24,
        showGridlines: BOOL_NUM.TRUE,
        freeze: { xSplit: 0, ySplit: 0, startRow: 0, startColumn: 0 },
        mergeData: [],
        rowData: {},
        columnData: {},
        cellData,
      },
    },
  };
}

// ─── ExcelJS <-> Univer IWorkbookData ────────────────────────────────────────

function extractExcelStyle(cell) {
  const style = {};
  const font = cell.font;
  if (font) {
    if (font.name) style.ff = font.name;
    if (typeof font.size === 'number' && font.size > 0) style.fs = font.size;
    if (font.bold) style.bl = BOOL_NUM.TRUE;
    if (font.italic) style.it = BOOL_NUM.TRUE;
    if (font.underline) style.ul = { s: BOOL_NUM.TRUE };
    if (font.strike) style.st = { s: BOOL_NUM.TRUE };
    const fg = normalizeArgbToHex(font.color?.argb);
    if (fg) style.cl = { rgb: fg };
  }

  const fill = cell.fill;
  if (fill && fill.type === 'pattern' && fill.pattern !== 'none') {
    const bg = normalizeArgbToHex(fill.fgColor?.argb);
    if (bg) style.bg = { rgb: bg };
  }

  const align = cell.alignment;
  if (align) {
    if (align.horizontal === 'left') style.ht = H_ALIGN.LEFT;
    else if (align.horizontal === 'center') style.ht = H_ALIGN.CENTER;
    else if (align.horizontal === 'right') style.ht = H_ALIGN.RIGHT;
    else if (align.horizontal === 'justify') style.ht = H_ALIGN.JUSTIFIED;
    else if (align.horizontal === 'distributed') style.ht = H_ALIGN.DISTRIBUTED;

    if (align.vertical === 'top') style.vt = V_ALIGN.TOP;
    else if (align.vertical === 'middle') style.vt = V_ALIGN.MIDDLE;
    else if (align.vertical === 'bottom') style.vt = V_ALIGN.BOTTOM;

    if (align.wrapText) style.tb = WRAP_STRATEGY.WRAP;
  }

  if (typeof cell.numFmt === 'string' && cell.numFmt && cell.numFmt !== 'General') {
    style.n = { pattern: cell.numFmt };
  }

  return Object.keys(style).length > 0 ? style : null;
}

function extractExcelCellValue(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return null;
    return { v: raw, t: CELL_TYPE.NUMBER };
  }
  if (typeof raw === 'boolean') {
    return { v: raw ? 1 : 0, t: CELL_TYPE.BOOLEAN };
  }
  if (typeof raw === 'string') {
    return { v: raw, t: CELL_TYPE.STRING };
  }
  if (raw instanceof Date) {
    return { v: raw.toISOString().replace('T', ' ').slice(0, 19), t: CELL_TYPE.STRING };
  }
  if (typeof raw === 'object') {
    if (Array.isArray(raw.richText)) {
      const joined = raw.richText.map((part) => part?.text || '').join('');
      return { v: joined, t: CELL_TYPE.STRING };
    }
    if (typeof raw.formula === 'string' || typeof raw.sharedFormula === 'string') {
      const f = raw.formula ? (raw.formula.startsWith('=') ? raw.formula : `=${raw.formula}`) : undefined;
      const res = raw.result;
      const out = {};
      if (f) out.f = f;
      if (typeof res === 'number' && Number.isFinite(res)) {
        out.v = res;
        out.t = CELL_TYPE.NUMBER;
      } else if (typeof res === 'boolean') {
        out.v = res ? 1 : 0;
        out.t = CELL_TYPE.BOOLEAN;
      } else if (res !== undefined && res !== null && typeof res !== 'object') {
        out.v = String(res);
        out.t = CELL_TYPE.STRING;
      }
      return Object.keys(out).length > 0 ? out : null;
    }
    if (typeof raw.text === 'string') {
      return { v: raw.text, t: CELL_TYPE.STRING };
    }
    if (raw.error) {
      return { v: String(raw.error), t: CELL_TYPE.STRING };
    }
  }
  return { v: String(raw), t: CELL_TYPE.STRING };
}

async function readXlsxToWorkbookData(filePath) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(filePath);

  const styles = {};
  const styleKeyToId = new Map();
  let styleSeq = 0;

  const internStyle = (styleObj) => {
    if (!styleObj) return undefined;
    const key = JSON.stringify(styleObj);
    let id = styleKeyToId.get(key);
    if (!id) {
      styleSeq += 1;
      id = `st_${styleSeq}`;
      styleKeyToId.set(key, id);
      styles[id] = styleObj;
    }
    return id;
  };

  const sheetOrder = [];
  const sheets = {};

  wb.worksheets.forEach((ws, idx) => {
    const sheetId = `sheet_${idx + 1}`;
    sheetOrder.push(sheetId);

    const cellData = {};
    const rowData = {};
    const columnData = {};
    let maxRow = Math.max(ws.rowCount || 0, 1);
    let maxCol = Math.max(ws.columnCount || 0, 1);

    // 列宽
    for (let c = 1; c <= maxCol; c += 1) {
      const col = ws.getColumn(c);
      if (!col) continue;
      const colEntry = {};
      if (typeof col.width === 'number' && col.width > 0) {
        colEntry.w = Math.max(36, Math.min(600, Math.round(col.width * 7.5 + 8)));
      }
      if (col.hidden) colEntry.hd = BOOL_NUM.TRUE;
      if (Object.keys(colEntry).length > 0) {
        columnData[c - 1] = colEntry;
      }
    }

    // 行高与单元格
    ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      const rIdx = rowNumber - 1;
      if (rowNumber > maxRow) maxRow = rowNumber;
      const rowEntry = {};
      if (typeof row.height === 'number' && row.height > 0) {
        rowEntry.h = Math.max(16, Math.min(400, Math.round(row.height * 1.333)));
      }
      if (row.hidden) rowEntry.hd = BOOL_NUM.TRUE;
      if (Object.keys(rowEntry).length > 0) {
        rowData[rIdx] = rowEntry;
      }

      const rowCells = {};
      let rowHasCells = false;
      row.eachCell({ includeEmpty: false }, (cell, colNumber) => {
        if (colNumber > maxCol) maxCol = colNumber;
        // 跳过合并区域的非左上角从属单元格，避免 Univer 重复写入
        if (cell.isMerged && cell.master && cell.master.address !== cell.address) {
          return;
        }
        const valObj = extractExcelCellValue(cell.value);
        const styleId = internStyle(extractExcelStyle(cell));
        if (!valObj && !styleId) return;
        const entry = valObj ? { ...valObj } : {};
        if (styleId) entry.s = styleId;
        rowCells[colNumber - 1] = entry;
        rowHasCells = true;
      });
      if (rowHasCells) {
        cellData[rIdx] = rowCells;
      }
    });

    // 合并单元格
    const mergeData = [];
    const mergeMap = ws._merges || {};
    for (const rangeStr of Object.keys(mergeMap)) {
      const modelRange = mergeMap[rangeStr]?.model;
      if (modelRange && typeof modelRange.top === 'number') {
        mergeData.push({
          startRow: modelRange.top - 1,
          endRow: modelRange.bottom - 1,
          startColumn: modelRange.left - 1,
          endColumn: modelRange.right - 1,
        });
      } else {
        const parsed = parseA1Range(rangeStr);
        if (parsed) mergeData.push(parsed);
      }
    }

    // 冻结窗格
    const view = Array.isArray(ws.views) && ws.views.length > 0 ? ws.views[0] : null;
    const xSplit = view && view.state === 'frozen' && typeof view.xSplit === 'number' ? view.xSplit : 0;
    const ySplit = view && view.state === 'frozen' && typeof view.ySplit === 'number' ? view.ySplit : 0;
    const showGridLines = view && view.showGridLines === false ? BOOL_NUM.FALSE : BOOL_NUM.TRUE;

    sheets[sheetId] = {
      id: sheetId,
      name: ws.name || `Sheet${idx + 1}`,
      hidden: ws.state === 'hidden' || ws.state === 'veryHidden' ? BOOL_NUM.TRUE : BOOL_NUM.FALSE,
      rowCount: Math.max(maxRow + 50, 100),
      columnCount: Math.max(maxCol + 12, 26),
      defaultColumnWidth: 96,
      defaultRowHeight: 24,
      showGridlines: showGridLines,
      freeze: { xSplit, ySplit, startRow: ySplit, startColumn: xSplit },
      mergeData,
      rowData,
      columnData,
      cellData,
    };
  });

  if (sheetOrder.length === 0) {
    const sheetId = 'sheet_1';
    sheetOrder.push(sheetId);
    sheets[sheetId] = {
      id: sheetId,
      name: 'Sheet1',
      hidden: BOOL_NUM.FALSE,
      rowCount: 100,
      columnCount: 26,
      defaultColumnWidth: 96,
      defaultRowHeight: 24,
      showGridlines: BOOL_NUM.TRUE,
      freeze: { xSplit: 0, ySplit: 0, startRow: 0, startColumn: 0 },
      mergeData: [],
      rowData: {},
      columnData: {},
      cellData: {},
    };
  }

  const unitId = `xh-wb-${crypto.createHash('sha1').update(filePath).digest('hex').slice(0, 12)}`;
  return {
    id: unitId,
    name: path.basename(filePath),
    appVersion: '0.1.0',
    locale: 'zhCN',
    styles,
    sheetOrder,
    sheets,
  };
}

function resolveUniverCellStyle(cell, stylesMap) {
  if (!cell || !cell.s) return null;
  if (typeof cell.s === 'string') return stylesMap?.[cell.s] || null;
  if (typeof cell.s === 'object') return cell.s;
  return null;
}

function resolveUniverCellPlainValue(cell) {
  if (!cell) return null;
  if (typeof cell.f === 'string' && cell.f.trim()) {
    const formula = cell.f.trim().replace(/^=/, '');
    const out = { formula };
    if (cell.v !== undefined && cell.v !== null) {
      out.result = cell.t === CELL_TYPE.BOOLEAN ? Boolean(cell.v) : cell.v;
    }
    return out;
  }
  if (cell.p?.body?.dataStream) {
    const txt = String(cell.p.body.dataStream).replace(/\r\n$/, '').replace(/\r$/, '');
    return txt;
  }
  if (cell.v === undefined || cell.v === null) return null;
  if (cell.t === CELL_TYPE.BOOLEAN) return Boolean(cell.v);
  return cell.v;
}

function applyUniverStyleToExcelCell(excelCell, style) {
  if (!style || typeof style !== 'object') return;
  const font = {};
  if (style.ff) font.name = style.ff;
  if (typeof style.fs === 'number' && style.fs > 0) font.size = style.fs;
  if (style.bl === BOOL_NUM.TRUE) font.bold = true;
  if (style.it === BOOL_NUM.TRUE) font.italic = true;
  if (style.ul?.s === BOOL_NUM.TRUE) font.underline = true;
  if (style.st?.s === BOOL_NUM.TRUE) font.strike = true;
  const fgArgb = normalizeHexToArgb(style.cl?.rgb);
  if (fgArgb) font.color = { argb: fgArgb };
  if (Object.keys(font).length > 0) excelCell.font = font;

  const bgArgb = normalizeHexToArgb(style.bg?.rgb);
  if (bgArgb) {
    excelCell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: bgArgb },
    };
  }

  const align = {};
  if (style.ht === H_ALIGN.LEFT) align.horizontal = 'left';
  else if (style.ht === H_ALIGN.CENTER) align.horizontal = 'center';
  else if (style.ht === H_ALIGN.RIGHT) align.horizontal = 'right';
  else if (style.ht === H_ALIGN.JUSTIFIED) align.horizontal = 'justify';
  else if (style.ht === H_ALIGN.DISTRIBUTED) align.horizontal = 'distributed';

  if (style.vt === V_ALIGN.TOP) align.vertical = 'top';
  else if (style.vt === V_ALIGN.MIDDLE) align.vertical = 'middle';
  else if (style.vt === V_ALIGN.BOTTOM) align.vertical = 'bottom';

  if (style.tb === WRAP_STRATEGY.WRAP) align.wrapText = true;
  if (Object.keys(align).length > 0) excelCell.alignment = align;

  if (style.n?.pattern) excelCell.numFmt = style.n.pattern;
}

function normalizeComparableUniverCell(cell) {
  const raw = resolveUniverCellPlainValue(cell);
  if (raw === null || raw === undefined || raw === '') {
    return { kind: 'empty', key: '', value: null };
  }
  if (typeof raw === 'object' && typeof raw.formula === 'string') {
    const cleanFormula = raw.formula.trim().replace(/^=/, '');
    return {
      kind: 'formula',
      key: cleanFormula,
      value: {
        formula: cleanFormula,
        ...(raw.result !== undefined ? { result: raw.result } : {}),
      },
    };
  }
  if (typeof raw === 'boolean') {
    return { kind: 'bool', key: raw ? '1' : '0', value: raw };
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return { kind: 'num', key: String(raw), value: raw };
  }
  if (cell?.t === CELL_TYPE.NUMBER && typeof raw === 'string' && /^-?\d+(\.\d+)?$/.test(raw.trim())) {
    const n = Number(raw.trim());
    if (Number.isFinite(n)) {
      return { kind: 'num', key: String(n), value: n };
    }
  }
  const str = String(raw);
  if (str === '') return { kind: 'empty', key: '', value: null };
  return { kind: 'str', key: str, value: str };
}

function comparableCellsEqual(a, b) {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'empty') return true;
  return a.key === b.key;
}

function mergeSignature(mergeData) {
  if (!Array.isArray(mergeData) || mergeData.length === 0) return '';
  return mergeData
    .map((m) => `${m.startRow}:${m.startColumn}:${m.endRow}:${m.endColumn}`)
    .sort()
    .join('|');
}

/**
 * 对比磁盘基线与 Univer 当前工作簿状态：
 * - 若工作表结构（Sheet 名称集合与合并单元格布局）未变，仅收集真正修改的单元格与行高，执行 100% 无损 OOXML ZIP+XML 外科手术回写；
 * - 若新建/删除/重命名了工作表或改动了合并区域：.xlsm 拒绝结构性破坏以保护 VBA 宏，.xlsx 走完整重序列化兜底。
 */
async function writeWorkbookDataLosslessOrFallback(workbookData, sourcePath, outputPath, ext) {
  if (!sourcePath || !fs.existsSync(sourcePath)) {
    await writeWorkbookDataToXlsx(workbookData, outputPath);
    return { mode: 'full-create' };
  }

  const baseline = await readXlsxToWorkbookData(sourcePath);
  const baseOrder = baseline.sheetOrder || Object.keys(baseline.sheets || {});
  const curOrder = Array.isArray(workbookData?.sheetOrder) && workbookData.sheetOrder.length > 0
    ? workbookData.sheetOrder
    : Object.keys(workbookData?.sheets || {});

  const baseSheets = baseOrder.map((id) => baseline.sheets?.[id]).filter(Boolean);
  const curSheets = curOrder.map((id) => workbookData?.sheets?.[id]).filter(Boolean);

  const sameTopology =
    baseSheets.length === curSheets.length &&
    baseSheets.every((bs, i) => {
      const cs = curSheets[i];
      return cs && String(bs.name || '').trim() === String(cs.name || '').trim()
        && mergeSignature(bs.mergeData) === mergeSignature(cs.mergeData);
    });

  if (!sameTopology) {
    if (ext === '.xlsm') {
      throw new Error('当前为含宏工作簿 (.xlsm)，为无损保护 VBA 宏与扩展元数据，暂不支持在内置工作台增删重命名 Sheet 页签或修改合并单元格结构。');
    }
    await writeWorkbookDataToXlsx(workbookData, outputPath);
    return { mode: 'full-structural-fallback' };
  }

  const sheetPlans = [];
  let totalChangedCells = 0;

  for (let i = 0; i < baseSheets.length; i++) {
    const bs = baseSheets[i];
    const cs = curSheets[i];
    const bCells = bs.cellData || {};
    const cCells = cs.cellData || {};
    const rowSet = new Set([...Object.keys(bCells), ...Object.keys(cCells)]);
    const cellUpdates = [];

    const sortedRows = Array.from(rowSet)
      .map(Number)
      .filter((n) => Number.isInteger(n) && n >= 0)
      .sort((a, b) => a - b);

    for (const rIdx of sortedRows) {
      const bRow = bCells[rIdx] || {};
      const cRow = cCells[rIdx] || {};
      const colSet = new Set([...Object.keys(bRow), ...Object.keys(cRow)]);
      const sortedCols = Array.from(colSet)
        .map(Number)
        .filter((n) => Number.isInteger(n) && n >= 0)
        .sort((a, b) => a - b);

      for (const cIdx of sortedCols) {
        const bNorm = normalizeComparableUniverCell(bRow[cIdx]);
        const cNorm = normalizeComparableUniverCell(cRow[cIdx]);
        if (!comparableCellsEqual(bNorm, cNorm)) {
          cellUpdates.push({
            row: rIdx + 1,
            col: cIdx + 1,
            value: cNorm.value,
          });
        }
      }
    }

    // 仅同步用户显式拖拽调整过的行高（刻意忽略 hd 隐藏行状态，确保「只看自己」视图筛选绝不会把隐藏行写死进磁盘）
    const rowHeights = [];
    const bRowsMeta = bs.rowData || {};
    const cRowsMeta = cs.rowData || {};
    for (const [rStr, cMeta] of Object.entries(cRowsMeta)) {
      const rIdx = Number(rStr);
      if (!Number.isInteger(rIdx) || rIdx < 0 || !cMeta || typeof cMeta.h !== 'number') continue;
      const bH = bRowsMeta[rIdx]?.h;
      if (typeof bH === 'number' ? Math.abs(cMeta.h - bH) >= 2 : cMeta.h !== (cs.defaultRowHeight || 24)) {
        const heightPt = Math.max(12, Math.round((cMeta.h / 1.333) * 10) / 10);
        rowHeights.push({ row: rIdx + 1, heightPt });
      }
    }

    if (cellUpdates.length > 0 || rowHeights.length > 0) {
      totalChangedCells += cellUpdates.length;
      sheetPlans.push({
        sheetName: bs.name,
        cellUpdates,
        rowHeights,
      });
    }
  }

  if (sheetPlans.length === 0) {
    fs.copyFileSync(sourcePath, outputPath);
    return { mode: 'noop-copy', changedCells: 0 };
  }

  applyLosslessOoxmlPatch(sourcePath, outputPath, sheetPlans);
  return { mode: 'lossless-ooxml-patch', changedCells: totalChangedCells };
}

async function writeWorkbookDataToXlsx(workbookData, outputPath) {
  const wb = new ExcelJS.Workbook();
  const stylesMap = workbookData?.styles || {};
  const sheetOrder = Array.isArray(workbookData?.sheetOrder) && workbookData.sheetOrder.length > 0
    ? workbookData.sheetOrder
    : Object.keys(workbookData?.sheets || {});

  for (const sheetId of sheetOrder) {
    const sheet = workbookData?.sheets?.[sheetId];
    if (!sheet) continue;
    const sheetName = String(sheet.name || sheetId).slice(0, 31);
    const ws = wb.addWorksheet(sheetName, {
      state: sheet.hidden === BOOL_NUM.TRUE ? 'hidden' : 'visible',
      views: [
        sheet.freeze && (sheet.freeze.xSplit > 0 || sheet.freeze.ySplit > 0)
          ? {
              state: 'frozen',
              xSplit: sheet.freeze.xSplit || 0,
              ySplit: sheet.freeze.ySplit || 0,
              showGridLines: sheet.showGridlines !== BOOL_NUM.FALSE,
            }
          : { showGridLines: sheet.showGridlines !== BOOL_NUM.FALSE },
      ],
    });

    // 列宽
    if (sheet.columnData && typeof sheet.columnData === 'object') {
      for (const [colIdxStr, colInfo] of Object.entries(sheet.columnData)) {
        const colNum = Number(colIdxStr) + 1;
        if (!Number.isInteger(colNum) || colNum <= 0 || !colInfo) continue;
        const col = ws.getColumn(colNum);
        if (typeof colInfo.w === 'number' && colInfo.w > 0) {
          col.width = Math.max(4, Math.round(((colInfo.w - 8) / 7.5) * 10) / 10);
        }
        if (colInfo.hd === BOOL_NUM.TRUE) col.hidden = true;
      }
    }

    // 单元格值与样式
    const cellData = sheet.cellData || {};
    const rowIndices = Object.keys(cellData)
      .map(Number)
      .filter((n) => Number.isInteger(n) && n >= 0)
      .sort((a, b) => a - b);

    for (const rIdx of rowIndices) {
      const rowMap = cellData[rIdx];
      if (!rowMap || typeof rowMap !== 'object') continue;
      const excelRow = ws.getRow(rIdx + 1);
      for (const [cIdxStr, cell] of Object.entries(rowMap)) {
        const cIdx = Number(cIdxStr);
        if (!Number.isInteger(cIdx) || cIdx < 0 || !cell) continue;
        const val = resolveUniverCellPlainValue(cell);
        const style = resolveUniverCellStyle(cell, stylesMap);
        if (val === null && !style) continue;
        const excelCell = excelRow.getCell(cIdx + 1);
        if (val !== null) excelCell.value = val;
        if (style) applyUniverStyleToExcelCell(excelCell, style);
      }
    }

    // 行高
    if (sheet.rowData && typeof sheet.rowData === 'object') {
      for (const [rIdxStr, rowInfo] of Object.entries(sheet.rowData)) {
        const rowNum = Number(rIdxStr) + 1;
        if (!Number.isInteger(rowNum) || rowNum <= 0 || !rowInfo) continue;
        const excelRow = ws.getRow(rowNum);
        if (typeof rowInfo.h === 'number' && rowInfo.h > 0) {
          excelRow.height = Math.max(12, Math.round((rowInfo.h / 1.333) * 10) / 10);
        }
        if (rowInfo.hd === BOOL_NUM.TRUE) excelRow.hidden = true;
      }
    }

    // 合并单元格
    if (Array.isArray(sheet.mergeData)) {
      for (const m of sheet.mergeData) {
        if (
          m &&
          Number.isInteger(m.startRow) &&
          Number.isInteger(m.endRow) &&
          Number.isInteger(m.startColumn) &&
          Number.isInteger(m.endColumn)
        ) {
          try {
            ws.mergeCells(m.startRow + 1, m.startColumn + 1, m.endRow + 1, m.endColumn + 1);
          } catch {
            // 忽略冲突合并区
          }
        }
      }
    }
  }

  await wb.xlsx.writeFile(outputPath);
}

function writeWorkbookDataToCsv(workbookData, outputPath, ext, originalFilePath) {
  const sheetOrder = Array.isArray(workbookData?.sheetOrder) && workbookData.sheetOrder.length > 0
    ? workbookData.sheetOrder
    : Object.keys(workbookData?.sheets || {});
  const sheet = workbookData?.sheets?.[sheetOrder[0]];
  const cellData = sheet?.cellData || {};

  let maxRow = -1;
  let maxCol = -1;
  for (const [rStr, rowMap] of Object.entries(cellData)) {
    const r = Number(rStr);
    if (!Number.isInteger(r) || r < 0 || !rowMap) continue;
    for (const [cStr, cell] of Object.entries(rowMap)) {
      const c = Number(cStr);
      if (!Number.isInteger(c) || c < 0) continue;
      const val = resolveUniverCellPlainValue(cell);
      if (val !== null && val !== '') {
        if (r > maxRow) maxRow = r;
        if (c > maxCol) maxCol = c;
      }
    }
  }

  const rows = [];
  for (let r = 0; r <= maxRow; r += 1) {
    const rowArr = [];
    const rowMap = cellData[r] || {};
    for (let c = 0; c <= maxCol; c += 1) {
      const val = resolveUniverCellPlainValue(rowMap[c]);
      if (val && typeof val === 'object' && 'result' in val) {
        rowArr.push(val.result == null ? '' : String(val.result));
      } else {
        rowArr.push(val == null ? '' : String(val));
      }
    }
    rows.push(rowArr);
  }

  const delimiter = ext === '.tsv' ? '\t' : ',';
  const body = serializeDelimitedRows(rows, delimiter);

  let preserveBom = Boolean(workbookData?.custom?.hasBom);
  if (!preserveBom && originalFilePath && fs.existsSync(originalFilePath)) {
    try {
      const fd = fs.openSync(originalFilePath, 'r');
      const head = Buffer.alloc(3);
      const readBytes = fs.readSync(fd, head, 0, 3, 0);
      fs.closeSync(fd);
      preserveBom = readBytes === 3 && head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf;
    } catch {
      // ignore
    }
  }

  const buf = preserveBom
    ? Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(body, 'utf8')])
    : Buffer.from(body, 'utf8');
  fs.writeFileSync(outputPath, buf);
}

// ─── 快照备份 & 写后完整性校验（表格数据安全唯一闸门） ────────────────────────

function createBackupSnapshot(filePath, { backupsDir, dshHome } = {}) {
  if (!fs.existsSync(filePath)) return null;
  const resolvedBackupDir = backupsDir || (dshHome ? path.join(dshHome, 'xiahua-table-backups') : '');
  if (!resolvedBackupDir) return null;
  fs.mkdirSync(resolvedBackupDir, { recursive: true });

  const ext = path.extname(filePath);
  const base = path.basename(filePath, ext).replace(/[^\w\u4e00-\u9fa5.-]/g, '_').slice(0, 64);
  const hash = crypto.createHash('sha1').update(filePath.toLowerCase()).digest('hex').slice(0, 8);
  const prefix = `${base}-${hash}-`;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupPath = path.join(resolvedBackupDir, `${prefix}${stamp}${ext}`);
  fs.copyFileSync(filePath, backupPath);

  // 自动清理超过上限的旧快照
  try {
    const siblings = fs
      .readdirSync(resolvedBackupDir)
      .filter((name) => name.startsWith(prefix) && name.endsWith(ext))
      .sort();
    while (siblings.length > MAX_BACKUPS_PER_FILE) {
      const oldest = siblings.shift();
      if (oldest) fs.rmSync(path.join(resolvedBackupDir, oldest), { force: true });
    }
  } catch {
    // 清理旧快照失败不影响主保存流程
  }

  return backupPath;
}

async function verifyWrittenFile(tempPath, ext) {
  const st = fs.statSync(tempPath);
  if (st.size === 0 && (ext === '.xlsx' || ext === '.xlsm')) {
    throw new Error('写后完整性校验失败：生成的工作簿文件为空');
  }
  if (ext === '.xlsx' || ext === '.xlsm') {
    const probe = new ExcelJS.Workbook();
    await probe.xlsx.readFile(tempPath);
    if (!probe.worksheets || probe.worksheets.length === 0) {
      throw new Error('写后完整性校验失败：无法解析出任何工作表');
    }
  } else {
    const raw = fs.readFileSync(tempPath, 'utf8');
    parseDelimitedText(raw, ext === '.tsv' ? '\t' : ',');
  }
}

// ─── 对外导出的统一网关方法 ──────────────────────────────────────────────────

async function readTableFile(targetPath) {
  const filePath = path.resolve(String(targetPath || '').trim());
  if (!filePath || !fs.existsSync(filePath)) {
    throw new Error(`找不到表格文件：${targetPath}`);
  }
  const st = fs.statSync(filePath);
  if (!st.isFile()) {
    throw new Error(`目标路径不是有效文件：${filePath}`);
  }
  const ext = path.extname(filePath).toLowerCase();
  if (!SUPPORTED_EXTS.has(ext)) {
    throw new Error(`暂不支持该表格格式（${ext || '无后缀'}），仅支持 .xlsx / .xlsm / .csv / .tsv`);
  }

  const startedAt = Date.now();
  const workbookData = ext === '.csv' || ext === '.tsv'
    ? readCsvToWorkbookData(filePath, ext)
    : await readXlsxToWorkbookData(filePath);

  return {
    filePath,
    fileName: path.basename(filePath),
    ext: ext.replace(/^\./, '').toUpperCase(),
    mtimeMs: st.mtimeMs,
    size: st.size,
    loadMs: Date.now() - startedAt,
    warning: '',
    workbookData,
  };
}

async function saveTableFile(targetPath, workbookData, { backupsDir, dshHome } = {}) {
  const filePath = path.resolve(String(targetPath || '').trim());
  if (!filePath) throw new Error('保存失败：缺少目标文件路径');
  const ext = path.extname(filePath).toLowerCase();
  if (!SUPPORTED_EXTS.has(ext)) {
    throw new Error(`不支持保存为 ${ext} 格式`);
  }

  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });

  // 1. 修改前自动快照备份
  const backupPath = createBackupSnapshot(filePath, { backupsDir, dshHome });

  // 2. 同目录临时文件写入
  const tempPath = path.join(dir, `.xiahua-save-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}${ext}`);
  try {
    if (ext === '.csv' || ext === '.tsv') {
      writeWorkbookDataToCsv(workbookData, tempPath, ext, filePath);
    } else {
      await writeWorkbookDataLosslessOrFallback(workbookData, filePath, tempPath, ext);
    }

    // 3. 写后完整性校验
    await verifyWrittenFile(tempPath, ext);

    // 4. 原子替换目标文件
    try {
      fs.renameSync(tempPath, filePath);
    } catch (renameErr) {
      if (renameErr && (renameErr.code === 'EPERM' || renameErr.code === 'EBUSY')) {
        throw new Error('目标表格正被 Excel 或其他程序占用，请先关闭后重试保存');
      }
      // 某些卷上覆盖重命名需 copy + unlink 兜底
      fs.copyFileSync(tempPath, filePath);
      fs.rmSync(tempPath, { force: true });
    }
  } catch (err) {
    try {
      if (fs.existsSync(tempPath)) fs.rmSync(tempPath, { force: true });
    } catch {
      // ignore cleanup error
    }
    throw err;
  }

  const st = fs.statSync(filePath);
  return {
    filePath,
    fileName: path.basename(filePath),
    mtimeMs: st.mtimeMs,
    size: st.size,
    backupPath,
    savedAt: Date.now(),
  };
}

module.exports = {
  SUPPORTED_EXTS,
  colIndexToLetter,
  readTableFile,
  saveTableFile,
};
