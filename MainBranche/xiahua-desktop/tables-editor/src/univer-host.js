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

export function mountUniverWorkbook(containerEl, workbookData, options = {}) {
  const {
    darkMode = false,
    onDirtyChange,
    onActiveSheetChange,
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
  let lastSheetId = workbook?.getActiveSheet()?.getSheetId?.() || '';
  const releaseMuteTimer = setTimeout(() => {
    muteDirty = false;
  }, 350);

  const disposables = [];

  if (univerAPI.Event?.SheetValueChanged) {
    disposables.push(
      univerAPI.addEvent(univerAPI.Event.SheetValueChanged, () => {
        if (!muteDirty && typeof onDirtyChange === 'function') {
          onDirtyChange(true);
        }
      }),
    );
  }

  if (univerAPI.Event?.CommandExecuted) {
    disposables.push(
      univerAPI.addEvent(univerAPI.Event.CommandExecuted, (cmd) => {
        const cmdId = String(cmd?.id || '');
        if (!cmdId) return;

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
