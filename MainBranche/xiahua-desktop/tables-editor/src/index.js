/**
 * 虾滑 V2 独立表格编辑器前端主控制器（挂载于 Electron 桌面端 #tables-layer）。
 *
 * 职责极简、清晰：
 * 1. 多表顶部标签页切换（每张表独立 Univer Preset 实例，切换标签或切回对话均不销毁实例）；
 * 2. 读取与保存写回（Ctrl+S / 保存按钮），监听磁盘外部修改（无脏改自动刷新、有脏改提示确认）；
 * 3. 专属能力①：最近打开的文档记录（空态快捷列表 + 顶部下拉切换 + 单条移除 / 清理失效路径）；
 * 4. 专属能力②：「只看自己」一键视图筛选（联动 xiahua-settings 用户名与 autoOnlyMineFiles，
 *    自动识别负责人列并支持手动切换列，绝不修改真实单元格数据）。
 */
import './editor.css';
import { mountUniverWorkbook } from './univer-host.js';
import {
  inspectActiveSheet,
  applyOnlyMineFilter,
  clearOnlyMineFilter,
  matchesAutoOnlyMine,
} from './only-mine.js';

function normalizePathKey(p) {
  return String(p || '').trim().replace(/\//g, '\\').toLowerCase();
}

function cloneWorkbookBaseline(wbData) {
  if (!wbData || typeof wbData !== 'object') return null;
  try {
    if (typeof structuredClone === 'function') {
      return structuredClone(wbData);
    }
  } catch {
    // fallback to JSON clone
  }
  try {
    return JSON.parse(JSON.stringify(wbData));
  } catch {
    return null;
  }
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatRelativeTime(ts) {
  const num = Number(ts || 0);
  if (!num) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - num) / 1000));
  if (diffSec < 60) return '刚刚';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`;
  if (diffSec < 86400 * 7) return `${Math.floor(diffSec / 86400)} 天前`;
  const d = new Date(num);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

function formatParentFolder(fullPath) {
  const clean = String(fullPath || '').trim().replace(/\\/g, '/');
  const parts = clean.split('/').filter(Boolean);
  if (parts.length <= 1) return '';
  if (parts.length === 2) return parts[0];
  return parts.slice(-3, -1).join(' / ');
}

/* 1:1 DSH 原生 1px non-scaling-stroke 图标与 FileTypeIcon(excel) */
const SVG_EXCEL_FILE = (size = 16) => `
  <svg width="${size}" height="${size}" viewBox="0 0 28 28" fill="none" class="xte-file-icon" aria-hidden="true">
    <path d="M8.48924 28H19.5108C21.6479 28 22.7165 28 23.5594 27.6509C24.6833 27.1853 25.5762 26.2924 26.0417 25.1685C26.3909 24.3256 26.3909 23.257 26.3909 21.1199V8.79443C26.3909 8.32877 26.3909 8.09593 26.3471 7.87507C26.2887 7.58058 26.173 7.30042 26.0067 7.05048C25.882 6.86303 25.7177 6.69799 25.3893 6.36792L20.0611 1.01354C19.7304 0.681235 19.5651 0.515081 19.3769 0.38885C19.126 0.220541 18.8443 0.103463 18.5481 0.0443412C18.3259 0 18.0915 0 17.6226 0H8.48924C6.35209 0 5.28351 0 4.4406 0.349145C3.31672 0.814671 2.4238 1.70759 1.95828 2.83147C1.60913 3.67438 1.60913 4.74296 1.60913 6.88011V21.1199C1.60913 23.257 1.60913 24.3256 1.95828 25.1685C2.4238 26.2924 3.31672 27.1853 4.4406 27.6509C5.28351 28 6.35209 28 8.48924 28Z" fill="currentColor"/>
    <path d="M26.3909 7.37445L19.0525 0V3.77445C19.0525 4.89271 19.0525 5.45184 19.2352 5.89289C19.4788 6.48096 19.946 6.94818 20.5341 7.19176C20.9751 7.37445 21.5342 7.37445 22.6525 7.37445H26.3909Z" fill="#ffffff" fill-opacity="0.7"/>
    <g color="#ffffff">
      <path d="M14 11.5H11.4C10.5599 11.5 10.1399 11.5 9.81901 11.6635C9.53677 11.8073 9.3073 12.0368 9.16349 12.319C9 12.6399 9 13.0599 9 13.9V16.5M14 11.5H16.6C17.4401 11.5 17.8601 11.5 18.181 11.6635C18.4632 11.8073 18.6927 12.0368 18.8365 12.319C19 12.6399 19 13.0599 19 13.9V16.5M14 11.5V21.5M14 21.5H16.6C17.4401 21.5 17.8601 21.5 18.181 21.3365C18.4632 21.1927 18.6927 20.9632 18.8365 20.681C19 20.3601 19 19.9401 19 19.1V16.5M14 21.5H11.4C10.5599 21.5 10.1399 21.5 9.81901 21.3365C9.53677 21.1927 9.3073 20.9632 9.16349 20.681C9 20.3601 9 19.9401 9 19.1V16.5M19 16.5H9" stroke="currentColor" stroke-width="1.2"/>
    </g>
  </svg>
`;

const SVG_PLUS = `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke-width="1.2" aria-hidden="true"><path vector-effect="non-scaling-stroke" d="M8 2.5V13.5M2.5 8H13.5" stroke="currentColor"/></svg>`;
const SVG_CLOSE = `<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke-width="1.15" aria-hidden="true"><path vector-effect="non-scaling-stroke" d="M3.5 3.5L12.5 12.5M12.5 3.5L3.5 12.5" stroke="currentColor"/></svg>`;
const SVG_SAVE = `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.05" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 1.5h8l3 3v9a1 1 0 0 1-1 1h-10a1 1 0 0 1-1-1v-11a1 1 0 0 1 1-1Z"/><path d="M4.5 1.5v4h6v-4M4 14.5v-6h7v6"/></svg>`;
const SVG_REFRESH = `<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke-width="1" aria-hidden="true"><path vector-effect="non-scaling-stroke" d="M14.5 8C14.5 9.2855 14.1188 10.5422 13.4045 11.611C12.6903 12.6799 11.6752 13.5129 10.4875 14.0049C9.2998 14.4968 7.993 14.6255 6.7321 14.3747C5.4713 14.124 4.3131 13.505 3.4041 12.596C2.4951 11.687 1.8761 10.5288 1.6254 9.268C1.3746 8.0072 1.5033 6.7003 1.9953 5.5126C2.4872 4.3249 3.3203 3.3098 4.3891 2.5956C5.458 1.8813 6.7146 1.5001 8.0001 1.5C9.9001 1.5 11.7001 2.3 13.0001 3.6L14.5001 5.1" stroke="currentColor"/><path vector-effect="non-scaling-stroke" d="M14.5 1.5V5.1H10.9" stroke="currentColor"/></svg>`;
const SVG_FOLDER = `<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke-width="1" aria-hidden="true"><path vector-effect="non-scaling-stroke" d="M12.3994 13.5986H2.04956C1.49728 13.5986 1.04956 13.1509 1.04956 12.5986V3.40137C1.04956 2.84908 1.49728 2.40137 2.04956 2.40137H4.76632C5.01016 2.40137 5.24561 2.49046 5.42836 2.6519L6.94088 3.98799C7.12364 4.14943 7.35908 4.23852 7.60293 4.23852H12.3994C12.9517 4.23852 13.3994 4.68624 13.3994 5.23852V7.16991" stroke="currentColor"/><path vector-effect="non-scaling-stroke" d="M2.55911 7.93683C2.67584 7.49906 3.07229 7.19446 3.52536 7.19446H13.6491C14.3061 7.19446 14.7846 7.81725 14.6153 8.45209L13.4411 12.856C13.3244 13.2938 12.9279 13.5984 12.4748 13.5984H2.35113C1.69411 13.5984 1.21562 12.9756 1.38489 12.3407L2.55911 7.93683Z" stroke="currentColor"/></svg>`;
const SVG_CLOCK = `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke-width="1" aria-hidden="true"><circle vector-effect="non-scaling-stroke" cx="8" cy="8" r="6.5" stroke="currentColor"/><path vector-effect="non-scaling-stroke" d="M8 4V8.5L11 10" stroke="currentColor"/></svg>`;
const SVG_CHEVRON_DOWN = `<svg width="12" height="12" viewBox="1 1 14 14" fill="none" stroke-width="1" aria-hidden="true"><path vector-effect="non-scaling-stroke" d="M4 6L7.29289 9.29289C7.68342 9.68342 8.31658 9.68342 8.70711 9.29289L12 6" stroke="currentColor"/></svg>`;
const SVG_USER = `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke-width="1" aria-hidden="true"><circle vector-effect="non-scaling-stroke" cx="8" cy="4.5" r="2.75" stroke="currentColor"/><path vector-effect="non-scaling-stroke" d="M1.5 14C1.5 10.75 4.75 9.5 8 9.5C11.25 9.5 14.5 10.75 14.5 14" stroke="currentColor"/></svg>`;
const SVG_INFO = `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke-width="1" aria-hidden="true"><circle vector-effect="non-scaling-stroke" cx="8" cy="8" r="6.5" stroke="currentColor"/><path vector-effect="non-scaling-stroke" d="M8 7V11M8 4.5V5.5" stroke="currentColor"/></svg>`;
const SVG_TABLE_EMPTY = `<svg width="26" height="26" viewBox="0 0 16 16" fill="none" stroke-width="1" aria-hidden="true"><path vector-effect="non-scaling-stroke" d="M13.5 1.5H2.5C1.94772 1.5 1.5 1.94772 1.5 2.5V13.5C1.5 14.0523 1.94772 14.5 2.5 14.5H13.5C14.0523 14.5 14.5 14.0523 14.5 13.5V2.5C14.5 1.94772 14.0523 1.5 13.5 1.5Z" stroke="currentColor"/><path vector-effect="non-scaling-stroke" d="M1.5 5.5H14.5M1.5 10H14.5M6 5.5V14.5" stroke="currentColor"/></svg>`;

function createTablesEditor(mountEl, hooks = {}) {
  const tablesApi = window.xiahuaAPI?.tables;
  if (!tablesApi) {
    mountEl.innerHTML = '<div style="padding:24px;color:var(--dsw-alias-state-error-primary)">[tables-editor] 缺少 window.xiahuaAPI.tables IPC 桥接</div>';
    return null;
  }

  const notify = (msg) => hooks.showToast?.(msg);
  const openSettings = () => hooks.openDesignTablesSettings?.();

  let darkMode = Boolean(hooks.isDark?.());
  let isPageVisible = Boolean(hooks.isVisible?.());
  let settings = {
    activeProfile: { id: 'default', name: '默认环境', excelFolder: '' },
    simpleMode: { userName: '', autoOnlyMineFiles: [] },
  };
  let recentItems = [];
  let recentDropdownOpen = false;
  let missingUserPrompt = false;
  let loadingCount = 0;

  /**
   * @type {Array<{
   *   key: string,
   *   filePath: string,
   *   fileName: string,
   *   ext: string,
   *   projectName: string,
   *   mtimeMs: number,
   *   warning: string,
   *   dirty: boolean,
   *   saving: boolean,
   *   lastSavedAt: number,
   *   externalNotice: null | { type: 'changed' | 'deleted' },
   *   onlyMineEnabled: boolean,
   *   onlyMineColBySheet: Record<string, number>,
   *   onlyMineMatch: null | { matchedRows: number, totalDataRows: number, colIndex: number, note?: string },
   *   sheetInfo: ReturnType<typeof inspectActiveSheet> | null,
   *   slotEl: HTMLDivElement,
   *   host: ReturnType<typeof mountUniverWorkbook> | null,
   * }>}
   */
  const tabs = [];
  let activeKey = '';

  // ─── 搭建静态骨架（画布容器始终常驻 DOM，绝不被 innerHTML 覆写销毁） ──────

  mountEl.innerHTML = `
    <div class="xte-root">
      <div class="xte-tabbar xte-hidden" data-xte="tabbar">
        <div class="xte-tabs-scroll" data-xte="tabs"></div>
        <div class="xte-tabbar-right">
          <button type="button" class="xte-btn xte-btn-ghost" data-xte="btn-open-local" title="打开本地表格文件 (.xlsx / .csv)">${SVG_PLUS}<span>打开</span></button>
          <button type="button" class="xte-btn xte-btn-ghost" data-xte="btn-recent-toggle" title="查看最近打开的表格记录">${SVG_CLOCK}<span>最近</span>${SVG_CHEVRON_DOWN}</button>
          <div class="xte-recent-menu xte-hidden" data-xte="recent-menu"></div>
        </div>
      </div>

      <div class="xte-toolbar xte-hidden" data-xte="toolbar">
        <div class="xte-toolbar-group">
          <button type="button" class="xte-btn xte-btn-save" data-xte="btn-save" title="保存到本地磁盘 (Ctrl+S)">${SVG_SAVE}<span data-xte="save-label">保存</span></button>
          <button type="button" class="xte-icon-btn" data-xte="btn-reload" title="从磁盘重新读取当前表格">${SVG_REFRESH}</button>
          <button type="button" class="xte-icon-btn" data-xte="btn-reveal" title="在系统资源管理器中定位文件">${SVG_FOLDER}</button>
          <span class="xte-save-status" data-xte="save-status">已同步</span>
        </div>
        <div class="xte-toolbar-group">
          <button type="button" class="xte-btn xte-btn-ghost xte-onlymine-btn" data-xte="btn-only-mine" title="仅显示当前使用者负责的数据行（仅视图筛选，不修改真实单元格）">
            <span class="xte-onlymine-dot" aria-hidden="true"></span>
            <span data-xte="onlymine-label">只看自己</span>
          </button>
          <select class="xte-select" data-xte="owner-col-select" title="选择负责人筛选列"></select>
          <span class="xte-chip xte-hidden" data-xte="match-chip"></span>
          <span class="xte-divider"></span>
          <button type="button" class="xte-user-btn" data-xte="btn-user-chip" title="点击前往「设置 → 策划表格」修改使用者名称">${SVG_USER}<span data-xte="user-label"></span></button>
        </div>
      </div>

      <div class="xte-banner xte-hidden" data-xte="banner"></div>

      <div class="xte-stage" data-xte="stage">
        <div class="xte-empty-view" data-xte="empty-view"></div>
        <div class="xte-loading-mask xte-hidden" data-xte="loading-mask">
          <div class="spinner" style="margin:0"></div>
          <span data-xte="loading-text">正在加载表格...</span>
        </div>
      </div>
    </div>
  `;

  const dom = {
    tabbar: mountEl.querySelector('[data-xte="tabbar"]'),
    tabs: mountEl.querySelector('[data-xte="tabs"]'),
    btnOpenLocal: mountEl.querySelector('[data-xte="btn-open-local"]'),
    btnRecentToggle: mountEl.querySelector('[data-xte="btn-recent-toggle"]'),
    recentMenu: mountEl.querySelector('[data-xte="recent-menu"]'),
    toolbar: mountEl.querySelector('[data-xte="toolbar"]'),
    btnSave: mountEl.querySelector('[data-xte="btn-save"]'),
    saveLabel: mountEl.querySelector('[data-xte="save-label"]'),
    btnReload: mountEl.querySelector('[data-xte="btn-reload"]'),
    btnReveal: mountEl.querySelector('[data-xte="btn-reveal"]'),
    saveStatus: mountEl.querySelector('[data-xte="save-status"]'),
    btnOnlyMine: mountEl.querySelector('[data-xte="btn-only-mine"]'),
    onlyMineLabel: mountEl.querySelector('[data-xte="onlymine-label"]'),
    ownerColSelect: mountEl.querySelector('[data-xte="owner-col-select"]'),
    matchChip: mountEl.querySelector('[data-xte="match-chip"]'),
    btnUserChip: mountEl.querySelector('[data-xte="btn-user-chip"]'),
    userLabel: mountEl.querySelector('[data-xte="user-label"]'),
    banner: mountEl.querySelector('[data-xte="banner"]'),
    stage: mountEl.querySelector('[data-xte="stage"]'),
    emptyView: mountEl.querySelector('[data-xte="empty-view"]'),
    loadingMask: mountEl.querySelector('[data-xte="loading-mask"]'),
    loadingText: mountEl.querySelector('[data-xte="loading-text"]'),
  };

  function getActiveTab() {
    return tabs.find((t) => t.key === activeKey) || null;
  }

  function setLoading(active, text = '正在加载表格...') {
    loadingCount = Math.max(0, loadingCount + (active ? 1 : -1));
    dom.loadingText.textContent = text;
    dom.loadingMask.classList.toggle('xte-hidden', loadingCount === 0);
  }

  // ─── 「只看自己」视图筛选逻辑 ─────────────────────────────────────────────

  function refreshSheetContext(tab) {
    if (!tab?.host?.workbook) return null;
    const ws = tab.host.workbook.getActiveSheet();
    if (!ws) return null;
    const info = inspectActiveSheet(tab.host.workbook, ws);
    tab.sheetInfo = info;
    if (!(info.sheetId in tab.onlyMineColBySheet) && info.recommendedCol >= 0) {
      tab.onlyMineColBySheet[info.sheetId] = info.recommendedCol;
    }
    return info;
  }

  function applyOnlyMineOnActiveSheet(tab, { silent = false } = {}) {
    if (!tab?.host?.workbook) return;
    const ws = tab.host.workbook.getActiveSheet();
    if (!ws) return;
    const userName = settings.simpleMode?.userName?.trim() || '';
    if (!userName) {
      tab.onlyMineEnabled = false;
      tab.onlyMineMatch = null;
      missingUserPrompt = true;
      renderToolbarAndBanners();
      if (!silent) notify('请先在「设置 → 策划表格」配置使用者名称');
      return;
    }

    missingUserPrompt = false;
    const info = refreshSheetContext(tab);
    const chosenCol = info && Number.isInteger(tab.onlyMineColBySheet[info.sheetId])
      ? tab.onlyMineColBySheet[info.sheetId]
      : info?.recommendedCol ?? -1;

    const result = tab.host.runWithoutDirty(() =>
      applyOnlyMineFilter(tab.host.workbook, ws, { userName, colIndex: chosenCol }),
    );

    if (!result.ok) {
      tab.onlyMineMatch = {
        matchedRows: 0,
        totalDataRows: 0,
        colIndex: -1,
        note: result.reason === 'no-owner-column' ? '未识别负责人列，请右侧选列' : result.message,
      };
      if (!silent && result.message) notify(result.message);
    } else {
      if (info?.sheetId) tab.onlyMineColBySheet[info.sheetId] = result.colIndex;
      tab.onlyMineMatch = {
        matchedRows: result.matchedRows,
        totalDataRows: result.totalDataRows,
        colIndex: result.colIndex,
      };
    }
    renderToolbarAndBanners();
  }

  function disableOnlyMineOnActiveSheet(tab) {
    if (!tab?.host?.workbook) return;
    const ws = tab.host.workbook.getActiveSheet();
    tab.host.runWithoutDirty(() => {
      clearOnlyMineFilter(ws);
    });
    tab.onlyMineEnabled = false;
    tab.onlyMineMatch = null;
    renderToolbarAndBanners();
  }

  function toggleOnlyMine() {
    const tab = getActiveTab();
    if (!tab) return;
    if (tab.onlyMineEnabled) {
      disableOnlyMineOnActiveSheet(tab);
      notify('已恢复显示全部行');
      return;
    }
    const userName = settings.simpleMode?.userName?.trim() || '';
    if (!userName) {
      missingUserPrompt = true;
      renderToolbarAndBanners();
      notify('尚未配置「使用者名称」，请前往「设置 → 策划表格」填写');
      return;
    }
    tab.onlyMineEnabled = true;
    applyOnlyMineOnActiveSheet(tab);
  }

  // ─── 渲染视图（Tabs / Toolbar / Banner / Empty / Recent Menu） ────────────

  function emitUnreadBadge() {
    const count = tabs.filter((t) => Boolean(t.aiUpdatedUnread)).length;
    hooks.onUnreadUpdateChange?.(count);
  }

  function renderTabs() {
    dom.tabbar.classList.toggle('xte-hidden', tabs.length === 0);
    dom.tabs.innerHTML = tabs
      .map((t) => {
        const isActive = t.key === activeKey;
        const badgeHtml = t.dirty
          ? '<span class="xte-tab-dirty" title="有未保存的修改"></span>'
          : (t.aiUpdatedUnread
              ? '<span class="xte-tab-updated" title="后台已同步 AI 或外部最新修改"></span>'
              : '');
        return `
          <div class="xte-tab ${isActive ? 'is-active' : ''}" data-tab-key="${escapeHtml(t.key)}" title="${escapeHtml(t.filePath)}">
            ${SVG_EXCEL_FILE(15)}
            <span class="xte-tab-name">${escapeHtml(t.fileName)}</span>
            ${badgeHtml}
            <button type="button" class="xte-tab-close" data-tab-close="${escapeHtml(t.key)}" title="关闭标签">${SVG_CLOSE}</button>
          </div>
        `;
      })
      .join('');

    for (const t of tabs) {
      const active = t.key === activeKey;
      t.slotEl.classList.toggle('is-active', active);
      t.slotEl.classList.toggle('is-inactive', !active);
    }

    dom.emptyView.classList.toggle('xte-hidden', tabs.length > 0);
    emitUnreadBadge();
  }

  function renderToolbarAndBanners() {
    const tab = getActiveTab();
    dom.toolbar.classList.toggle('xte-hidden', !tab);

    if (!tab) {
      dom.banner.classList.add('xte-hidden');
      return;
    }

    // 保存状态：无改动时保持轻量静谧态，有改动或正在输入单元格时切换为 DSH 主按钮强调
    const hasPendingEdit = Boolean(tab.dirty || tab.editingCell);
    dom.btnSave.disabled = tab.saving || !hasPendingEdit;
    dom.btnSave.classList.toggle('is-dirty', Boolean(hasPendingEdit && !tab.saving));
    dom.saveLabel.textContent = tab.saving ? '保存中...' : '保存';
    dom.saveStatus.classList.toggle('is-dirty', hasPendingEdit);
    if (tab.saving) {
      dom.saveStatus.textContent = '正在写入...';
    } else if (tab.pendingAutoReload && tab.editingCell) {
      dom.saveStatus.textContent = '输入中（完成后将同步磁盘更新）';
    } else if (tab.editingCell && !tab.dirty) {
      dom.saveStatus.textContent = `输入中${tab.editingCellRef ? ` · ${tab.editingCellRef.split('!').pop()}` : ''} · Ctrl+S`;
    } else if (tab.dirty) {
      dom.saveStatus.textContent = '未保存 · Ctrl+S';
    } else if (tab.lastSavedAt) {
      dom.saveStatus.textContent = `已保存 ${new Date(tab.lastSavedAt).toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' })}`;
    } else {
      dom.saveStatus.textContent = '已同步';
    }

    // 「只看自己」开关与负责人列下拉
    const userName = settings.simpleMode?.userName?.trim() || '';
    dom.btnOnlyMine.classList.toggle('is-active', tab.onlyMineEnabled);
    dom.onlyMineLabel.textContent = '只看自己';

    dom.userLabel.textContent = userName || '设置使用者';
    dom.btnUserChip.classList.toggle('is-unset', !userName);

    const info = tab.sheetInfo;
    const cols = info?.columns || [];
    const selectedCol = info && Number.isInteger(tab.onlyMineColBySheet[info.sheetId])
      ? tab.onlyMineColBySheet[info.sheetId]
      : info?.recommendedCol ?? -1;

    if (cols.length > 0) {
      const optionsHtml = [
        `<option value="-1" ${selectedCol < 0 ? 'selected' : ''}>选择负责人列...</option>`,
        ...cols.map((c) => {
          const rec = c.colIndex === info.recommendedCol ? '（自动）' : '';
          return `<option value="${c.colIndex}" ${c.colIndex === selectedCol ? 'selected' : ''}>${escapeHtml(c.label)}${rec}</option>`;
        }),
      ].join('');
      if (dom.ownerColSelect.dataset.sig !== `${info.sheetId}:${cols.length}:${selectedCol}`) {
        dom.ownerColSelect.innerHTML = optionsHtml;
        dom.ownerColSelect.dataset.sig = `${info.sheetId}:${cols.length}:${selectedCol}`;
      }
      dom.ownerColSelect.classList.remove('xte-hidden');
    } else {
      dom.ownerColSelect.classList.add('xte-hidden');
    }

    if (tab.onlyMineEnabled && tab.onlyMineMatch) {
      dom.matchChip.classList.remove('xte-hidden');
      if (tab.onlyMineMatch.note) {
        dom.matchChip.classList.remove('is-hit');
        dom.matchChip.textContent = tab.onlyMineMatch.note;
      } else {
        dom.matchChip.classList.add('is-hit');
        dom.matchChip.textContent = `${tab.onlyMineMatch.matchedRows} / ${tab.onlyMineMatch.totalDataRows} 行`;
      }
    } else {
      dom.matchChip.classList.add('xte-hidden');
    }

    // 顶部状态提示横幅（优先级：同格保存冲突 > 磁盘外部更新 > 未配置用户名引导 > .xlsm 提醒）
    if (tab.cellConflict) {
      const cf = tab.cellConflict;
      const items = Array.isArray(cf.conflicts) ? cf.conflicts : [];
      const preview = items
        .slice(0, 3)
        .map((c) => `${escapeHtml(c.sheet)}!${escapeHtml(c.cellRef)}（你的修改「${escapeHtml(c.myValue)}」vs 磁盘最新「${escapeHtml(c.diskValue)}」）`)
        .join('；');
      const more = Number(cf.totalConflicts || items.length) > 3
        ? ` 等共 ${Number(cf.totalConflicts || items.length)} 处`
        : '';
      const detailText = preview
        ? `${escapeHtml(cf.message || '检测到同格编辑冲突')}：${preview}${more}。其他未冲突行的磁盘改动在合并时会自动保留。`
        : escapeHtml(cf.message || '磁盘文件已被外部修改，请选择保留方式。');
      dom.banner.className = 'xte-banner is-conflict';
      dom.banner.innerHTML = `
        <span>${detailText}</span>
        <div class="xte-banner-actions">
          ${cf.conflict === 'CELL_CONFLICT' ? '<button type="button" class="xte-btn xte-btn-primary" data-banner-action="force-merge-mine">以我的修改为准并合并保存</button>' : ''}
          <button type="button" class="xte-btn" data-banner-action="reload-disk">放弃本地，重载磁盘最新版</button>
        </div>
      `;
    } else if (tab.externalNotice?.type === 'changed') {
      dom.banner.className = 'xte-banner';
      dom.banner.innerHTML = `
        <span>检测到磁盘上的「${escapeHtml(tab.fileName)}」已被外部（如 AI 对话）修改。不同单元格的修改支持智能无损合并保存。</span>
        <div class="xte-banner-actions">
          <button type="button" class="xte-btn xte-btn-primary" data-banner-action="smart-merge-save">智能合并保存 (Ctrl+S)</button>
          <button type="button" class="xte-btn" data-banner-action="reload-disk">从磁盘重新加载</button>
          <button type="button" class="xte-btn" data-banner-action="dismiss-banner">暂不处理</button>
        </div>
      `;
    } else if (tab.externalNotice?.type === 'deleted') {
      dom.banner.className = 'xte-banner';
      dom.banner.innerHTML = `
        <span>磁盘原文件「${escapeHtml(tab.fileName)}」已被移动或删除，如需保留内容可按 Ctrl+S 重新写回。</span>
        <div class="xte-banner-actions">
          <button type="button" class="xte-btn" data-banner-action="dismiss-banner">知道了</button>
        </div>
      `;
    } else if (missingUserPrompt) {
      dom.banner.className = 'xte-banner is-info';
      dom.banner.innerHTML = `
        <span>尚未配置「使用者名称」，无法使用「只看自己」筛选。请前往「设置 → 策划表格」填写你的名字。</span>
        <div class="xte-banner-actions">
          <button type="button" class="xte-btn xte-btn-primary" data-banner-action="open-settings">前往「策划表格」设置</button>
          <button type="button" class="xte-btn" data-banner-action="dismiss-missing-user">稍后再说</button>
        </div>
      `;
    } else if (tab.warning) {
      dom.banner.className = 'xte-banner';
      dom.banner.innerHTML = `
        <span>${escapeHtml(tab.warning)}</span>
        <div class="xte-banner-actions">
          <button type="button" class="xte-btn" data-banner-action="dismiss-warning">知道了</button>
        </div>
      `;
    } else {
      dom.banner.classList.add('xte-hidden');
    }
  }

  function renderRecentItemsMarkup(items, compact = false) {
    if (!items || items.length === 0) {
      if (compact) {
        return '<div class="xte-recent-empty-compact">暂无最近打开记录</div>';
      }
      return `
        <div class="xte-empty-placeholder">
          <div class="xte-empty-placeholder-icon">${SVG_TABLE_EMPTY}</div>
          <div class="xte-empty-placeholder-title">暂无最近打开的表格</div>
          <div class="xte-empty-placeholder-sub">点击右上角「打开表格」，或在对话页右侧「策划表格」双击任意文件</div>
        </div>
      `;
    }
    return items
      .map((item) => {
        const parentHint = formatParentFolder(item.filePath);
        const metaParts = [];
        if (item.projectName) metaParts.push(item.projectName);
        if (parentHint && !compact) metaParts.push(parentHint);
        const subText = item.exists
          ? metaParts.join(' · ')
          : '文件已移动或不存在';
        return `
          <div class="xte-recent-row ${compact ? 'is-compact' : ''} ${item.exists ? '' : 'is-missing'}" data-recent-open="${escapeHtml(item.filePath)}" title="${escapeHtml(item.filePath)}">
            ${SVG_EXCEL_FILE(compact ? 16 : 18)}
            <div class="xte-recent-main">
              <div class="xte-recent-name">${escapeHtml(item.fileName)}</div>
              ${subText ? `<div class="xte-recent-sub ${item.exists ? '' : 'is-error'}">${escapeHtml(subText)}</div>` : ''}
            </div>
            <div class="xte-recent-right">
              <span class="xte-recent-time">${escapeHtml(formatRelativeTime(item.lastOpenedAt))}</span>
              <button type="button" class="xte-recent-remove" data-recent-remove="${escapeHtml(item.filePath)}" title="从最近打开移除">${SVG_CLOSE}</button>
            </div>
          </div>
        `;
      })
      .join('');
  }

  function renderEmptyAndRecentMenu() {
    const hasInvalid = recentItems.some((i) => !i.exists);
    dom.emptyView.innerHTML = `
      <div class="xte-empty-container">
        <div class="xte-page-header">
          <div class="xte-page-title-group">
            <h1 class="xte-page-title">表格工作台</h1>
            <span
              class="xte-info-badge"
              title="基于 Univer 官方开源引擎 · 支持 .xlsx / .xlsm / .csv / .tsv 编辑保存、磁盘变更同步与「只看自己」视图筛选"
              aria-label="表格工作台说明"
            >${SVG_INFO}</span>
          </div>
          <button type="button" class="xte-btn xte-btn-primary xte-open-primary" data-empty-action="open-local">
            ${SVG_PLUS}<span>打开表格</span>
          </button>
        </div>

        <div class="xte-section-bar">
          <div class="xte-section-title-group">
            <span class="xte-section-title">最近打开</span>
            ${recentItems.length > 0 ? `<span class="xte-section-count">${recentItems.length}</span>` : ''}
          </div>
          ${hasInvalid ? '<button type="button" class="xte-text-action" data-empty-action="prune-recent">清理失效路径</button>' : ''}
        </div>

        <div class="xte-recent-list">
          ${renderRecentItemsMarkup(recentItems, false)}
        </div>
      </div>
    `;

    dom.recentMenu.innerHTML = `
      <div class="xte-recent-menu-header">
        <span>最近打开</span>
        ${hasInvalid ? '<button type="button" class="xte-text-action" data-empty-action="prune-recent">清理失效</button>' : ''}
      </div>
      <div class="xte-recent-menu-list">
        ${renderRecentItemsMarkup(recentItems, true)}
      </div>
    `;
  }

  function syncTabLockState(tab, closed = false) {
    if (!tab?.filePath || typeof tablesApi.syncLock !== 'function') return;
    tablesApi.syncLock({
      filePath: tab.filePath,
      fileName: tab.fileName,
      isDirty: Boolean(tab.dirty),
      isEditing: Boolean(tab.editingCell),
      editingCellRef: String(tab.editingCellRef || ''),
      mtimeMs: Number(tab.mtimeMs || 0),
      closed: Boolean(closed),
    }).catch(() => {});
  }

  // ─── 文件打开 / 重新加载 / 保存 / 关闭 ────────────────────────────────────

  async function mountOrReloadTab(tab, payload, { isInitialOpen = false, preserveUnread = false } = {}) {
    if (tab.host) {
      tab.host.dispose();
      tab.host = null;
      tab.slotEl.innerHTML = '';
    }

    tab.filePath = payload.filePath;
    tab.fileName = payload.fileName;
    tab.ext = payload.ext;
    tab.projectName = payload.projectName || tab.projectName;
    tab.mtimeMs = payload.mtimeMs || 0;
    tab.revision = payload.revision || '';
    tab.editEpoch = (tab.editEpoch || 0) + 1;
    tab.warning = payload.warning || '';
    tab.baseWorkbookData = cloneWorkbookBaseline(payload.workbookData);
    tab.dirty = false;
    tab.editingCell = false;
    tab.editingCellRef = '';
    tab.pendingAutoReload = false;
    tab.cellConflict = null;
    tab.externalNotice = null;
    if (!preserveUnread) {
      tab.aiUpdatedUnread = false;
    }

    tab.host = mountUniverWorkbook(tab.slotEl, payload.workbookData, {
      darkMode,
      onDirtyChange: (isDirty) => {
        if (isDirty) tab.editEpoch++;
        if (tab.dirty !== isDirty) {
          tab.dirty = isDirty;
          if (isDirty) tab.aiUpdatedUnread = false;
          syncTabLockState(tab, false);
          renderTabs();
          if (tab.key === activeKey) renderToolbarAndBanners();
        }
      },
      onEditingStateChange: ({ isEditing, cellRef }) => {
        const nextEditing = Boolean(isEditing);
        const nextRef = String(cellRef || '');
        if (tab.editingCell !== nextEditing || tab.editingCellRef !== nextRef) {
          tab.editingCell = nextEditing;
          tab.editingCellRef = nextRef;
          syncTabLockState(tab, false);
          if (tab.key === activeKey) renderToolbarAndBanners();
        }
        // 若输入期间曾收到磁盘变更推送，在退出单元格编辑框后立即收口处理
        if (!nextEditing && tab.pendingAutoReload) {
          setTimeout(() => {
            if (!tab.pendingAutoReload || tab.editingCell) return;
            tab.pendingAutoReload = false;
            if (!tab.dirty) {
              void reloadTabFromDisk(tab, { auto: true });
            } else {
              tab.externalNotice = { type: 'changed' };
              renderTabs();
              if (tab.key === activeKey) renderToolbarAndBanners();
              notify(`「${tab.fileName}」磁盘内容在你输入期间已更新，可按 Ctrl+S 智能合并保存`);
            }
          }, 30);
        }
      },
      onActiveSheetChange: () => {
        refreshSheetContext(tab);
        if (tab.onlyMineEnabled) {
          applyOnlyMineOnActiveSheet(tab, { silent: true });
        } else if (tab.key === activeKey) {
          renderToolbarAndBanners();
        }
      },
    });

    // 使用挂载后的样式表作为编辑基准，消除 Univer 对样式编号的规范化差异。
    tab.baseWorkbookData = cloneWorkbookBaseline(tab.host.getSnapshot()) || tab.baseWorkbookData;
    refreshSheetContext(tab);

    // 首次打开时检查是否命中「设置 → 策划表格」的默认「只看自己」清单
    if (isInitialOpen) {
      const autoHit = matchesAutoOnlyMine(
        tab.filePath,
        tab.fileName,
        settings.simpleMode?.autoOnlyMineFiles,
      );
      if (autoHit && settings.simpleMode?.userName?.trim()) {
        tab.onlyMineEnabled = true;
      }
    }

    if (tab.onlyMineEnabled) {
      applyOnlyMineOnActiveSheet(tab, { silent: true });
    }
    syncTabLockState(tab, false);
  }

  async function openFile(filePath, { projectName = '' } = {}) {
    const cleanPath = String(filePath || '').trim();
    if (!cleanPath) return { ok: false, error: '路径为空' };
    const key = normalizePathKey(cleanPath);

    recentDropdownOpen = false;
    dom.recentMenu.classList.add('xte-hidden');

    const existing = tabs.find((t) => t.key === key);
    if (existing) {
      activeKey = existing.key;
      renderTabs();
      renderToolbarAndBanners();
      return { ok: true, reused: true, fileName: existing.fileName };
    }

    setLoading(true, `正在加载 ${cleanPath.split(/[/\\]/).pop()}...`);
    try {
      const res = await tablesApi.read({ filePath: cleanPath, projectName });
      if (!res?.ok) {
        notify(res?.error || '读取表格失败');
        return { ok: false, error: res?.error || '读取失败' };
      }

      if (Array.isArray(res.recent)) {
        recentItems = res.recent;
        renderEmptyAndRecentMenu();
      }

      const slotEl = document.createElement('div');
      slotEl.className = 'xte-canvas-slot is-active';
      dom.stage.appendChild(slotEl);

      const tab = {
        key,
        filePath: res.filePath,
        fileName: res.fileName,
        ext: res.ext,
        projectName: res.projectName || '',
        mtimeMs: res.mtimeMs || 0,
        warning: res.warning || '',
        baseWorkbookData: null,
        dirty: false,
        editingCell: false,
        editingCellRef: '',
        pendingAutoReload: false,
        aiUpdatedUnread: false,
        cellConflict: null,
        saving: false,
        lastSavedAt: 0,
        externalNotice: null,
        onlyMineEnabled: false,
        onlyMineColBySheet: {},
        onlyMineMatch: null,
        sheetInfo: null,
        slotEl,
        host: null,
      };
      tabs.push(tab);
      activeKey = tab.key;
      renderTabs();

      await mountOrReloadTab(tab, res, { isInitialOpen: true });
      renderTabs();
      renderToolbarAndBanners();
      return { ok: true, fileName: tab.fileName, filePath: tab.filePath };
    } finally {
      setLoading(false);
    }
  }

  async function reloadTabFromDisk(tab, { auto = false } = {}) {
    if (!tab) return false;
    const viewState = tab.host?.captureViewState?.() || null;
    const epoch = tab.editEpoch;
    setLoading(true, `正在刷新 ${tab.fileName}...`);
    try {
      const res = await tablesApi.read({ filePath: tab.filePath, projectName: tab.projectName });
      if (!res?.ok) {
        notify(res?.error || '重新读取表格失败');
        return false;
      }
      if (epoch !== tab.editEpoch || tab.editingCell || tab.saving || !tab.host) return false;
      const shouldMarkUnread = Boolean(auto && (!isPageVisible || tab.key !== activeKey));
      if (shouldMarkUnread) {
        tab.aiUpdatedUnread = true;
      }
      await mountOrReloadTab(tab, res, { isInitialOpen: false, preserveUnread: shouldMarkUnread });
      if (viewState && tab.host?.restoreViewState) {
        tab.host.restoreViewState(viewState);
        refreshSheetContext(tab);
        if (tab.onlyMineEnabled) {
          applyOnlyMineOnActiveSheet(tab, { silent: true });
        }
      }
      renderTabs();
      if (tab.key === activeKey) renderToolbarAndBanners();
      notify(auto ? `检测到「${tab.fileName}」磁盘更新，已自动刷新并保留当前视图位置` : `已刷新「${tab.fileName}」`);
      return true;
    } finally {
      setLoading(false);
    }
  }

  async function saveTab(tab, { forceMode = '' } = {}) {
    if (!tab || !tab.host || tab.saving) return { ok: false, reason: 'busy' };
    // 若策划正在单元格内打字未按回车直接按了 Ctrl+S，先自动提交当前活动编辑格
    if (typeof tab.host.commitActiveCellEdit === 'function') {
      if (await tab.host.commitActiveCellEdit() === false) {
        notify('未能提交当前单元格，请确认输入后重试');
        return { ok: false, reason: 'editing' };
      }
    }
    if (!tab.host || tab.saving) return { ok: false, reason: 'busy' };
    const savedEpoch = tab.editEpoch;
    const snapshot = cloneWorkbookBaseline(tab.host.getSnapshot());
    if (!snapshot) return { ok: false, reason: 'no-snapshot' };

    tab.saving = true;
    renderToolbarAndBanners();
    try {
      const res = await tablesApi.save({
        filePath: tab.filePath,
        workbookData: snapshot,
        expectedMtimeMs: tab.mtimeMs,
        expectedRevision: tab.revision,
        confirmedRevision: forceMode ? tab.cellConflict?.diskRevision : undefined,
        baseWorkbookData: tab.baseWorkbookData,
        forceMode,
      });
      if (res?.conflict) {
        tab.cellConflict = res;
        renderToolbarAndBanners();
        notify(res.message || '检测到磁盘同格修改冲突，请在顶部横幅选择保留方式');
        return { ok: false, conflict: res.conflict, details: res };
      }
      if (!res?.ok) {
        notify(res?.error || '保存表格失败');
        return { ok: false, error: res?.error };
      }
      if (tab.editEpoch !== savedEpoch || tab.editingCell || tab.host?.isCellEditing?.()) {
        // 已合并的外部修改尚未呈现在屏幕上时，下一次仍需做三方比较。
        if (!res.mergedWithExternal) {
          tab.baseWorkbookData = snapshot;
          tab.mtimeMs = res.mtimeMs;
          tab.revision = res.revision;
        }
        tab.dirty = true;
        syncTabLockState(tab);
        notify('已保存之前的修改，后续输入仍需保存');
        return { ok: true, pendingEdits: true };
      }
      tab.revision = res.revision;
      tab.dirty = false;
      tab.editingCell = false;
      tab.editingCellRef = '';
      tab.pendingAutoReload = false;
      tab.cellConflict = null;
      tab.aiUpdatedUnread = false;
      tab.mtimeMs = res.mtimeMs || tab.mtimeMs;
      tab.lastSavedAt = res.savedAt || Date.now();
      tab.externalNotice = null;

      if (res.mergedWithExternal && res.reloadedWorkbookData) {
        const viewState = tab.host?.captureViewState?.() || null;
        await mountOrReloadTab(
          tab,
          {
            filePath: tab.filePath,
            fileName: tab.fileName,
            ext: tab.ext,
            projectName: tab.projectName,
            mtimeMs: tab.mtimeMs,
            revision: tab.revision,
            warning: tab.warning,
            workbookData: res.reloadedWorkbookData,
          },
          { isInitialOpen: false },
        );
        if (viewState && tab.host?.restoreViewState) {
          tab.host.restoreViewState(viewState);
          refreshSheetContext(tab);
          if (tab.onlyMineEnabled) {
            applyOnlyMineOnActiveSheet(tab, { silent: true });
          }
        }
        notify(`已智能合并保存「${tab.fileName}」（同时保留磁盘新增的 ${res.preservedExternalCells || 0} 处更新）`);
      } else {
        tab.baseWorkbookData = cloneWorkbookBaseline(snapshot);
        syncTabLockState(tab, false);
        notify(`已保存「${tab.fileName}」`);
      }
      return {
        ok: true,
        savedAt: tab.lastSavedAt,
        mergedWithExternal: Boolean(res.mergedWithExternal),
        preservedExternalCells: Number(res.preservedExternalCells || 0),
      };
    } finally {
      tab.saving = false;
      renderTabs();
      if (tab.key === activeKey) renderToolbarAndBanners();
    }
  }

  function closeTab(key) {
    const idx = tabs.findIndex((t) => t.key === key);
    if (idx < 0) return;
    const tab = tabs[idx];
    if (tab.saving) return;
    if (tab.dirty || tab.editingCell || tab.host?.isCellEditing?.()) {
      const confirmed = window.confirm(`「${tab.fileName}」有未保存的修改，确定放弃修改并关闭吗？`);
      if (!confirmed) return;
    }
    try {
      tab.host?.dispose();
    } catch {
      // ignore
    }
    tab.slotEl.remove();
    tabs.splice(idx, 1);
    syncTabLockState(tab, true);
    tablesApi.watchStop(tab.filePath).catch(() => {});

    if (activeKey === key) {
      const next = tabs[idx] || tabs[idx - 1] || null;
      activeKey = next ? next.key : '';
    }
    renderTabs();
    renderToolbarAndBanners();
  }

  async function pickAndOpenLocalFile() {
    const picked = await tablesApi.pickFile();
    if (picked?.ok && !picked.canceled && picked.filePath) {
      await openFile(picked.filePath);
    }
  }

  // ─── 事件监听 ─────────────────────────────────────────────────────────────

  dom.btnOpenLocal.addEventListener('click', () => { void pickAndOpenLocalFile(); });

  dom.btnRecentToggle.addEventListener('click', (e) => {
    e.stopPropagation();
    recentDropdownOpen = !recentDropdownOpen;
    dom.recentMenu.classList.toggle('xte-hidden', !recentDropdownOpen);
    if (recentDropdownOpen) {
      tablesApi.recentList().then((res) => {
        if (res?.ok && Array.isArray(res.items)) {
          recentItems = res.items;
          renderEmptyAndRecentMenu();
        }
      });
    }
  });

  document.addEventListener('click', (e) => {
    if (recentDropdownOpen && !dom.recentMenu.contains(e.target) && !dom.btnRecentToggle.contains(e.target)) {
      recentDropdownOpen = false;
      dom.recentMenu.classList.add('xte-hidden');
    }
  });

  dom.tabs.addEventListener('click', (e) => {
    const closeBtn = e.target.closest('[data-tab-close]');
    if (closeBtn) {
      e.stopPropagation();
      closeTab(closeBtn.getAttribute('data-tab-close'));
      return;
    }
    const tabEl = e.target.closest('[data-tab-key]');
    if (tabEl) {
      activeKey = tabEl.getAttribute('data-tab-key') || '';
      const cur = getActiveTab();
      if (cur && cur.aiUpdatedUnread) {
        cur.aiUpdatedUnread = false;
      }
      renderTabs();
      renderToolbarAndBanners();
    }
  });

  dom.btnSave.addEventListener('click', () => {
    const tab = getActiveTab();
    if (tab) void saveTab(tab);
  });

  dom.btnReload.addEventListener('click', () => {
    const tab = getActiveTab();
    if (!tab) return;
    if (tab.dirty && !window.confirm(`「${tab.fileName}」存在未保存改动，确定从磁盘重新加载并覆盖当前编辑吗？`)) {
      return;
    }
    void reloadTabFromDisk(tab, { auto: false });
  });

  dom.btnReveal.addEventListener('click', () => {
    const tab = getActiveTab();
    if (tab) tablesApi.revealInExplorer(tab.filePath);
  });

  dom.btnOnlyMine.addEventListener('click', toggleOnlyMine);

  dom.ownerColSelect.addEventListener('change', () => {
    const tab = getActiveTab();
    if (!tab || !tab.sheetInfo) return;
    const colIdx = Number(dom.ownerColSelect.value);
    if (Number.isInteger(colIdx) && colIdx >= 0) {
      tab.onlyMineColBySheet[tab.sheetInfo.sheetId] = colIdx;
      if (tab.onlyMineEnabled) {
        applyOnlyMineOnActiveSheet(tab);
      }
    }
  });

  dom.btnUserChip.addEventListener('click', openSettings);

  dom.banner.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-banner-action]');
    if (!btn) return;
    const action = btn.getAttribute('data-banner-action');
    const tab = getActiveTab();
    if (action === 'reload-disk' && tab) {
      void reloadTabFromDisk(tab, { auto: false });
    } else if (action === 'smart-merge-save' && tab) {
      void saveTab(tab);
    } else if (action === 'force-merge-mine' && tab) {
      if (tab.cellConflict?.conflict === 'CELL_CONFLICT') void saveTab(tab, { forceMode: 'overwrite-conflicts' });
    } else if (action === 'dismiss-banner' && tab) {
      tab.externalNotice = null;
      renderToolbarAndBanners();
    } else if (action === 'open-settings') {
      missingUserPrompt = false;
      renderToolbarAndBanners();
      openSettings();
    } else if (action === 'dismiss-missing-user') {
      missingUserPrompt = false;
      renderToolbarAndBanners();
    } else if (action === 'dismiss-warning' && tab) {
      tab.warning = '';
      renderToolbarAndBanners();
    }
  });

  const handleRecentClick = async (e) => {
    const actionBtn = e.target.closest('[data-empty-action]');
    if (actionBtn) {
      const act = actionBtn.getAttribute('data-empty-action');
      if (act === 'open-local') {
        void pickAndOpenLocalFile();
      } else if (act === 'prune-recent') {
        const res = await tablesApi.recentPrune();
        if (res?.ok) {
          recentItems = res.items || [];
          renderEmptyAndRecentMenu();
          notify('已清理失效的最近打开路径');
        }
      }
      return;
    }

    const removeBtn = e.target.closest('[data-recent-remove]');
    if (removeBtn) {
      e.stopPropagation();
      const target = removeBtn.getAttribute('data-recent-remove');
      const res = await tablesApi.recentRemove(target);
      if (res?.ok) {
        recentItems = res.items || [];
        renderEmptyAndRecentMenu();
      }
      return;
    }

    const row = e.target.closest('[data-recent-open]');
    if (row) {
      const target = row.getAttribute('data-recent-open');
      if (target) void openFile(target);
    }
  };

  dom.emptyView.addEventListener('click', (e) => { void handleRecentClick(e); });
  dom.recentMenu.addEventListener('click', (e) => { void handleRecentClick(e); });

  // Ctrl+S / Cmd+S 保存当前激活表格（若正处于单元格输入态也会先自动提交编辑框再保存）
  window.addEventListener('keydown', (e) => {
    if (!isPageVisible) return;
    if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 's') {
      const tab = getActiveTab();
      if (!tab) return;
      e.preventDefault();
      if (tab.dirty || tab.editingCell || tab.host?.isCellEditing?.()) {
        void saveTab(tab);
      } else {
        notify(`「${tab.fileName}」已是最新保存状态`);
      }
    }
  });

  // 接收主进程推送的磁盘文件变更事件（AI 修改表格实时感知）
  tablesApi.onFileChanged((evt) => {
    if (!evt?.filePath) return;
    const key = normalizePathKey(evt.filePath);
    const tab = tabs.find((t) => t.key === key);
    if (!tab) return;
    if (evt.event === 'deleted') {
      tab.externalNotice = { type: 'deleted' };
      if (tab.key === activeKey) renderToolbarAndBanners();
      return;
    }
    // 关键保护：策划正在单元格输入框敲字（尚未按回车提交）时严禁销毁工作簿吞字，延迟至退出编辑框后再处理
    if (tab.editingCell || tab.host?.isCellEditing?.()) {
      tab.pendingAutoReload = true;
      if (tab.key === activeKey) renderToolbarAndBanners();
      return;
    }
    if (!tab.dirty) {
      void reloadTabFromDisk(tab, { auto: true });
    } else {
      tab.externalNotice = { type: 'changed' };
      renderTabs();
      if (tab.key === activeKey) renderToolbarAndBanners();
      notify(`「${tab.fileName}」磁盘内容已变化，已保留你的未保存修改（支持按 Ctrl+S 智能合并不同行改动）`);
    }
  });

  // 接收主进程推送的设置变更（使用者名称或自动只看自己清单修改后实时生效）
  tablesApi.onSettingsUpdated((nextSettings) => {
    if (!nextSettings) return;
    settings = nextSettings;
    if (settings.simpleMode?.userName?.trim()) {
      missingUserPrompt = false;
    }
    const tab = getActiveTab();
    if (tab && tab.onlyMineEnabled) {
      applyOnlyMineOnActiveSheet(tab, { silent: true });
    } else {
      renderToolbarAndBanners();
    }
  });

  // 初始化拉取设置与最近打开清单
  Promise.all([tablesApi.getSettings(), tablesApi.recentList()]).then(([st, rec]) => {
    if (st?.ok) {
      settings = { activeProfile: st.activeProfile, simpleMode: st.simpleMode };
    }
    if (rec?.ok && Array.isArray(rec.items)) {
      recentItems = rec.items;
    }
    renderEmptyAndRecentMenu();
    renderToolbarAndBanners();
  });

  return {
    openFile,
    saveActive(opts = {}) {
      const tab = getActiveTab();
      return tab ? saveTab(tab, opts) : Promise.resolve({ ok: false, reason: 'no-active-tab' });
    },
    setDarkMode(isDark) {
      const next = Boolean(isDark);
      if (next === darkMode) return;
      darkMode = next;
      for (const tab of tabs) {
        tab.host?.setDarkMode(darkMode);
      }
    },
    setVisible(visible) {
      isPageVisible = Boolean(visible);
      if (isPageVisible) {
        const cur = getActiveTab();
        if (cur && cur.aiUpdatedUnread) {
          cur.aiUpdatedUnread = false;
          renderTabs();
        }
        tablesApi.getSettings().then((st) => {
          if (st?.ok) {
            settings = { activeProfile: st.activeProfile, simpleMode: st.simpleMode };
            renderToolbarAndBanners();
          }
        });
        tablesApi.recentList().then((rec) => {
          if (rec?.ok && Array.isArray(rec.items)) {
            recentItems = rec.items;
            renderEmptyAndRecentMenu();
          }
        });
      }
    },
    toggleOnlyMine,
    getState() {
      const active = getActiveTab();
      return {
        darkMode,
        isPageVisible,
        unreadCount: tabs.filter((t) => Boolean(t.aiUpdatedUnread)).length,
        openTabs: tabs.map((t) => ({
          filePath: t.filePath,
          fileName: t.fileName,
          ext: t.ext,
          dirty: t.dirty,
          saving: t.saving,
          editingCell: Boolean(t.editingCell),
          editingCellRef: t.editingCellRef || '',
          aiUpdatedUnread: Boolean(t.aiUpdatedUnread),
          hasConflict: Boolean(t.cellConflict),
          conflictCode: t.cellConflict?.conflict || '',
          onlyMineEnabled: t.onlyMineEnabled,
          onlyMineMatch: t.onlyMineMatch,
          activeSheet: t.host?.workbook?.getActiveSheet?.()?.getSheetName?.() || '',
        })),
        activeFile: active?.filePath || '',
        recentCount: recentItems.length,
        userName: settings.simpleMode?.userName || '',
      };
    },
    /** 仅用于实机自动化验收：在当前激活表指定单元格写入值或切 Sheet */
    __debugGetActiveWorkbook() {
      return getActiveTab()?.host?.workbook || null;
    },
    __debugGetActiveTab() {
      return getActiveTab() || null;
    },
  };
}

window.XiaHuaTablesEditor = { create: createTablesEditor };
