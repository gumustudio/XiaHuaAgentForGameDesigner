/**
 * 虾滑 V2「只看自己」视图筛选引擎（纯官方 Univer Facade API 实现）。
 *
 * 铁律：
 * - 严禁改动任何真实单元格数据；仅通过 Univer Filter（FFilter）做视图层筛选/隐藏；
 * - 完整保留表头与说明行（自动识别冻结表头或配置表多行 Schema 表头），仅筛选数据行。
 */

const OWNER_TIER1_PATTERNS = [
  '跟进策划', '负责策划', '创建策划', '策划负责人', '负责人', '责任人', '跟进人', '维护人',
  'author', 'owner',
];
const OWNER_TIER2_PATTERNS = [
  '策划', '作者', '制作人', '归属', '负责', 'designer', 'creator', 'maintainer', 'assignee',
];
const SCHEMA_ROW_HINT_RE = /^(cs|c|s|x|client|server|int|float|str|string|bool|boolean|list|map|dict|tuple|enum|mainkey|unique|default|nolangstr)\b|^(MainKey|Unique|Default|NoLangStr|Str|Int|Float|Bool|List|Tuple|Enum)\s*\(/i;

const NO_MATCH_SENTINEL = '__XIAHUA_ONLY_MINE_NO_MATCH__';

export function colIndexToLetter(index) {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function readCellText(cell) {
  if (!cell) return '';
  if (cell.p?.body?.dataStream) {
    return String(cell.p.body.dataStream).replace(/[\r\n]+$/, '').trim();
  }
  if (cell.v === undefined || cell.v === null) return '';
  return String(cell.v).trim();
}

function scoreOwnerHeader(text) {
  const raw = String(text || '').trim();
  if (!raw) return 0;
  const lower = raw.toLowerCase();
  const compact = lower.replace(/\s+/g, '');

  for (const kw of OWNER_TIER1_PATTERNS) {
    if (compact === kw || lower === kw) return 120;
    if (lower.includes(kw)) return 95;
  }
  for (const kw of OWNER_TIER2_PATTERNS) {
    if (compact === kw || lower === kw) return 80;
    if (lower.includes(kw)) return 60;
  }
  return 0;
}

function isLikelySchemaRow(rowMap) {
  if (!rowMap || typeof rowMap !== 'object') return false;
  let nonEmpty = 0;
  let hintHits = 0;
  for (const cell of Object.values(rowMap)) {
    const txt = readCellText(cell);
    if (!txt) continue;
    nonEmpty += 1;
    if (SCHEMA_ROW_HINT_RE.test(txt)) hintHits += 1;
  }
  return nonEmpty >= 2 && hintHits / nonEmpty >= 0.35;
}

/**
 * 分析当前工作表的表头边界、候选列清单与推荐的负责人列。
 * 仅从官方 fWorkbook.save() 快照只读读取，零写入、毫秒级完成。
 */
export function inspectActiveSheet(fWorkbook, fWorksheet) {
  if (!fWorkbook || !fWorksheet) {
    return {
      sheetId: '',
      sheetName: '',
      headerLastRow: 0,
      lastDataRow: 0,
      maxCol: 0,
      columns: [],
      recommendedCol: -1,
    };
  }

  const sheetId = fWorksheet.getSheetId();
  const sheetName = fWorksheet.getSheetName();
  const snapshot = fWorkbook.save();
  const sheetSnap = snapshot?.sheets?.[sheetId] || {};
  const cellData = sheetSnap.cellData || {};

  // 计算真实有数据的边界
  let lastDataRow = 0;
  let maxCol = 0;
  for (const [rStr, rowMap] of Object.entries(cellData)) {
    const r = Number(rStr);
    if (!Number.isInteger(r) || r < 0 || !rowMap) continue;
    let rowNonEmpty = false;
    for (const [cStr, cell] of Object.entries(rowMap)) {
      const c = Number(cStr);
      if (!Number.isInteger(c) || c < 0) continue;
      if (readCellText(cell) !== '') {
        rowNonEmpty = true;
        if (c > maxCol) maxCol = c;
      }
    }
    if (rowNonEmpty && r > lastDataRow) lastDataRow = r;
  }

  // 1. 识别表头末行（0-based）：优先冻结行数 ySplit，其次自动识别策划表多行 Schema 表头
  const freeze = typeof fWorksheet.getFreeze === 'function' ? fWorksheet.getFreeze() : sheetSnap.freeze;
  let headerLastRow = 0;
  if (freeze && typeof freeze.ySplit === 'number' && freeze.ySplit >= 1 && freeze.ySplit <= 10) {
    headerLastRow = Math.min(freeze.ySplit - 1, lastDataRow);
  } else {
    let detected = 0;
    const probeLimit = Math.min(6, lastDataRow);
    for (let r = 1; r <= probeLimit; r += 1) {
      if (isLikelySchemaRow(cellData[r])) {
        detected = r;
      } else if (detected > 0) {
        break;
      }
    }
    headerLastRow = detected;
  }

  // 2. 扫描表头区（0 .. Math.max(headerLastRow, 1)），汇总各列名称并自动匹配负责人列
  const headerScanEnd = Math.min(Math.max(headerLastRow, 1), lastDataRow);
  const columns = [];
  let recommendedCol = -1;
  let bestScore = 0;

  for (let c = 0; c <= maxCol; c += 1) {
    const parts = [];
    let colScore = 0;
    for (let r = 0; r <= headerScanEnd; r += 1) {
      const txt = readCellText(cellData[r]?.[c]);
      if (!txt) continue;
      // 仅取前两行文本用于可读标签与权重匹配（跳过第 3~5 行冗长类型约束）
      if (r <= 2) {
        const s = scoreOwnerHeader(txt);
        if (s > colScore) colScore = s;
        const firstLine = txt.split(/\r?\n/)[0].trim().slice(0, 18);
        if (firstLine && !parts.includes(firstLine)) parts.push(firstLine);
      }
    }

    const colLetter = colIndexToLetter(c);
    const label = parts.length > 0 ? `${colLetter} · ${parts.slice(0, 2).join(' / ')}` : `${colLetter} 列`;
    columns.push({ colIndex: c, colLetter, label, score: colScore });

    if (colScore > bestScore) {
      bestScore = colScore;
      recommendedCol = c;
    }
  }

  return {
    sheetId,
    sheetName,
    headerLastRow,
    lastDataRow,
    maxCol,
    columns,
    recommendedCol,
    cellData,
  };
}

/**
 * 启用「只看自己」筛选：仅显示负责人列包含 userName 的数据行，表头行始终保留可见。
 */
export function applyOnlyMineFilter(fWorkbook, fWorksheet, { userName, colIndex }) {
  const cleanUser = String(userName || '').trim();
  if (!cleanUser) {
    return { ok: false, reason: 'missing-user', message: '尚未配置使用者名称' };
  }

  const info = inspectActiveSheet(fWorkbook, fWorksheet);
  const targetCol = Number.isInteger(colIndex) && colIndex >= 0 ? colIndex : info.recommendedCol;
  if (targetCol < 0 || targetCol > info.maxCol) {
    return {
      ok: false,
      reason: 'no-owner-column',
      message: '当前工作表未自动识别到负责人列，可在右侧下拉框手动指定目标列',
      info,
    };
  }

  const dataStartRow = info.headerLastRow + 1;
  if (info.lastDataRow < dataStartRow) {
    return {
      ok: true,
      matchedRows: 0,
      totalDataRows: 0,
      colIndex: targetCol,
      headerLastRow: info.headerLastRow,
      info,
    };
  }

  const needle = cleanUser.toLowerCase();
  const matchedValues = new Set();
  let totalDataRows = 0;
  let matchedRows = 0;

  for (let r = dataStartRow; r <= info.lastDataRow; r += 1) {
    const rowMap = info.cellData[r];
    if (!rowMap) continue;
    let hasAnyValue = false;
    for (const cell of Object.values(rowMap)) {
      if (readCellText(cell) !== '') {
        hasAnyValue = true;
        break;
      }
    }
    if (!hasAnyValue) continue;
    totalDataRows += 1;

    const ownerVal = readCellText(rowMap[targetCol]);
    if (ownerVal && ownerVal.toLowerCase().includes(needle)) {
      matchedValues.add(ownerVal);
      matchedRows += 1;
    }
  }

  // 先清除已有筛选，再从表头末行到末数据行建立官方 Univer Filter（确保 0..headerLastRow 完整保留）
  const existing = fWorksheet.getFilter();
  if (existing) {
    existing.remove();
  }

  const numRows = info.lastDataRow - info.headerLastRow + 1;
  const numCols = Math.max(info.maxCol + 1, targetCol + 1);
  const fRange = fWorksheet.getRange(info.headerLastRow, 0, numRows, numCols);
  const fFilter = fRange.createFilter();
  if (!fFilter) {
    return { ok: false, reason: 'filter-create-failed', message: '无法在当前工作表创建筛选视图', info };
  }

  const allowedList = matchedValues.size > 0 ? [...matchedValues] : [NO_MATCH_SENTINEL];
  fFilter.setColumnFilterCriteria(targetCol, {
    colId: targetCol,
    filters: {
      filters: allowedList,
    },
  });

  return {
    ok: true,
    matchedRows,
    totalDataRows,
    colIndex: targetCol,
    headerLastRow: info.headerLastRow,
    info,
  };
}

/**
 * 取消「只看自己」视图筛选，完整恢复全部数据行（零改动单元格）。
 */
export function clearOnlyMineFilter(fWorksheet) {
  if (!fWorksheet) return false;
  try {
    const existing = fWorksheet.getFilter();
    if (existing) {
      existing.remove();
      return true;
    }
  } catch {
    // ignore
  }
  return false;
}

/**
 * 判断打开的表格是否命中「设置 → 策划表格」中配置的 autoOnlyMineFiles 清单。
 */
export function matchesAutoOnlyMine(filePath, fileName, autoOnlyMineFiles) {
  if (!Array.isArray(autoOnlyMineFiles) || autoOnlyMineFiles.length === 0) return false;
  const normPath = String(filePath || '').replace(/\\/g, '/').toLowerCase();
  const normName = String(fileName || '').toLowerCase();
  const baseNoExt = normName.replace(/\.[^.]+$/, '');

  return autoOnlyMineFiles.some((rawRule) => {
    const rule = String(rawRule || '').trim().replace(/\\/g, '/').toLowerCase();
    if (!rule) return false;
    const ruleNoExt = rule.replace(/\.[^.]+$/, '');
    return (
      normName === rule ||
      baseNoExt === ruleNoExt ||
      normPath.endsWith(`/${rule}`) ||
      normPath.includes(rule)
    );
  });
}
