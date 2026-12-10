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
      <div class="xte-tabbar">
        <div class="xte-tabs-scroll" data-xte="tabs"></div>
        <div class="xte-tabbar-right">
          <button type="button" class="xte-btn xte-btn-ghost" data-xte="btn-open-local" title="打开本地表格文件 (.xlsx / .csv)">+ 打开表格</button>
          <button type="button" class="xte-btn" data-xte="btn-recent-toggle" title="查看最近打开的表格记录">最近打开 ▾</button>
          <div class="xte-recent-menu xte-hidden" data-xte="recent-menu"></div>
        </div>
      </div>

      <div class="xte-toolbar xte-hidden" data-xte="toolbar">
        <div class="xte-toolbar-group">
          <button type="button" class="xte-btn xte-btn-primary" data-xte="btn-save" title="保存到本地磁盘 (Ctrl+S)">保存</button>
          <button type="button" class="xte-btn" data-xte="btn-reload" title="从磁盘重新读取当前表格">刷新</button>
          <button type="button" class="xte-btn xte-btn-ghost" data-xte="btn-reveal" title="在系统资源管理器中定位文件">定位文件</button>
          <span class="xte-save-status" data-xte="save-status">已同步</span>
        </div>
        <div class="xte-toolbar-group">
          <button type="button" class="xte-btn" data-xte="btn-only-mine" title="仅显示当前使用者负责的数据行（仅视图筛选，不修改真实单元格）">只看自己</button>
          <select class="xte-select" data-xte="owner-col-select" title="选择负责人筛选列"></select>
          <span class="xte-chip xte-hidden" data-xte="match-chip"></span>
          <span class="xte-divider"></span>
          <button type="button" class="xte-chip xte-chip-btn" data-xte="btn-user-chip" title="点击前往「设置 → 策划表格」修改使用者名称"></button>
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
    tabs: mountEl.querySelector('[data-xte="tabs"]'),
    btnOpenLocal: mountEl.querySelector('[data-xte="btn-open-local"]'),
    btnRecentToggle: mountEl.querySelector('[data-xte="btn-recent-toggle"]'),
    recentMenu: mountEl.querySelector('[data-xte="recent-menu"]'),
    toolbar: mountEl.querySelector('[data-xte="toolbar"]'),
    btnSave: mountEl.querySelector('[data-xte="btn-save"]'),
    btnReload: mountEl.querySelector('[data-xte="btn-reload"]'),
    btnReveal: mountEl.querySelector('[data-xte="btn-reveal"]'),
    saveStatus: mountEl.querySelector('[data-xte="save-status"]'),
    btnOnlyMine: mountEl.querySelector('[data-xte="btn-only-mine"]'),
    ownerColSelect: mountEl.querySelector('[data-xte="owner-col-select"]'),
    matchChip: mountEl.querySelector('[data-xte="match-chip"]'),
    btnUserChip: mountEl.querySelector('[data-xte="btn-user-chip"]'),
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

  function renderTabs() {
    dom.tabs.innerHTML = tabs
      .map((t) => {
        const isActive = t.key === activeKey;
        const isCsv = t.ext === 'CSV' || t.ext === 'TSV';
        return `
          <div class="xte-tab ${isActive ? 'is-active' : ''}" data-tab-key="${escapeHtml(t.key)}" title="${escapeHtml(t.filePath)}">
            <span class="xte-tab-ext ${isCsv ? 'is-csv' : ''}">${escapeHtml(t.ext)}</span>
            <span class="xte-tab-name">${escapeHtml(t.fileName)}</span>
            ${t.dirty ? '<span class="xte-tab-dirty" title="有未保存的修改"></span>' : ''}
            <button type="button" class="xte-tab-close" data-tab-close="${escapeHtml(t.key)}" title="关闭标签">×</button>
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
  }

  function renderToolbarAndBanners() {
    const tab = getActiveTab();
    dom.toolbar.classList.toggle('xte-hidden', !tab);

    if (!tab) {
      dom.banner.classList.add('xte-hidden');
      return;
    }

    // 保存状态
    dom.btnSave.disabled = tab.saving || !tab.dirty;
    dom.btnSave.textContent = tab.saving ? '保存中...' : '保存';
    dom.saveStatus.classList.toggle('is-dirty', tab.dirty);
    if (tab.saving) {
      dom.saveStatus.textContent = '正在写入磁盘...';
    } else if (tab.dirty) {
      dom.saveStatus.textContent = '未保存修改（Ctrl+S）';
    } else if (tab.lastSavedAt) {
      dom.saveStatus.textContent = `已保存 · ${new Date(tab.lastSavedAt).toLocaleTimeString('zh-CN', { hour12: false })}`;
    } else {
      dom.saveStatus.textContent = '已同步';
    }

    // 「只看自己」按钮与负责人列下拉
    const userName = settings.simpleMode?.userName?.trim() || '';
    dom.btnOnlyMine.classList.toggle('xte-btn-accent', tab.onlyMineEnabled);
    dom.btnOnlyMine.textContent = tab.onlyMineEnabled ? '只看自己 · 已开启' : '只看自己';

    dom.btnUserChip.textContent = userName ? `使用者：${userName}` : '未配置使用者（点击设置）';

    const info = tab.sheetInfo;
    const cols = info?.columns || [];
    const selectedCol = info && Number.isInteger(tab.onlyMineColBySheet[info.sheetId])
      ? tab.onlyMineColBySheet[info.sheetId]
      : info?.recommendedCol ?? -1;

    if (cols.length > 0) {
      const optionsHtml = [
        `<option value="-1" ${selectedCol < 0 ? 'selected' : ''}>选择负责人列...</option>`,
        ...cols.map((c) => {
          const rec = c.colIndex === info.recommendedCol ? '（自动识别）' : '';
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
        dom.matchChip.textContent = `匹配 ${tab.onlyMineMatch.matchedRows} / ${tab.onlyMineMatch.totalDataRows} 行`;
      }
    } else {
      dom.matchChip.classList.add('xte-hidden');
    }

    // 顶部状态提示横幅（优先级：磁盘外部冲突 > 未配置用户名引导 > .xlsm 提醒）
    if (tab.externalNotice?.type === 'changed') {
      dom.banner.className = 'xte-banner';
      dom.banner.innerHTML = `
        <span>检测到磁盘上的「${escapeHtml(tab.fileName)}」已被外部（如 AI 对话）修改，当前标签存在未保存改动。</span>
        <div class="xte-banner-actions">
          <button type="button" class="xte-btn xte-btn-primary" data-banner-action="reload-disk">从磁盘重新加载</button>
          <button type="button" class="xte-btn" data-banner-action="dismiss-banner">保留本地编辑</button>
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
      return '<div class="xte-recent-empty">暂无最近打开的表格记录。可在右侧「策划表格」面板双击任意表，或点击上方「+ 打开表格」。</div>';
    }
    return items
      .map((item) => {
        const isCsv = item.ext === 'CSV' || item.ext === 'TSV';
        return `
          <div class="xte-recent-row ${item.exists ? '' : 'is-missing'}" data-recent-open="${escapeHtml(item.filePath)}">
            <div class="xte-recent-main">
              <div class="xte-recent-top">
                <span class="xte-tab-ext ${isCsv ? 'is-csv' : ''}">${escapeHtml(item.ext)}</span>
                <span class="xte-recent-name">${escapeHtml(item.fileName)}</span>
                ${item.projectName ? `<span class="xte-recent-project">${escapeHtml(item.projectName)}</span>` : ''}
                ${item.exists ? '' : '<span class="xte-recent-missing-tag">路径已失效</span>'}
              </div>
              ${compact ? '' : `<div class="xte-recent-path" title="${escapeHtml(item.filePath)}">${escapeHtml(item.filePath)}</div>`}
            </div>
            <div class="xte-recent-right">
              <span class="xte-recent-time">${escapeHtml(formatRelativeTime(item.lastOpenedAt))}</span>
              <button type="button" class="xte-recent-remove" data-recent-remove="${escapeHtml(item.filePath)}" title="从最近打开移除">×</button>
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
        <div class="xte-hero-card">
          <div>
            <div class="xte-hero-title">策划表格工作台</div>
            <div class="xte-hero-desc">
              基于 Univer 官方开源引擎构建，支持 <code>.xlsx / .xlsm / .csv / .tsv</code> 编辑保存、磁盘变更感知与「只看自己」视图筛选。<br />
              可从对话页右侧「策划表格」目录树双击任意表格直接打开，或从下方快速继续编辑。
            </div>
          </div>
          <div class="xte-hero-actions">
            <button type="button" class="xte-btn xte-btn-primary" data-empty-action="open-local">打开本地表格</button>
          </div>
        </div>

        <div class="xte-recent-card">
          <div class="xte-recent-card-header">
            <span class="xte-recent-card-title">最近打开（${recentItems.length}）</span>
            <div>
              ${hasInvalid ? '<button type="button" class="xte-btn xte-btn-ghost" data-empty-action="prune-recent">清理失效路径</button>' : ''}
            </div>
          </div>
          <div class="xte-recent-list">
            ${renderRecentItemsMarkup(recentItems, false)}
          </div>
        </div>
      </div>
    `;

    dom.recentMenu.innerHTML = `
      <div class="xte-recent-menu-header">
        <span>最近打开的表格</span>
        ${hasInvalid ? '<button type="button" class="xte-btn xte-btn-ghost" style="height:22px;padding:0 6px;font-size:11px" data-empty-action="prune-recent">清理失效</button>' : ''}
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
      mtimeMs: Number(tab.mtimeMs || 0),
      closed: Boolean(closed),
    }).catch(() => {});
  }

  // ─── 文件打开 / 重新加载 / 保存 / 关闭 ────────────────────────────────────

  async function mountOrReloadTab(tab, payload, { isInitialOpen = false } = {}) {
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
    tab.warning = payload.warning || '';
    tab.dirty = false;
    tab.externalNotice = null;

    tab.host = mountUniverWorkbook(tab.slotEl, payload.workbookData, {
      darkMode,
      onDirtyChange: (isDirty) => {
        if (tab.dirty !== isDirty) {
          tab.dirty = isDirty;
          syncTabLockState(tab, false);
          renderTabs();
          if (tab.key === activeKey) renderToolbarAndBanners();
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
        dirty: false,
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
    const prevSheetName = tab.host?.workbook?.getActiveSheet?.()?.getSheetName?.() || '';
    setLoading(true, `正在刷新 ${tab.fileName}...`);
    try {
      const res = await tablesApi.read({ filePath: tab.filePath, projectName: tab.projectName });
      if (!res?.ok) {
        notify(res?.error || '重新读取表格失败');
        return false;
      }
      await mountOrReloadTab(tab, res, { isInitialOpen: false });
      if (prevSheetName && tab.host?.workbook) {
        const matchSheet = tab.host.workbook.getSheets?.().find((s) => s.getSheetName?.() === prevSheetName);
        if (matchSheet) {
          tab.host.runWithoutDirty(() => {
            tab.host.workbook.setActiveSheet(matchSheet);
          });
          refreshSheetContext(tab);
        }
      }
      renderTabs();
      if (tab.key === activeKey) renderToolbarAndBanners();
      notify(auto ? `检测到「${tab.fileName}」磁盘更新，已自动刷新` : `已刷新「${tab.fileName}」`);
      return true;
    } finally {
      setLoading(false);
    }
  }

  async function saveTab(tab) {
    if (!tab || !tab.host || tab.saving) return { ok: false, reason: 'busy' };
    const snapshot = tab.host.getSnapshot();
    if (!snapshot) return { ok: false, reason: 'no-snapshot' };

    tab.saving = true;
    renderToolbarAndBanners();
    try {
      const res = await tablesApi.save({
        filePath: tab.filePath,
        workbookData: snapshot,
      });
      if (!res?.ok) {
        notify(res?.error || '保存表格失败');
        return { ok: false, error: res?.error };
      }
      tab.dirty = false;
      tab.mtimeMs = res.mtimeMs || tab.mtimeMs;
      tab.lastSavedAt = res.savedAt || Date.now();
      tab.externalNotice = null;
      syncTabLockState(tab, false);
      notify(`已保存「${tab.fileName}」`);
      return { ok: true, savedAt: tab.lastSavedAt };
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
    if (tab.dirty) {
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

  // Ctrl+S / Cmd+S 保存当前激活表格
  window.addEventListener('keydown', (e) => {
    if (!isPageVisible) return;
    if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 's') {
      const tab = getActiveTab();
      if (!tab) return;
      e.preventDefault();
      if (tab.dirty) {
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
    if (!tab.dirty) {
      void reloadTabFromDisk(tab, { auto: true });
    } else {
      tab.externalNotice = { type: 'changed' };
      renderTabs();
      if (tab.key === activeKey) renderToolbarAndBanners();
      notify(`「${tab.fileName}」磁盘内容已变化，已保留你的未保存修改，请在顶部选择保留或重载`);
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
    saveActive() {
      const tab = getActiveTab();
      return tab ? saveTab(tab) : Promise.resolve({ ok: false, reason: 'no-active-tab' });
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
        openTabs: tabs.map((t) => ({
          filePath: t.filePath,
          fileName: t.fileName,
          ext: t.ext,
          dirty: t.dirty,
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
  };
}

window.XiaHuaTablesEditor = { create: createTablesEditor };
