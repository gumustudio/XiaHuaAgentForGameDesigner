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
const { isDeepStrictEqual } = require('node:util');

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

function loadTableConcurrency() {
  const candidates = [
    process.resourcesPath ? path.join(process.resourcesPath, 'xiahua', 'scripts', 'table-concurrency.cjs') : '',
    path.resolve(__dirname, '..', '..', 'xiahua', 'scripts', 'table-concurrency.cjs'),
  ].filter(Boolean);
  for (const cand of candidates) {
    if (fs.existsSync(cand)) {
      return require(cand);
    }
  }
  throw new Error('未找到 table-concurrency.cjs 模块');
}

const { withTableWriteMutex, fileRevision, assertFileRevision, readTableText } = loadTableConcurrency();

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
  const raw = readTableText(filePath);
  const hasBom = raw.startsWith('\uFEFF');
  const text = hasBom ? raw.slice(1) : raw;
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
    locale: 'zh-CN',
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
    locale: 'zh-CN',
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

function formatComparableDisplay(norm) {
  if (!norm || norm.kind === 'empty') return '（空）';
  if (norm.kind === 'formula') return `=${norm.key}`;
  return String(norm.key);
}

function getOrderedSheets(wbData) {
  const order = Array.isArray(wbData?.sheetOrder) && wbData.sheetOrder.length > 0
    ? wbData.sheetOrder
    : Object.keys(wbData?.sheets || {});
  return order.map((id) => wbData?.sheets?.[id]).filter(Boolean);
}

/**
 * 提取从 baseWb 到 curWb 的精确单元格与行高增量变更计划（支持三方合并与冲突定位）。
 */
function extractWorkbookDelta(baseWb, curWb, { checkFormat = false } = {}) {
  const baseSheets = getOrderedSheets(baseWb);
  const curSheets = getOrderedSheets(curWb);

  const sameTopology =
    baseSheets.length === curSheets.length &&
    baseSheets.every((bs, i) => {
      const cs = curSheets[i];
      return cs
        && String(bs.name || '').trim() === String(cs.name || '').trim()
        && mergeSignature(bs.mergeData) === mergeSignature(cs.mergeData);
    });

  if (!sameTopology) {
    return {
      sameTopology: false,
      sheetPlans: [],
      cellMap: new Map(),
      totalChangedCells: 0,
      changedSheets: [],
      sampleRefs: [],
    };
  }

  const sheetPlans = [];
  const cellMap = new Map();
  let totalChangedCells = 0;
  const changedSheets = [];
  const sampleRefs = [];
  // 样式表中相同编号的内容也可能被改动，每个共享编号只做一次深比较。
  const checkedStyles = new Set();

  for (let i = 0; i < baseSheets.length; i += 1) {
    const bs = baseSheets[i];
    const cs = curSheets[i];
    const sheetName = String(bs.name || `Sheet${i + 1}`);
    if (checkFormat) {
      // 只看自己产生的行隐藏不参与持久化。未支持的格式修改不能被标为已保存。
      const widths = sheet => Object.entries(sheet.columnData || {})
        .filter(([, info]) => info?.w != null)
        .map(([id, info]) => [id, info.w]);
      if (JSON.stringify(widths(bs)) !== JSON.stringify(widths(cs))) {
        throw new Error('暂不支持局部保存列宽，请先撤销列宽调整再保存。');
      }
    }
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
        const styleId = bRow[cIdx]?.s;
        const sameId = typeof styleId === 'string' && styleId === cRow[cIdx]?.s;
        if (checkFormat && (styleId || cRow[cIdx]?.s) && !(sameId && checkedStyles.has(styleId))) {
          const oldStyle = resolveUniverCellStyle(bRow[cIdx], baseWb.styles) || {};
          const newStyle = resolveUniverCellStyle(cRow[cIdx], curWb.styles) || {};
          if (sameId) checkedStyles.add(styleId);
          if (!isDeepStrictEqual(oldStyle, newStyle)) {
            throw new Error('暂不支持局部保存单元格样式，请先撤销格式修改再保存。');
          }
        }
        if (!comparableCellsEqual(bNorm, cNorm)) {
          const row = rIdx + 1;
          const col = cIdx + 1;
          const cellRef = `${colIndexToLetter(cIdx)}${row}`;
          const item = {
            sheetName,
            row,
            col,
            rIdx,
            cIdx,
            cellRef,
            rawCell: cRow[cIdx] || null,
            baseNorm: bNorm,
            curNorm: cNorm,
            value: cNorm.value,
          };
          cellUpdates.push(item);
          cellMap.set(`${sheetName}::${row}::${col}`, item);
          if (sampleRefs.length < 8) {
            sampleRefs.push(`${sheetName}!${cellRef}`);
          }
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
      changedSheets.push(sheetName);
      sheetPlans.push({
        sheetName,
        cellUpdates: cellUpdates.map((u) => ({ row: u.row, col: u.col, value: u.value, rIdx: u.rIdx, cIdx: u.cIdx, rawCell: u.rawCell })),
        rowHeights,
      });
    }
  }

  return {
    sameTopology: true,
    sheetPlans,
    cellMap,
    totalChangedCells,
    changedSheets,
    sampleRefs,
  };
}

// 跨版本合并前检查坐标是否仍指向同一条业务记录。主键和表头漂移时不能靠同格值判定。
function canMergeRows(base, disk, changes) {
  const current = getOrderedSheets(disk);
  return getOrderedSheets(base).every((sheet, i) => {
    const plans = changes.sheetPlans.find(plan => plan.sheetName === sheet.name);
    if (!plans) return true;
    const before = sheet.cellData || {};
    const after = current[i].cellData || {};
    const value = cell => normalizeComparableUniverCell(cell).key;
    let key = 0;
    let headerEnd = 0;
    for (let r = 0; r < 6; r++) {
      const match = Object.entries(before[r] || {}).find(([,cell]) =>
        /^(id|key|uid|configid|skillid|itemid|ruleid|编号|主键|mainkey\..+)$/i.test(value(cell).trim()));
      if (match) { key = Number(match[0]); headerEnd = r; }
    }
    const identity = (cells, r) => value(cells[r]?.[key]);
    const counts = cells => {
      const map = new Map();
      for (const r of Object.keys(cells)) {
        const id = identity(cells, r);
        if (id) map.set(id, (map.get(id) || 0) + 1);
      }
      return map;
    };
    const originalIds = counts(before), diskIds = counts(after);
    for (let r = 0; r <= headerEnd; r++) {
      for (const c of new Set([...Object.keys(before[r] || {}), ...Object.keys(after[r] || {})])) {
        if (value(before[r]?.[c]) !== value(after[r]?.[c])) return false;
      }
    }
    return [...plans.cellUpdates, ...plans.rowHeights].every(({row}) => {
      const r = row - 1;
      const id = identity(before, r);
      return r > headerEnd && id && id === identity(after, r)
        && originalIds.get(id) === 1 && diskIds.get(id) === 1;
    });
  });
}

/**
 * 对比基线与 Univer 当前工作簿状态并写出到 outputPath：
 * - 若提供了打开时基线（baseWorkbookData），仅将「策划相对打开时真正改过的单元格（myDelta）」外科手术打到当前最新 sourcePath 上，
 *   绝对不会误把期间外部/AI 在其他行改好的数据当成旧值覆盖回滚；
 * - 若工作表结构变化：.xlsm 拒绝结构性破坏以保护 VBA 宏，.xlsx 走完整重序列化兜底。
 */
async function writeWorkbookDataLosslessOrFallback(workbookData, sourcePath, outputPath, ext, precomputedDelta = null) {
  if (!sourcePath || !fs.existsSync(sourcePath)) {
    await writeWorkbookDataToXlsx(workbookData, outputPath);
    return { mode: 'full-create', changedCells: 0, changedSheets: [], sampleRefs: [] };
  }

  const delta = precomputedDelta || extractWorkbookDelta(await readXlsxToWorkbookData(sourcePath), workbookData);

  if (!delta.sameTopology) {
    if (ext === '.xlsm') {
      throw new Error('当前为含宏工作簿 (.xlsm)，为无损保护 VBA 宏与扩展元数据，暂不支持在内置工作台增删重命名 Sheet 页签或修改合并单元格结构。');
    }
    await writeWorkbookDataToXlsx(workbookData, outputPath);
    return { mode: 'full-structural-fallback', changedCells: 0, changedSheets: [], sampleRefs: [] };
  }

  if (delta.sheetPlans.length === 0) {
    fs.copyFileSync(sourcePath, outputPath);
    return { mode: 'noop-copy', changedCells: 0, changedSheets: [], sampleRefs: [] };
  }

  applyLosslessOoxmlPatch(sourcePath, outputPath, delta.sheetPlans);
  return {
    mode: 'lossless-ooxml-patch',
    changedCells: delta.totalChangedCells,
    changedSheets: delta.changedSheets,
    sampleRefs: delta.sampleRefs,
  };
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

function writeWorkbookDataToCsv(workbookData, outputPath, ext, originalFilePath, delta) {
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
  // 不把工作台中的数值化结果写回未编辑的字段，保留原精度、前导零与行尾格式。
  let body;
  if (delta && fs.existsSync(originalFilePath)) {
    if (!delta.sameTopology) throw new Error('CSV / TSV 不支持工作表结构修改');
    if (delta.sheetPlans.some(plan => plan.rowHeights.length)) throw new Error('CSV / TSV 不支持保存行高，请先撤销行高调整。');
    const raw = readTableText(originalFilePath).replace(/^\uFEFF/, '');
    const disk = parseDelimitedText(raw, delimiter);
    for (const plan of delta.sheetPlans) {
      for (const {rIdx, cIdx} of plan.cellUpdates) {
        while (disk.length <= rIdx) disk.push([]);
        while (disk[rIdx].length <= cIdx) disk[rIdx].push('');
        disk[rIdx][cIdx] = rows[rIdx]?.[cIdx] ?? '';
      }
    }
    const eol = raw.match(/\r\n|\n|\r/)?.[0] ?? '\r\n';
    body = disk.map(row => serializeDelimitedRows([row], delimiter)).join(eol);
    if (/[\r\n]$/.test(raw)) body += eol;
  } else {
    body = serializeDelimitedRows(rows, delimiter);
  }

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
  const revision = fileRevision(filePath);
  const workbookData = ext === '.csv' || ext === '.tsv'
    ? readCsvToWorkbookData(filePath, ext)
    : await readXlsxToWorkbookData(filePath);

  assertFileRevision(filePath, revision);
  return {
    filePath,
    revision,
    fileName: path.basename(filePath),
    ext: ext.replace(/^\./, '').toUpperCase(),
    mtimeMs: st.mtimeMs,
    size: st.size,
    loadMs: Date.now() - startedAt,
    warning: '',
    workbookData,
  };
}

async function saveTableFile(
  targetPath,
  workbookData,
  {
    backupsDir,
    tablesCacheDir,
    dshHome,
    expectedMtimeMs = 0,
    expectedRevision = '',
    confirmedRevision = '',
    baseWorkbookData = null,
    forceMode = '',
  } = {},
) {
  const filePath = path.resolve(String(targetPath || '').trim());
  if (!filePath) throw new Error('保存失败：缺少目标文件路径');
  const ext = path.extname(filePath).toLowerCase();
  if (!SUPPORTED_EXTS.has(ext)) {
    throw new Error(`不支持保存为 ${ext} 格式`);
  }

  const mutexRoot = tablesCacheDir || dshHome || backupsDir || '';
  return await withTableWriteMutex(mutexRoot, filePath, 'univer-editor-save', async () => {
    const dir = path.dirname(filePath);
    fs.mkdirSync(dir, { recursive: true });

    const fileExists = fs.existsSync(filePath);
    const beforeStat = fileExists ? fs.statSync(filePath) : null;
    const beforeRevision = fileRevision(filePath);
    if (!fileExists && baseWorkbookData) throw new Error('原表已被移走或删除，请重新打开后再编辑。');
    const expMtime = Number(expectedMtimeMs || 0);
    const diskChangedExternally = Boolean(
      beforeStat && ((expectedRevision && expectedRevision !== beforeRevision)
        || (expMtime > 0 && beforeStat.mtimeMs !== expMtime)),
    );

    let precomputedDelta = null;
    let mergedWithExternal = false;
    let preservedExternalCells = 0;

    if (fileExists && baseWorkbookData) {
      precomputedDelta = extractWorkbookDelta(baseWorkbookData, workbookData, { checkFormat: true });
    }

    if (diskChangedExternally) {
      if (!baseWorkbookData) {
        return {
          ok: false,
          conflict: 'DISK_CHANGED_NO_BASE',
          filePath,
          fileName: path.basename(filePath),
          diskMtimeMs: beforeStat.mtimeMs,
          expectedMtimeMs: expMtime,
          message: `保存已暂停：磁盘上的「${path.basename(filePath)}」已被外部修改，请保留草稿并重新加载磁盘最新版。`,
        };
      }

      const diskWb = ext === '.csv' || ext === '.tsv'
        ? readCsvToWorkbookData(filePath, ext)
        : await readXlsxToWorkbookData(filePath);
      const diskDelta = extractWorkbookDelta(baseWorkbookData, diskWb);

      if (!precomputedDelta.sameTopology || !diskDelta.sameTopology) {
        return {
          ok: false,
          conflict: 'DISK_CHANGED_STRUCTURAL',
          filePath,
          fileName: path.basename(filePath),
          diskMtimeMs: beforeStat.mtimeMs,
          expectedMtimeMs: expMtime,
          message: `保存已暂停：磁盘文件与当前工作台的 Sheet 页签或合并单元格结构同时发生变动，无法自动无损合并。请保留草稿并重新加载磁盘最新版。`,
        };
      }

      if (!canMergeRows(baseWorkbookData, diskWb, precomputedDelta)) {
        return { ok: false, conflict: 'ROW_CHANGED', message: '表头或目标行的主键已变化或不唯一，无法安全合并，请核对后重新加载。' };
      }

      // 逐单元格三方比对：检测是否改到了同一个单元格且值不一致
      const collisions = [];
      for (const [cellKey, myEdit] of precomputedDelta.cellMap.entries()) {
        const diskEdit = diskDelta.cellMap.get(cellKey);
        if (diskEdit && !comparableCellsEqual(myEdit.curNorm, diskEdit.curNorm)) {
          collisions.push({
            sheet: myEdit.sheetName,
            cellRef: myEdit.cellRef,
            row: myEdit.row,
            col: myEdit.col,
            baseValue: formatComparableDisplay(myEdit.baseNorm),
            myValue: formatComparableDisplay(myEdit.curNorm),
            diskValue: formatComparableDisplay(diskEdit.curNorm),
          });
        }
      }

      // 用户确认的只限于刚才展示的冲突版本。如果磁盘再次改变，必须重新确认。
      if (collisions.length > 0 && !(forceMode === 'overwrite-conflicts' && confirmedRevision === beforeRevision)) {
        return {
          ok: false,
          conflict: 'CELL_CONFLICT',
          diskRevision: beforeRevision,
          filePath,
          fileName: path.basename(filePath),
          diskMtimeMs: beforeStat.mtimeMs,
          expectedMtimeMs: expMtime,
          myChangedCells: precomputedDelta.totalChangedCells,
          diskChangedCells: diskDelta.totalChangedCells,
          totalConflicts: collisions.length,
          conflicts: collisions.slice(0, 15),
          message: `检测到同格编辑冲突：磁盘上的「${path.basename(filePath)}」刚被外部/AI 更新，且有 ${collisions.length} 个单元格与你的本地修改冲突。`,
        };
      }

      // 无同格冲突（或用户明确选择 overwrite-conflicts 以我的冲突格为准）：
      // 仅将 precomputedDelta（策划相对打开基线改过的单元格）打到最新磁盘文件上，100% 保留外部/AI 在其他行上的修改！
      mergedWithExternal = diskDelta.totalChangedCells > 0;
      preservedExternalCells = Math.max(0, diskDelta.totalChangedCells - collisions.length);

    }

    // 1. 修改前自动快照备份
    const backupPath = createBackupSnapshot(filePath, { backupsDir, dshHome });
    if (backupPath) assertFileRevision(backupPath, beforeRevision);
    let revision;

    // 2. 同目录临时文件写入
    const tempPath = path.join(dir, `.xiahua-save-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}${ext}`);
    let writeMeta = {
      mode: ext === '.csv' || ext === '.tsv' ? 'csv-write' : 'lossless-ooxml-patch',
      changedCells: precomputedDelta ? precomputedDelta.totalChangedCells : 0,
      changedSheets: precomputedDelta ? precomputedDelta.changedSheets : [],
      sampleRefs: precomputedDelta ? precomputedDelta.sampleRefs : [],
    };

    try {
      if (ext === '.csv' || ext === '.tsv') {
        writeWorkbookDataToCsv(workbookData, tempPath, ext, filePath, precomputedDelta);
      } else {
        writeMeta = await writeWorkbookDataLosslessOrFallback(workbookData, filePath, tempPath, ext, precomputedDelta);
      }

      // 3. 写后完整性校验
      await verifyWrittenFile(tempPath, ext);

      // 4. 校验完成后最后一次核对磁盘版本，禁止失败后退化成非原子覆盖。
      revision = fileRevision(tempPath);
      assertFileRevision(filePath, beforeRevision);
      try {
        fs.renameSync(tempPath, filePath);
      } catch (renameErr) {
        if (renameErr && (renameErr.code === 'EPERM' || renameErr.code === 'EBUSY')) {
          throw new Error('目标表格正被 Excel 或其他程序占用，请先关闭后重试保存');
        }
        throw renameErr;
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
    let reloadedWorkbookData = null;
    if (mergedWithExternal) {
      reloadedWorkbookData = ext === '.csv' || ext === '.tsv'
        ? readCsvToWorkbookData(filePath, ext)
        : await readXlsxToWorkbookData(filePath);
    }

    return {
      ok: true,
      filePath,
      fileName: path.basename(filePath),
      mtimeMs: st.mtimeMs,
      revision,
      size: st.size,
      backupPath,
      savedAt: Date.now(),
      mode: writeMeta.mode,
      changedCells: writeMeta.changedCells,
      changedSheets: writeMeta.changedSheets,
      sampleRefs: writeMeta.sampleRefs,
      mergedWithExternal,
      preservedExternalCells,
      reloadedWorkbookData,
    };
  });
}

module.exports = {
  SUPPORTED_EXTS,
  colIndexToLetter,
  readTableFile,
  saveTableFile,
};
