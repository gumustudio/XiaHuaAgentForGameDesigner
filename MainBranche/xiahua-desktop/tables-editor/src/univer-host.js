/**
 * 虾滑 V2 Univer 官方开源 Preset 宿主管家。
 *
 * 严格遵循纯官方开源 Preset 体系：
 * - @univerjs/presets（createUniver / LocaleType.ZH_CN / mergeLocales）
 * - @univerjs/preset-sheets-core + zh-CN 语言包与样式
 * - @univerjs/preset-sheets-filter + zh-CN 语言包与样式
 * - 全部交互仅经由官方 univerAPI（Facade API），零商业 Pro 依赖，零源码补丁。
 */
import { createUniver, LocaleType, mergeLocales } from '@univerjs/presets';
import { UniverSheetsCorePreset } from '@univerjs/preset-sheets-core';
import UniverPresetSheetsCoreZhCN from '@univerjs/preset-sheets-core/locales/zh-CN';
import '@univerjs/preset-sheets-core/lib/index.css';
import { UniverSheetsFilterPreset } from '@univerjs/preset-sheets-filter';
import UniverPresetSheetsFilterZhCN from '@univerjs/preset-sheets-filter/locales/zh-CN';
import '@univerjs/preset-sheets-filter/lib/index.css';

// 仅视图层/筛选类命令不应把文档标记为“有未保存的数据修改”
const NON_DIRTY_COMMAND_RE = /(filter|selection|scroll|viewport|hover|focus|active-sheet|set-worksheet-active|zoom|context-menu|sidebar|dialog|skeleton)/i;
const CONTENT_MUTATION_RE = /^sheet\.mutation\./i;

function colToLetter(colIdx) {
  let n = Number(colIdx) + 1;
  if (!Number.isInteger(n) || n <= 0) return 'A';
  let s = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

export function mountUniverWorkbook(containerEl, workbookData, options = {}) {
  const {
    darkMode = false,
    onDirtyChange,
    onActiveSheetChange,
    onEditingStateChange,
  } = options;

  const { univer, univerAPI } = createUniver({
    locale: LocaleType.ZH_CN,
    locales: {
      [LocaleType.ZH_CN]: mergeLocales(
        UniverPresetSheetsCoreZhCN,
        UniverPresetSheetsFilterZhCN,
      ),
    },
    darkMode: Boolean(darkMode),
    presets: [
      UniverSheetsCorePreset({
        container: containerEl,
      }),
      UniverSheetsFilterPreset(),
    ],
  });

  const workbook = univerAPI.createWorkbook(workbookData);

  // 初始化阶段屏蔽命令回声，避免挂载初始快照误标脏
  let muteDirty = true;
  let editingActive = false;
  let editingCellRef = '';
  let lastSheetId = workbook?.getActiveSheet()?.getSheetId?.() || '';
  const releaseMuteTimer = setTimeout(() => {
    muteDirty = false;
  }, 350);

  const disposables = [];

  const emitEditingState = (nextEditing, row, column) => {
    const cleanEditing = Boolean(nextEditing);
    const nextRef = cleanEditing && Number.isInteger(row) && Number.isInteger(column)
      ? `${workbook?.getActiveSheet()?.getSheetName?.() || 'Sheet1'}!${colToLetter(column)}${row + 1}`
      : (cleanEditing ? editingCellRef : '');
    if (editingActive === cleanEditing && editingCellRef === nextRef) return;
    editingActive = cleanEditing;
    editingCellRef = nextRef;
    if (typeof onEditingStateChange === 'function') {
      onEditingStateChange({
        isEditing: editingActive,
        cellRef: editingCellRef,
      });
    }
  };

  if (univerAPI.Event?.SheetValueChanged) {
    disposables.push(
      univerAPI.addEvent(univerAPI.Event.SheetValueChanged, () => {
        if (!muteDirty && typeof onDirtyChange === 'function') {
          onDirtyChange(true);
        }
      }),
    );
  }

  // 实时感知单元格进入/退出编辑输入框状态（消除「正在敲字尚未按回车」的脏锁真空期）
  if (univerAPI.Event?.SheetEditStarted) {
    disposables.push(
      univerAPI.addEvent(univerAPI.Event.SheetEditStarted, (params) => {
        emitEditingState(true, params?.row, params?.column);
      }),
    );
  }

  if (univerAPI.Event?.SheetEditChanging) {
    disposables.push(
      univerAPI.addEvent(univerAPI.Event.SheetEditChanging, (params) => {
        emitEditingState(true, params?.row, params?.column);
      }),
    );
  }

  if (univerAPI.Event?.SheetEditEnded) {
    disposables.push(
      univerAPI.addEvent(univerAPI.Event.SheetEditEnded, () => {
        emitEditingState(false);
      }),
    );
  }

  if (univerAPI.Event?.CommandExecuted) {
    disposables.push(
      univerAPI.addEvent(univerAPI.Event.CommandExecuted, (cmd) => {
        const cmdId = String(cmd?.id || '');
        if (!cmdId) return;

        // 兜底捕获 Univer 内部编辑框显隐操作命令
        if (cmdId.includes('set-cell-edit-visible')) {
          const visible = Boolean(cmd?.params?.visible);
          emitEditingState(visible);
          return;
        }

        // 感知工作表切换，刷新「只看自己」表头/负责人列检测与状态
        if (cmdId.includes('set-worksheet-active') || cmdId.includes('activate-sheet')) {
          const curSheetId = workbook?.getActiveSheet()?.getSheetId?.() || '';
          if (curSheetId && curSheetId !== lastSheetId) {
            lastSheetId = curSheetId;
            if (typeof onActiveSheetChange === 'function') {
              onActiveSheetChange(curSheetId);
            }
          }
          return;
        }

        if (muteDirty) return;
        if (CONTENT_MUTATION_RE.test(cmdId) && !NON_DIRTY_COMMAND_RE.test(cmdId)) {
          if (typeof onDirtyChange === 'function') {
            onDirtyChange(true);
          }
        }
      }),
    );
  }

  return {
    univer,
    univerAPI,
    workbook,
    setDarkMode(isDark) {
      try {
        univerAPI.toggleDarkMode(Boolean(isDark));
      } catch {
        // ignore
      }
    },
    isCellEditing() {
      try {
        const active = univerAPI.getActiveWorkbook() || workbook;
        if (typeof active?.isCellEditing === 'function' && active.isCellEditing()) {
          return true;
        }
      } catch {
        // ignore
      }
      return editingActive;
    },
    async commitActiveCellEdit() {
      try {
        const active = univerAPI.getActiveWorkbook() || workbook;
        if (typeof active?.isCellEditing === 'function' && active.isCellEditing()) {
          if (typeof active.endEditingAsync === 'function') {
            if (await active.endEditingAsync(true) === false) return false;
          }
        }
        if (active?.isCellEditing?.()) return false;
        emitEditingState(false);
        return true;
      } catch {
        return false;
      }
    },
    captureViewState() {
      try {
        const activeWb = univerAPI.getActiveWorkbook() || workbook;
        const sheet = activeWb?.getActiveSheet?.();
        if (!sheet) return null;
        const sheetName = sheet.getSheetName?.() || '';
        const activeRangeA1 = sheet.getActiveRange?.()?.getA1Notation?.() || '';
        const scroll = typeof sheet.getScrollState === 'function' ? sheet.getScrollState() : null;
        return {
          sheetName,
          activeRangeA1,
          scrollRow: Number.isInteger(scroll?.sheetViewStartRow) ? scroll.sheetViewStartRow : null,
          scrollCol: Number.isInteger(scroll?.sheetViewStartColumn) ? scroll.sheetViewStartColumn : null,
        };
      } catch {
        return null;
      }
    },
    restoreViewState(viewState) {
      if (!viewState || typeof viewState !== 'object') return;
      this.runWithoutDirty(() => {
        try {
          const activeWb = univerAPI.getActiveWorkbook() || workbook;
          if (!activeWb) return;
          let targetSheet = activeWb.getActiveSheet?.();
          if (viewState.sheetName) {
            const found = activeWb.getSheets?.()?.find((s) => s.getSheetName?.() === viewState.sheetName);
            if (found) {
              activeWb.setActiveSheet(found);
              targetSheet = found;
            }
          }
          if (!targetSheet) return;
          if (viewState.activeRangeA1 && typeof targetSheet.getRange === 'function' && typeof targetSheet.setActiveRange === 'function') {
            const rng = targetSheet.getRange(viewState.activeRangeA1);
            if (rng) targetSheet.setActiveRange(rng);
          }
          if (
            Number.isInteger(viewState.scrollRow) &&
            Number.isInteger(viewState.scrollCol) &&
            (viewState.scrollRow > 0 || viewState.scrollCol > 0) &&
            typeof targetSheet.scrollToCell === 'function'
          ) {
            setTimeout(() => {
              try {
                targetSheet.scrollToCell(viewState.scrollRow, viewState.scrollCol, 0);
              } catch {
                // ignore delayed scroll error
              }
            }, 30);
          }
        } catch {
          // ignore viewport restore failures
        }
      });
    },
    runWithoutDirty(fn) {
      const prev = muteDirty;
      muteDirty = true;
      try {
        return fn();
      } finally {
        setTimeout(() => {
          muteDirty = prev;
        }, 60);
      }
    },
    getSnapshot() {
      const active = univerAPI.getActiveWorkbook() || workbook;
      return active ? active.save() : null;
    },
    dispose() {
      clearTimeout(releaseMuteTimer);
      for (const d of disposables) {
        try {
          d?.dispose?.();
        } catch {
          // ignore
        }
      }
      try {
        univer.dispose();
      } catch {
        // ignore
      }
    },
  };
}
