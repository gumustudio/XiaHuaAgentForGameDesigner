(() => {
  const api = window.xiahuaAPI;

  const els = {
    // Header
    branchSwitcher: document.getElementById('branch-switcher'),
    branchLabel: document.getElementById('branch-label'),
    branchChevron: document.getElementById('branch-chevron'),
    branchDropdownMenu: document.getElementById('branch-dropdown-menu'),
    btnHelp: document.getElementById('btn-help'),
    headerTableSearch: document.getElementById('header-table-search'),
    headerSearchDropdown: document.getElementById('header-search-dropdown'),
    modeButtons: Array.from(document.querySelectorAll('.mode-btn')),
    btnModeTables: document.getElementById('mode-tables'),
    btnModeFlowchart: document.getElementById('mode-flowchart'),
    btnModeBrowser: document.getElementById('mode-browser'),
    btnDshStatus: document.getElementById('btn-dsh-status'),
    statusText: document.getElementById('status-text'),

    // Main stage & layers
    dshWebview: document.getElementById('dsh-webview'),
    dshOverlay: document.getElementById('dsh-overlay'),
    dshSpinner: document.getElementById('dsh-spinner'),
    dshOverlayTitle: document.getElementById('dsh-overlay-title'),
    dshOverlayDesc: document.getElementById('dsh-overlay-desc'),
    dshOverlayLogs: document.getElementById('dsh-overlay-logs'),
    dshOverlayActions: document.getElementById('dsh-overlay-actions'),
    btnRetryDsh: document.getElementById('btn-retry-dsh'),
    tablesLayer: document.getElementById('tables-layer'),
    flowchartLayer: document.getElementById('flowchart-layer'),
    browserLayer: document.getElementById('browser-layer'),

    // Popover & Modal & Toast
    dshPopover: document.getElementById('dsh-popover'),
    popStatusTag: document.getElementById('pop-status-tag'),
    popModel: document.getElementById('pop-model'),
    popPort: document.getElementById('pop-port'),
    popBootMode: document.getElementById('pop-boot-mode'),
    popLogs: document.getElementById('pop-logs'),
    btnReloadWebview: document.getElementById('btn-reload-webview'),
    btnRestartDsh: document.getElementById('btn-restart-dsh'),
    btnOpenBrowser: document.getElementById('btn-open-browser'),
    btnQuitApp: document.getElementById('btn-quit-app'),
    modalBackdrop: document.getElementById('modal-backdrop'),
    modalCard: document.querySelector('#modal-backdrop .modal-card'),
    modalTitle: document.getElementById('modal-title'),
    modalBody: document.getElementById('modal-body'),
    modalClose: document.getElementById('modal-close'),
    toast: document.getElementById('toast'),
  };

  let currentMode = 'chat';
  let currentDshState = { status: 'starting', url: '', port: 0, error: '', logs: [] };
  let appMeta = {
    version: '1.0.1',
    milestone: 'XiaHua Desktop',
    mainRoot: '',
    dshHome: '',
    patchFile: '',
    defaultModel: 'zai-coding-cn / glm-5.3-flash',
    webviewPreloadUrl: '',
    smokeOpenTables: false,
    smokeTablesMode: '',
    smokeTablesEditor: '',
    smokeFlowBrowser: '',
    smokeNewChat: false,
    smokeSettingsTab: '',
    smokeSkillsPanel: false,
    smokeSlashSkills: false,
    smokeHelpModal: false,
    smokeBranchDropdown: false,
  };
  let loadedDshUrl = '';
  let webviewNotifiedReady = false;
  let syncTimer = null;
  let toastTimer = null;
  let tablesEditor = null;
  let tablesBundlePromise = null;
  let flowchartEditor = null;
  let flowchartBundlePromise = null;
  let cachedProjectTables = null;
  let branchState = { loaded: false, activeProfileId: '', activeProfile: null, profiles: [] };
  let branchStateSig = '';
  let branchMenuOpen = false;
  let branchSwitching = false;
  let browserDock = null;

  function showToast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.remove('hidden');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.classList.add('hidden');
    }, 2400);
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function openModal(title, htmlContent, opts = {}) {
    els.modalTitle.textContent = title;
    els.modalBody.innerHTML = htmlContent;
    els.modalCard?.classList.toggle('is-wide', Boolean(opts.wide));
    els.modalBackdrop.classList.remove('hidden');
  }

  function closeModal() {
    els.modalBackdrop.classList.add('hidden');
    els.modalCard?.classList.remove('is-wide');
  }

  function loadTablesEditorAssets() {
    if (tablesBundlePromise) return tablesBundlePromise;
    tablesBundlePromise = new Promise((resolve, reject) => {
      if (!document.querySelector('link[data-xiahua-tables-css]')) {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = 'tables-editor.bundle.css';
        link.dataset.xiahuaTablesCss = '1';
        document.head.appendChild(link);
      }
      if (window.XiaHuaTablesEditor?.create) {
        resolve();
        return;
      }
      const script = document.createElement('script');
      script.src = 'tables-editor.bundle.js';
      script.onload = () => resolve();
      script.onerror = () => reject(new Error('无法加载 tables-editor.bundle.js，请先在 xiahua-desktop 目录运行 npm run build:tables'));
      document.body.appendChild(script);
    });
    return tablesBundlePromise;
  }

  function loadFlowchartEditorAssets() {
    if (flowchartBundlePromise) return flowchartBundlePromise;
    flowchartBundlePromise = new Promise((resolve, reject) => {
      if (!document.querySelector('link[data-xiahua-flowchart-css]')) {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = 'flowchart-editor.bundle.css';
        link.dataset.xiahuaFlowchartCss = '1';
        document.head.appendChild(link);
      }
      if (window.XiaHuaFlowchartEditor?.create) {
        resolve();
        return;
      }
      const script = document.createElement('script');
      script.src = 'flowchart-editor.bundle.js';
      script.onload = () => resolve();
      script.onerror = () => reject(new Error('无法加载 flowchart-editor.bundle.js，请先运行 build-flowchart-editor.mjs'));
      document.body.appendChild(script);
    });
    return flowchartBundlePromise;
  }

  function updateTablesModeUnreadDot(unreadCount, latestFileName = '') {
    const tablesBtn = els.btnModeTables || els.modeButtons.find((btn) => btn.dataset.mode === 'tables');
    if (!tablesBtn) return;
    const hasUnread = Number(unreadCount || 0) > 0 && currentMode !== 'tables';
    tablesBtn.classList.toggle('has-unread-dot', hasUnread);
    tablesBtn.title = hasUnread
      ? `独立表格工作台（AI 刚刚更新了表格${latestFileName ? `：${latestFileName}` : ''}，点击切换查看）`
      : '独立表格工作台（Univer）';
  }

  function updateFlowchartModeUnreadDot(unreadCount, latestFileName = '') {
    const flowBtn = els.btnModeFlowchart || els.modeButtons.find((btn) => btn.dataset.mode === 'flowchart');
    if (!flowBtn) return;
    const hasUnread = Number(unreadCount || 0) > 0 && currentMode !== 'flowchart';
    flowBtn.classList.toggle('has-unread-dot', hasUnread);
    flowBtn.title = hasUnread
      ? `独立流程图工作台（AI 刚刚生成/更新了流程图${latestFileName ? `：${latestFileName}` : ''}，点击切换查看）`
      : '独立流程图工作台（支持 AI 实时生成更新与 Mermaid / PNG 导出）';
  }

  async function ensureFlowchartEditorMounted() {
    if (flowchartEditor) return flowchartEditor;
    await loadFlowchartEditorAssets();
    if (!flowchartEditor && window.XiaHuaFlowchartEditor?.create) {
      flowchartEditor = window.XiaHuaFlowchartEditor.create(els.flowchartLayer, {
        showToast,
        isDark: () => document.body.hasAttribute('data-ds-dark-theme'),
        isVisible: () => currentMode === 'flowchart',
        onUnreadUpdateChange: (count, latestFile) => updateFlowchartModeUnreadDot(count, latestFile),
      });
      window.__XIAHUA_FLOWCHART_EDITOR__ = flowchartEditor;
    }
    return flowchartEditor;
  }

  async function ensureTablesEditorMounted() {
    if (tablesEditor) return tablesEditor;
    await loadTablesEditorAssets();
    if (!tablesEditor && window.XiaHuaTablesEditor?.create) {
      tablesEditor = window.XiaHuaTablesEditor.create(els.tablesLayer, {
        showToast,
        isDark: () => document.body.hasAttribute('data-ds-dark-theme'),
        isVisible: () => currentMode === 'tables',
        openDesignTablesSettings: () => openDshSettingsTab('xiahua-design-tables'),
        onUnreadUpdateChange: (count) => updateTablesModeUnreadDot(count),
      });
      window.__XIAHUA_TABLES_EDITOR__ = tablesEditor;
    }
    return tablesEditor;
  }

  async function openTableInStandaloneEditor(filePath, opts = {}) {
    setMode('tables');
    try {
      const editor = await ensureTablesEditorMounted();
      if (!editor) {
        showToast('表格编辑器初始化失败');
        return { ok: false, error: 'init-failed' };
      }
      return await editor.openFile(filePath, opts);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '加载表格编辑器失败');
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  function hideSearchDropdown() {
    els.headerSearchDropdown?.classList.add('hidden');
  }

  function updateBrowserModeIndicator({ aiOperating = false, hasUnread = false, action = '' } = {}) {
    const browserBtn = els.btnModeBrowser;
    if (!browserBtn) return;
    const showOperating = Boolean(aiOperating) && currentMode !== 'browser';
    const showUnread = !showOperating && Boolean(hasUnread) && currentMode !== 'browser';
    browserBtn.classList.toggle('is-ai-operating', showOperating);
    browserBtn.classList.toggle('has-unread-dot', showUnread);
    if (showOperating) {
      browserBtn.title = `独立浏览器工作台（虾滑正在后台操作网页${action ? `：${action}` : ''}，点击可查看或人工接管）`;
    } else if (showUnread) {
      browserBtn.title = '独立浏览器工作台（有新打开的网页，点击切换查看）';
    } else {
      browserBtn.title = '独立浏览器工作台（持久保留登录态，支持 AI 操控与提取表格）';
    }
  }

  function setMode(mode) {
    currentMode = mode;
    hideSearchDropdown();

    els.modeButtons.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mode === mode);
    });

    if (mode === 'chat') {
      els.tablesLayer.classList.add('is-inactive');
      els.flowchartLayer?.classList.add('is-inactive');
      tablesEditor?.setVisible(false);
      flowchartEditor?.setVisible(false);
      browserDock?.setVisible(false);
      try {
        els.dshWebview.focus();
      } catch {
        // ignore
      }
      return;
    }

    if (mode === 'tables') {
      els.tablesLayer.classList.remove('is-inactive');
      els.flowchartLayer?.classList.add('is-inactive');
      flowchartEditor?.setVisible(false);
      browserDock?.setVisible(false);
      updateTablesModeUnreadDot(0);
      void ensureTablesEditorMounted()
        .then((editor) => {
          if (!editor) return;
          editor.setDarkMode(document.body.hasAttribute('data-ds-dark-theme'));
          editor.setVisible(currentMode === 'tables');
        })
        .catch((err) => {
          showToast(err instanceof Error ? err.message : '加载表格编辑器失败');
        });
      return;
    }

    if (mode === 'flowchart') {
      els.tablesLayer.classList.add('is-inactive');
      tablesEditor?.setVisible(false);
      browserDock?.setVisible(false);
      els.flowchartLayer?.classList.remove('is-inactive');
      updateFlowchartModeUnreadDot(0);
      void ensureFlowchartEditorMounted()
        .then((editor) => {
          if (!editor) return;
          editor.setDarkMode(document.body.hasAttribute('data-ds-dark-theme'));
          editor.setVisible(currentMode === 'flowchart');
        })
        .catch((err) => {
          showToast(err instanceof Error ? err.message : '加载流程图工作台失败');
        });
      return;
    }

    if (mode === 'browser') {
      els.tablesLayer.classList.add('is-inactive');
      els.flowchartLayer?.classList.add('is-inactive');
      tablesEditor?.setVisible(false);
      flowchartEditor?.setVisible(false);
      browserDock?.setVisible(true);
      updateBrowserModeIndicator({ aiOperating: false, hasUnread: false });
      return;
    }
  }

  async function invokeDshTablesBridge(expr) {
    const currentUrl = els.dshWebview.getURL ? els.dshWebview.getURL() : '';
    if (!currentUrl || !currentUrl.startsWith('http://127.0.0.1')) {
      return { ok: false, reason: 'not-ready' };
    }
    try {
      return await els.dshWebview.executeJavaScript(expr);
    } catch (err) {
      return { ok: false, reason: err instanceof Error ? err.message : String(err) };
    }
  }

  // 自动同步 DSH 的深浅主题（联动 Univer darkMode）+ 活跃项目分支状态 + 右侧「流程图 / 浏览器」激活态
  async function syncStateFromDsh() {
    const res = await invokeDshTablesBridge(`(() => {
      const isDark = Boolean(document.body && document.body.hasAttribute('data-ds-dark-theme'));
      const settingsBridge = window.__XIAHUA_SETTINGS_BRIDGE__;
      const profilesState = settingsBridge && typeof settingsBridge.getProfilesState === 'function'
        ? settingsBridge.getProfilesState()
        : (settingsBridge && typeof settingsBridge.getActiveProfile === 'function'
          ? (() => {
            const activeProfile = settingsBridge.getActiveProfile();
            return {
              loaded: Boolean(activeProfile),
              activeProfileId: activeProfile?.id || '',
              activeProfile,
              profiles: activeProfile ? [activeProfile] : [],
            };
          })()
          : null);
      const flowBridge = window.__XIAHUA_FLOWCHART_BRIDGE__;
      const flowchart = flowBridge && typeof flowBridge.getState === 'function' ? flowBridge.getState() : null;
      return { ok: true, isDark, profilesState, flowchart };
    })()`);
    if (!res || !res.ok) return;
    const isDark = Boolean(res.isDark);
    document.body.toggleAttribute('data-ds-dark-theme', isDark);
    tablesEditor?.setDarkMode(isDark);
    flowchartEditor?.setDarkMode(isDark);
    if (res.profilesState) {
      updateBranchSwitcherUI(res.profilesState);
    }
  }

  function positionBranchMenu() {
    if (!els.branchSwitcher || !els.branchDropdownMenu) return;
    const rect = els.branchSwitcher.getBoundingClientRect();
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - 276));
    els.branchDropdownMenu.style.left = `${Math.round(left)}px`;
    els.branchDropdownMenu.style.top = `${Math.round(rect.bottom + 6)}px`;
  }

  function closeBranchMenu() {
    if (!branchMenuOpen) return;
    branchMenuOpen = false;
    els.branchDropdownMenu?.classList.add('hidden');
    els.branchSwitcher?.classList.remove('is-open');
    if (branchState.profiles.length > 1) {
      els.branchSwitcher?.setAttribute('aria-expanded', 'false');
    }
  }

  function renderBranchMenu() {
    if (!els.branchDropdownMenu) return;
    if (branchSwitching) {
      els.branchDropdownMenu.innerHTML = '<div class="branch-menu-status">正在切换分支...</div>';
      return;
    }
    const profiles = branchState.profiles || [];
    const activeId = branchState.activeProfileId;
    const itemsHtml = profiles
      .map((p) => {
        const isActive = p.id === activeId;
        const folderText = p.excelFolder || p.projectFolder || '未配置目录';
        const checkSvg = isActive
          ? '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 8.5 6.6 11.6 12.6 4.8" /></svg>'
          : '';
        return `
          <button
            type="button"
            class="branch-menu-item ${isActive ? 'is-active' : ''}"
            role="menuitemradio"
            aria-checked="${isActive ? 'true' : 'false'}"
            data-branch-id="${escapeHtml(p.id)}"
            title="${escapeHtml(folderText)}"
          >
            <span class="branch-menu-check">${checkSvg}</span>
            <span class="branch-menu-main">
              <span class="branch-menu-name">${escapeHtml(p.name)}</span>
              <span class="branch-menu-path">${escapeHtml(folderText)}</span>
            </span>
          </button>
        `;
      })
      .join('');

    els.branchDropdownMenu.innerHTML = `
      <div class="branch-menu-head">切换分支</div>
      ${itemsHtml}
      <div class="branch-menu-sep"></div>
      <button type="button" class="branch-menu-manage" role="menuitem" data-branch-manage="1">
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M3 4.5h10M3 8h10M3 11.5h10" />
          <circle cx="5.5" cy="4.5" r="1.3" fill="var(--dsw-alias-bg-layer-2)" />
          <circle cx="10.5" cy="8" r="1.3" fill="var(--dsw-alias-bg-layer-2)" />
          <circle cx="6.5" cy="11.5" r="1.3" fill="var(--dsw-alias-bg-layer-2)" />
        </svg>
        <span>管理分支...</span>
      </button>
    `;
  }

  function openBranchMenu() {
    if (branchState.profiles.length <= 1 || !els.branchDropdownMenu || !els.branchSwitcher) return;
    els.dshPopover?.classList.add('hidden');
    hideSearchDropdown();
    branchMenuOpen = true;
    renderBranchMenu();
    positionBranchMenu();
    els.branchDropdownMenu.classList.remove('hidden');
    els.branchSwitcher.classList.add('is-open');
    els.branchSwitcher.setAttribute('aria-expanded', 'true');
  }

  function toggleBranchMenu() {
    if (branchState.profiles.length <= 1) return;
    if (branchMenuOpen) {
      closeBranchMenu();
    } else {
      openBranchMenu();
    }
  }

  window.__xiahuaEditStatus = async () => {
    const knowledge = await invokeDshTablesBridge('window.__XIAHUA_KNOWLEDGE_BRIDGE__?.editStatus?.() || {}');
    const tables = tablesEditor?.getState()?.openTabs || [];
    const chart = flowchartEditor?.getState();
    const pending = [];
    if (tables.some(tab => tab.dirty || tab.editingCell)) pending.push('表格');
    if (chart?.dirty) pending.push('流程图');
    if (knowledge?.dirty || knowledge?.ok === false && knowledge?.reason !== 'not-ready') pending.push('知识库');
    return { pending, saving: Boolean(knowledge?.saving || chart?.saving || tables.some(tab => tab.saving)) };
  };

  async function switchBranchProfile(profileId) {
    if (branchSwitching) return;
    if (!profileId || profileId === branchState.activeProfileId) {
      closeBranchMenu();
      return;
    }
    const target = branchState.profiles.find((p) => p.id === profileId);
    const edits = await window.__xiahuaEditStatus();
    if (edits.saving || edits.pending.some(name => name !== '表格')) {
      closeBranchMenu();
      showToast('请先保存当前修改再切换分支');
      return;
    }
    branchSwitching = true;
    renderBranchMenu();
    try {
      const serializedId = JSON.stringify(profileId);
      const res = await invokeDshTablesBridge(`(async () => {
        const sb = window.__XIAHUA_SETTINGS_BRIDGE__;
        if (!sb || typeof sb.switchProfile !== 'function') {
          return { ok: false, error: '设置桥接尚未就绪' };
        }
        return await sb.switchProfile(${serializedId});
      })()`);
      if (!res?.ok) {
        showToast(res?.error || '切换分支失败');
      } else {
        cachedProjectTables = null;
        closeBranchMenu();
        await syncStateFromDsh();
        showToast(`已切换分支：${res.activeProfile?.name || target?.name || ''}`);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '切换分支失败');
    } finally {
      branchSwitching = false;
      if (branchMenuOpen) renderBranchMenu();
    }
  }

  function updateBranchSwitcherUI(nextState) {
    if (!els.branchSwitcher || !els.branchLabel || !nextState) return;
    const profiles = Array.isArray(nextState.profiles) ? nextState.profiles : [];
    const activeProfile = nextState.activeProfile || profiles.find((p) => p.id === nextState.activeProfileId) || profiles[0] || null;
    const normalized = {
      loaded: Boolean(nextState.loaded),
      activeProfileId: activeProfile?.id || nextState.activeProfileId || '',
      activeProfile,
      profiles,
    };
    const sig = JSON.stringify(normalized);
    if (sig === branchStateSig) return;
    branchStateSig = sig;
    branchState = normalized;

    const activeName = activeProfile?.name || '默认环境';
    const hasMulti = profiles.length > 1;
    els.branchLabel.textContent = activeName;

    if (hasMulti) {
      els.branchSwitcher.classList.remove('is-static');
      els.branchSwitcher.classList.add('is-dropdown');
      els.branchSwitcher.setAttribute('role', 'button');
      els.branchSwitcher.setAttribute('tabindex', '0');
      els.branchSwitcher.setAttribute('aria-haspopup', 'menu');
      els.branchSwitcher.setAttribute('aria-expanded', String(branchMenuOpen));
      els.branchSwitcher.title = `当前分支：${activeName}（点击下拉切换）`;
      els.branchChevron?.classList.remove('hidden');
      if (branchMenuOpen) renderBranchMenu();
    } else {
      closeBranchMenu();
      els.branchSwitcher.classList.remove('is-dropdown', 'is-open');
      els.branchSwitcher.classList.add('is-static');
      els.branchSwitcher.removeAttribute('role');
      els.branchSwitcher.removeAttribute('tabindex');
      els.branchSwitcher.removeAttribute('aria-haspopup');
      els.branchSwitcher.removeAttribute('aria-expanded');
      els.branchSwitcher.title = `当前分支：${activeName}`;
      els.branchChevron?.classList.add('hidden');
    }
  }

  async function openStandaloneFlowchart(fileName = '', targetCwd = '') {
    setMode('flowchart');
    const editor = await ensureFlowchartEditorMounted().catch(() => null);
    if (editor && (fileName || targetCwd)) {
      await editor.openFile(fileName, targetCwd);
    }
  }

  function openStandaloneBrowser(url = '') {
    if (browserDock) {
      if (url) {
        void browserDock.openUrl(url, { waitForLoad: false, switchToBrowser: true });
      } else {
        setMode('browser');
      }
      return;
    }
    setMode('browser');
  }

  function startDshSync() {
    if (syncTimer) return;
    syncStateFromDsh();
    syncTimer = setInterval(() => {
      if (!document.hidden) syncStateFromDsh();
    }, 1200);
  }

  async function openDshTablesWithQuery(query) {
    if (currentMode !== 'chat') setMode('chat');
    const serialized = JSON.stringify(String(query || ''));
    const res = await invokeDshTablesBridge(`(() => {
      const bridge = window.__XIAHUA_TABLES_BRIDGE__;
      if (!bridge) return { ok: false, reason: 'bridge-missing' };
      return bridge.openTables(${serialized});
    })()`);
    if (!res?.ok) {
      showToast('正在等待策划表格面板就绪...');
    }
  }

  async function renderTablesQuickSearch(query) {
    if (!api?.tables?.listProjectFiles || !els.headerSearchDropdown) return;
    const needle = String(query || '').trim().toLowerCase();
    if (!cachedProjectTables) {
      const res = await api.tables.listProjectFiles();
      cachedProjectTables = res?.ok ? res : { profileName: '', files: [] };
    }
    const files = cachedProjectTables.files || [];
    const matched = (needle
      ? files.filter((f) => f.fileName.toLowerCase().includes(needle) || f.relPath.toLowerCase().includes(needle))
      : files
    ).slice(0, 14);

    if (matched.length === 0) {
      els.headerSearchDropdown.innerHTML = `<div class="header-search-empty">${needle ? '未找到匹配的项目表格' : '当前项目环境暂无配置表'}</div>`;
    } else {
      els.headerSearchDropdown.innerHTML = matched
        .map(
          (f) => `
            <button type="button" class="header-search-item" data-quick-open="${escapeHtml(f.filePath)}" title="${escapeHtml(f.relPath)}">
              <span class="header-search-item-name">${escapeHtml(f.relPath)}</span>
              <span class="header-search-item-ext">${escapeHtml(f.ext)}</span>
            </button>
          `,
        )
        .join('');
    }
    els.headerSearchDropdown.classList.remove('hidden');
  }

  function renderDshState(state) {
    currentDshState = state || currentDshState;
    const { status, url, port, error, logs = [], bootMode, readyMs } = currentDshState;
    const recentLogs = logs.slice(-16).join('\n') || '等待本地引擎输出...';

    els.btnDshStatus.classList.remove('is-starting', 'is-connected', 'is-error');
    els.popStatusTag.classList.remove('is-connected', 'is-error');

    els.popPort.textContent = port ? `127.0.0.1:${port}` : '-';
    if (els.popBootMode) {
      const modeLabel = bootMode === 'prebuilt' ? '预编译 + V8 缓存' : bootMode === 'external' ? '外部实例' : '源码模式';
      els.popBootMode.textContent = readyMs > 0 ? `${modeLabel}（${(readyMs / 1000).toFixed(1)}s）` : modeLabel;
    }
    els.popLogs.textContent = recentLogs;
    els.dshOverlayLogs.textContent = recentLogs;

    if (status === 'connected' && url) {
      els.btnDshStatus.classList.add('is-connected');
      els.statusText.textContent = '引擎已连接';
      els.popStatusTag.classList.add('is-connected');
      els.popStatusTag.textContent = '已连接';

      if (loadedDshUrl !== url) {
        loadedDshUrl = url;
        els.dshOverlayTitle.textContent = '正在加载虾滑工作台...';
        els.dshOverlayDesc.textContent = '已连接本地会话服务，正在完成首屏渲染';
        els.dshSpinner.classList.remove('hidden');
        els.dshOverlayActions.classList.add('hidden');
        if (appMeta.webviewPreloadUrl && !els.dshWebview.getAttribute('preload')) {
          els.dshWebview.setAttribute('preload', appMeta.webviewPreloadUrl);
        }
        els.dshWebview.setAttribute('src', url);
      }
    } else if (status === 'error') {
      els.btnDshStatus.classList.add('is-error');
      els.statusText.textContent = '引擎连接异常';
      els.popStatusTag.classList.add('is-error');
      els.popStatusTag.textContent = '异常';

      els.dshOverlay.classList.remove('hidden');
      els.dshSpinner.classList.add('hidden');
      els.dshOverlayTitle.textContent = '本地 AI 引擎启动失败';
      els.dshOverlayDesc.textContent = error || '请检查本地 .env 配置与 Node 环境后重试。';
      els.dshOverlayActions.classList.remove('hidden');
    } else {
      els.btnDshStatus.classList.add('is-starting');
      els.statusText.textContent = '引擎启动中...';
      els.popStatusTag.textContent = '启动中';

      els.dshOverlay.classList.remove('hidden');
      els.dshSpinner.classList.remove('hidden');
      els.dshOverlayTitle.textContent = '正在启动虾滑 AI 引擎...';
      els.dshOverlayDesc.textContent = '正在初始化本地会话服务、GLM-5.3-Flash 模型与表格插件';
      els.dshOverlayActions.classList.add('hidden');
    }
  }

  // Webview lifecycle events
  els.dshWebview.addEventListener('did-finish-load', () => {
    const currentUrl = els.dshWebview.getURL ? els.dshWebview.getURL() : '';
    if (currentUrl && currentUrl.startsWith('http://127.0.0.1')) {
      els.dshOverlay.classList.add('hidden');
      startDshSync();
      if (appMeta.smokeBranchDropdown) {
        const pollBranch = (attemptsLeft) => {
          void syncStateFromDsh().then(() => {
            if (branchState.loaded || attemptsLeft <= 0) {
              if (branchState.profiles.length > 1) {
                openBranchMenu();
              }
              console.log('[SMOKE_BRANCH_STATE]', JSON.stringify({
                count: branchState.profiles.length,
                activeName: branchState.activeProfile?.name || '',
                menuOpen: branchMenuOpen,
                isStatic: els.branchSwitcher?.classList.contains('is-static'),
                isDropdown: els.branchSwitcher?.classList.contains('is-dropdown'),
              }));
              if (!webviewNotifiedReady) {
                webviewNotifiedReady = true;
                api?.notifyWebviewReady();
              }
              return;
            }
            setTimeout(() => pollBranch(attemptsLeft - 1), 300);
          });
        };
        setTimeout(() => pollBranch(25), 500);
        return;
      }
      if (appMeta.smokeHelpModal) {
        setTimeout(() => {
          openQuickStartGuide();
          if (!webviewNotifiedReady) {
            webviewNotifiedReady = true;
            api?.notifyWebviewReady();
          }
        }, 600);
        return;
      }
      if (appMeta.smokeSkillsPanel) {
        const pollSkills = (attemptsLeft) => {
          invokeDshTablesBridge(`(() => {
            const kb = window.__XIAHUA_SKILLS_BRIDGE__;
            if (!kb) return { ok: false, reason: 'waiting-skills-bridge' };
            const previewBtn = Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').trim() === '继续' && b.closest('[role="dialog"], [class*="modal"], [class*="Modal"]'));
            if (previewBtn) {
              previewBtn.click();
              return { ok: false, reason: 'dismissing-preview-notice' };
            }
            if (!document.querySelector('.xhk-page')) {
              kb.openPanel();
              return { ok: false, reason: 'opening-skills-panel' };
            }
            const snap = kb.getSnapshot();
            if (!snap || !snap.loaded) return { ok: false, reason: 'loading-skills' };
            const sidebarButtons = Array.from(document.querySelectorAll('aside button, nav button'))
              .map((b) => (b.textContent || '').trim())
              .filter(Boolean);
            return { ok: true, summary: snap.summary, nativeSkills: snap.nativeSkills, sidebarHasSkill: sidebarButtons.includes('技能') };
          })()`).then((res) => {
            if (res?.ok) {
              console.log('[SMOKE_SKILLS_PANEL]', JSON.stringify(res));
              if (!webviewNotifiedReady) {
                webviewNotifiedReady = true;
                api?.notifyWebviewReady();
              }
              return;
            }
            if (attemptsLeft > 0) {
              setTimeout(() => pollSkills(attemptsLeft - 1), 350);
            } else if (!webviewNotifiedReady) {
              console.log('[SMOKE_SKILLS_TIMEOUT]', JSON.stringify(res));
              webviewNotifiedReady = true;
              api?.notifyWebviewReady();
            }
          });
        };
        setTimeout(() => pollSkills(40), 900);
      } else if (appMeta.smokeSlashSkills) {
        // 实机端到端验证：新建测试技能 -> 聊天框输入 / 立刻出现 -> 停用 -> 聊天框输入 / 立刻消失（零重启）
        const runSlashLoop = async () => {
          const waitForBridge = async (retries = 35) => {
            for (let i = 0; i < retries; i++) {
              const r = await invokeDshTablesBridge(`Boolean(window.__XIAHUA_SKILLS_BRIDGE__)`);
              if (r === true) return true;
              await new Promise((res) => setTimeout(res, 300));
            }
            return false;
          };
          const ok = await waitForBridge();
          if (!ok) {
            console.log('[SMOKE_SLASH_RESULT]', JSON.stringify({ ok: false, reason: 'bridge-missing' }));
            if (!webviewNotifiedReady) { webviewNotifiedReady = true; api?.notifyWebviewReady(); }
            return;
          }
          const result = await invokeDshTablesBridge(`(async () => {
            const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
            const post = (p, body) => fetch('/xiahua/skills/' + p, {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(body),
            }).then((r) => r.json());

            const newBtn = Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').includes('新会话'));
            if (newBtn) newBtn.click();
            await sleep(800);

            const testName = 'smoke-hot-skill';
            await post('delete', { id: 'user:' + testName }).catch(() => {});
            await sleep(300);

            const openSlashAndRead = async (clearAfter = true) => {
              const ed = document.querySelector('[contenteditable="true"]');
              if (!ed) return [];
              ed.focus();
              document.execCommand('insertText', false, '/');
              await sleep(950);
              const items = Array.from(document.querySelectorAll('[role="listbox"] [role="option"]'))
                .map((el) => (el.textContent || '').trim())
                .filter(Boolean);
              if (clearAfter) {
                ed.focus();
                ed.dispatchEvent(new InputEvent('beforeinput', { inputType: 'deleteContentBackward', bubbles: true, cancelable: true }));
                await sleep(300);
              }
              return items;
            };

            // 1. 新建自定义技能 -> 同会话按 '/' 立即出现 smoke-hot-skill 与 office
            const created = await post('create', {
              name: testName,
              description: '热刷新实时验证技能',
              modelInvocable: true,
            });
            await sleep(750);
            const afterCreate = await openSlashAndRead(true);

            // 2. 停用自定义技能（零重启、不换会话）-> 同会话按 '/' 立即消失，office 保持存在
            const toggledOff = await post('toggle', { id: 'user:' + testName, enabled: false });
            await sleep(750);
            const afterDisable = await openSlashAndRead(true);

            // 3. 重新启用并展开 '/' 菜单供截图取证
            await post('toggle', { id: 'user:' + testName, enabled: true });
            await sleep(750);
            const afterReenable = await openSlashAndRead(false);

            return {
              ok: true,
              createdOk: Boolean(created.ok),
              afterCreateCount: afterCreate.length,
              afterCreateHasSkill: afterCreate.some((t) => t.includes(testName)),
              afterCreateHasOffice: afterCreate.some((t) => t.includes('office')),
              toggledOffOk: Boolean(toggledOff.ok),
              afterDisableCount: afterDisable.length,
              afterDisableHasSkill: afterDisable.some((t) => t.includes(testName)),
              afterDisableHasOffice: afterDisable.some((t) => t.includes('office')),
              afterReenableCount: afterReenable.length,
              afterReenableHasSkill: afterReenable.some((t) => t.includes(testName)),
              afterReenableHasOffice: afterReenable.some((t) => t.includes('office')),
            };
          })()`);
          console.log('[SMOKE_SLASH_RESULT]', JSON.stringify(result));
          if (!webviewNotifiedReady) {
            webviewNotifiedReady = true;
            api?.notifyWebviewReady();
          }
        };
        setTimeout(() => { void runSlashLoop(); }, 1000);
      } else if (appMeta.smokeSettingsTab) {
        const targetTab = JSON.stringify(String(appMeta.smokeSettingsTab));
        const pollSettings = (attemptsLeft) => {
          invokeDshTablesBridge(`(() => {
            const sb = window.__XIAHUA_SETTINGS_BRIDGE__;
            if (!sb) return { ok: false, reason: 'waiting-settings-bridge' };
            // 全新隔离目录首次启动时 DSH 可能弹出「预览版说明」遮罩，冒烟验收模式下自动点「继续」关闭
            const previewBtn = Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').trim() === '继续' && b.closest('[role="dialog"], [class*="modal"], [class*="Modal"]'));
            if (previewBtn) {
              previewBtn.click();
              return { ok: false, reason: 'dismissing-preview-notice' };
            }
            const modal = document.querySelector('[data-shortcut-modal="settings"]');
            if (!modal) {
              sb.openSettingsTab(${targetTab});
              return { ok: false, reason: 'opening-settings' };
            }
            const activeNav = modal.querySelector('nav button[aria-current="true"]');
            const expectedLabelMap = {
              general: '通用设置',
              models: '模型',
              'xiahua-game-project': '游戏项目',
              'xiahua-design-tables': '策划表格',
              'xiahua-about': '关于',
            };
            const expectedLabel = expectedLabelMap[${targetTab}] || '游戏项目';
            const navText = (activeNav?.textContent || '').trim();
            if (navText !== expectedLabel) {
              sb.openSettingsTab(${targetTab});
              return { ok: false, reason: 'switching-tab', navText };
            }
            const loaded = !modal.querySelector('.xhs-loading, .xha-loading') && !(modal.textContent || '').includes('正在只读检测老版虾滑');
            if (!loaded) return { ok: false, reason: 'loading-settings-data' };
            if (${targetTab} === 'models') {
              const hasContent = Boolean(modal.querySelector('ul li, [class*="addButton"], [class*="error"]'));
              if (!hasContent) return { ok: false, reason: 'loading-models-data', text: (modal.textContent || '').slice(0, 300) };
            }
            // 仅在验收通用设置时把右侧滚动到底部，确认数据管理区块已彻底消失
            if (${targetTab} === 'general') {
              const scroller = modal.querySelector('[class*="options"]');
              if (scroller) scroller.scrollTop = scroller.scrollHeight;
            }
            return {
              ok: true,
              navText,
              modalText: (modal.textContent || '').slice(0, 1400),
              profile: sb.getActiveProfile(),
              tabs: Array.from(modal.querySelectorAll('nav button')).map((b) => (b.textContent || '').trim()),
            };
          })()`).then((res) => {
            if (res?.ok) {
              syncStateFromDsh();
              console.log('[SMOKE_SETTINGS_STATE]', JSON.stringify(res));
              if (!webviewNotifiedReady) {
                webviewNotifiedReady = true;
                api?.notifyWebviewReady();
              }
              return;
            }
            if (attemptsLeft > 0) {
              setTimeout(() => pollSettings(attemptsLeft - 1), 350);
            } else if (!webviewNotifiedReady) {
              console.log('[SMOKE_SETTINGS_TIMEOUT]', JSON.stringify(res));
              webviewNotifiedReady = true;
              api?.notifyWebviewReady();
            }
          });
        };
        setTimeout(() => pollSettings(40), 900);
      } else if (appMeta.smokeNewChat) {
        setTimeout(() => {
          invokeDshTablesBridge(`(() => {
            const btn = Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').includes('新会话'));
            if (btn) btn.click();
            return { clicked: Boolean(btn) };
          })()`).finally(() => {
            setTimeout(() => {
              invokeDshTablesBridge(`(() => {
                const presetBtn = Array.from(document.querySelectorAll('button')).find((b) =>
                  /虾滑策划模式|标准模式|Standard/i.test((b.textContent || '').trim()),
                );
                const beforeText = presetBtn ? (presetBtn.textContent || '').trim() : '';
                if (presetBtn) presetBtn.click();
                return { beforeText, foundPresetBtn: Boolean(presetBtn) };
              })()`).then((res) => {
                setTimeout(() => {
                  invokeDshTablesBridge(`(() => {
                    const items = Array.from(document.querySelectorAll('[role="menuitem"], [role="option"], [role="menuitemradio"]'))
                      .map((el) => (el.textContent || '').trim())
                      .filter(Boolean);
                    return { items };
                  })()`).then((menu) => {
                    console.log('[SMOKE_NEW_CHAT_PRESETS]', JSON.stringify({ ...res, ...menu }));
                  }).finally(() => {
                    if (!webviewNotifiedReady) {
                      webviewNotifiedReady = true;
                      api?.notifyWebviewReady();
                    }
                  });
                }, 450);
              });
            }, 1200);
          });
        }, 1800);
      } else if (appMeta.smokeFlowBrowser) {
        // 实机端到端验收：右侧原生浏览器、通用流程图画布及 AI 实调 Playwright + xiahua_flowchart
        const runFlowBrowserSmoke = async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const mode = String(appMeta.smokeFlowBrowser);
          try {
            // 等待桥接就绪
            for (let i = 0; i < 35; i += 1) {
              const ready = await invokeDshTablesBridge(`Boolean(window.__XIAHUA_FLOWCHART_BRIDGE__ && window.__XIAHUA_BROWSER_BRIDGE__)`);
              if (ready === true) break;
              await sleep(300);
            }
            if (mode === 'browser-ui') {
              els.btnSidebarBrowser?.click();
              await sleep(1200);
              const openRes = await invokeDshTablesBridge(`window.__XIAHUA_BROWSER_BRIDGE__?.openBrowser('https://example.com')`);
              await sleep(2200);
              const state = await invokeDshTablesBridge(`(() => ({
                browser: window.__XIAHUA_BROWSER_BRIDGE__?.getState(),
                hasPlaceholderInOuter: false,
                statusApi: null,
              }))()`);
              const apiStatus = await invokeDshTablesBridge(`fetch('/xiahua/browser/status', { credentials: 'same-origin' }).then(r => r.json())`);
              console.log('[SMOKE_FLOW_BROWSER]', JSON.stringify({ mode, openRes, state, apiStatus, hasPlaceholder: Boolean(document.getElementById('placeholder-layer')) }));
            } else if (mode === 'flowchart-ui') {
              els.btnSidebarFlowchart?.click();
              await sleep(1200);
              // 若暂无流程图，通过接口创建一个示例并测试自动排版 + Mermaid 导出
              const testRes = await invokeDshTablesBridge(`(async () => {
                const st = window.__XIAHUA_FLOWCHART_BRIDGE__?.getState();
                const cwd = st?.canvas?.cwd || '';
                if (!cwd) return { ok: false, reason: 'no-cwd', st };
                const created = await fetch('/xiahua/flowchart/save', {
                  method: 'POST',
                  credentials: 'same-origin',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({
                    cwd,
                    file: 'smoke-boss-fsm.flow.json',
                    autoLayout: true,
                    doc: {
                      title: 'Boss 三阶段状态机（手工/排版验证）',
                      direction: 'TB',
                      nodes: [
                        { id: 'start', type: 'terminal', label: '进入Boss房', description: '触发开场演出' },
                        { id: 'p1', type: 'state', label: '阶段一：常规巡逻', description: '普攻连段 + 扇形劈砍' },
                        { id: 'chk1', type: 'condition', label: 'HP ≤ 70%？' },
                        { id: 'p2', type: 'state', label: '阶段二：狂暴召唤', description: '召唤小怪 + 全屏AOE' },
                        { id: 'chk2', type: 'condition', label: 'HP ≤ 30%？' },
                        { id: 'p3', type: 'state', label: '阶段三：终焉形态', description: '机制强化 + 易伤窗口' },
                        { id: 'end', type: 'terminal', label: 'Boss 击败', description: '掉落结算与剧情演出' },
                      ],
                      edges: [
                        { source: 'start', target: 'p1', label: '开战' },
                        { source: 'p1', target: 'chk1' },
                        { source: 'chk1', target: 'p2', label: '是' },
                        { source: 'p2', target: 'chk2' },
                        { source: 'chk2', target: 'p3', label: '是' },
                        { source: 'p3', target: 'end', label: 'HP = 0' },
                      ],
                    },
                  }),
                }).then(r => r.json());
                return { ok: true, createdFile: created.file, nodeCount: created.doc?.nodes?.length };
              })()`);
              await sleep(1600);
              const finalState = await invokeDshTablesBridge(`(() => {
                const rfNodes = document.querySelectorAll('.react-flow__node').length;
                const rfEdges = document.querySelectorAll('.react-flow__edge').length;
                const mermaidBtn = Array.from(document.querySelectorAll('button')).find(b => (b.textContent || '').includes('复制 Mermaid'));
                if (mermaidBtn) mermaidBtn.click();
                return {
                  bridge: window.__XIAHUA_FLOWCHART_BRIDGE__?.getState(),
                  rfNodes,
                  rfEdges,
                  hasMermaidBtn: Boolean(mermaidBtn),
                };
              })()`);
              console.log('[SMOKE_FLOW_BROWSER]', JSON.stringify({ mode, testRes, finalState }));
            } else if (mode === 'ai-e2e') {
              // 在「虾滑策划模式」新建会话，真实发消息让 GLM-5.3-Flash 调用 Playwright MCP 打开网页 + 调用 xiahua_flowchart 生成 Boss 三阶段状态机
              await invokeDshTablesBridge(`(() => {
                const btn = Array.from(document.querySelectorAll('button')).find(b => (b.textContent || '').includes('新会话'));
                if (btn) btn.click();
              })()`);
              await sleep(1500);

              const sendPrompt = async (text) => {
                const sent = await invokeDshTablesBridge(`(async () => {
                  const ed = document.querySelector('[contenteditable="true"]');
                  if (!ed) return false;
                  ed.focus();
                  document.execCommand('insertText', false, ${JSON.stringify(text)});
                  await new Promise(r => setTimeout(r, 250));
                  ed.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
                  await new Promise(r => setTimeout(r, 200));
                  const sendBtn = document.querySelector('button[aria-label*="发送"], button[aria-label*="Send"]');
                  if (sendBtn && !sendBtn.disabled) sendBtn.click();
                  return true;
                })()`);
                return sent;
              };

              const promptText = '请依次完成两件事：1）调用浏览器工具（mcp__playwright-mcp__browser_navigate）打开 https://example.com 并告诉我页面标题；2）调用 xiahua_flowchart 工具的 save 动作，生成一张名为 boss-3phase-ai 的「Boss 三阶段状态机」流程图（包含开始、三阶段 state、血量条件分支 condition、击败结束节点，autoLayout 为 true）。完成后简短回复结果。';
              const sentOk = await sendPrompt(promptText);

              // 等待 AI 完成两项工具调用与回复（最多 55 秒）
              let snapshot = null;
              for (let i = 0; i < 55; i += 1) {
                await sleep(1000);
                snapshot = await invokeDshTablesBridge(`(() => {
                  const text = (document.body?.innerText || '');
                  const flowState = window.__XIAHUA_FLOWCHART_BRIDGE__?.getState();
                  const rfNodes = document.querySelectorAll('.react-flow__node').length;
                  const rfEdges = document.querySelectorAll('.react-flow__edge').length;
                  const hasExampleDomain = /Example Domain/i.test(text);
                  const hasBossFlow = Boolean(flowState?.canvas?.activeFile && flowState.canvas.activeFile.includes('boss-3phase-ai') && rfNodes >= 5);
                  const isRunning = /停止|Stop|正在思考|运行中/i.test(text.slice(-300));
                  return { hasExampleDomain, hasBossFlow, rfNodes, rfEdges, flowState, isRunning, tailText: text.slice(-900) };
                })()`);
                if (snapshot?.hasExampleDomain && snapshot?.hasBossFlow && !snapshot?.isRunning) {
                  await sleep(1200);
                  break;
                }
              }
              console.log('[SMOKE_AI_E2E]', JSON.stringify({ mode, sentOk, snapshot }));
            }
          } catch (err) {
            console.log('[SMOKE_FLOW_BROWSER_ERR]', err instanceof Error ? err.message : String(err));
          } finally {
            if (!webviewNotifiedReady) {
              webviewNotifiedReady = true;
              api?.notifyWebviewReady();
            }
          }
        };
        setTimeout(() => { void runFlowBrowserSmoke(); }, 1000);
      } else if (appMeta.smokeTablesEditor) {
        // 实机端到端验收：独立 Univer 表格工作台（双击打开 / 多表标签 / 写回 / 只看自己 / 暗黑联动 / 切页保活）
        const runTablesEditorSmoke = async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const mode = String(appMeta.smokeTablesEditor);
          try {
            if (mode === 'empty') {
              setMode('tables');
              const editor = await ensureTablesEditorMounted();
              await sleep(900);
              console.log('[SMOKE_TABLES_EDITOR]', JSON.stringify({ mode, state: editor?.getState() }));
            } else if (mode === 'dblclick-real') {
              // 1. 先展开 DSH 右侧独立「策划表格」面板，等待扫描出真实表并触发真实双击事件
              for (let i = 0; i < 30; i += 1) {
                const st = await invokeDshTablesBridge(`(() => {
                  const b = window.__XIAHUA_TABLES_BRIDGE__;
                  if (!b) return null;
                  const s = b.getState();
                  if (!s.expanded) b.openTables();
                  return b.getState();
                })()`);
                if (st?.expanded && st?.scan?.status === 'done' && st?.scan?.count > 0) break;
                await sleep(350);
              }
              await sleep(400);
              const dblInfo = await invokeDshTablesBridge(`(() => {
                const row = document.querySelector('.xht-file-row');
                const hasIpc = Boolean(window.__XIAHUA_HOST_IPC__?.openTableInEditor);
                if (row) row.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
                return { clicked: Boolean(row), hasIpc, label: row ? (row.textContent || '').trim() : '' };
              })()`);
              // 等待独立表格工作台完成加载真实工作簿
              for (let i = 0; i < 40; i += 1) {
                if (currentMode === 'tables' && tablesEditor?.getState()?.openTabs?.length > 0) break;
                await sleep(300);
              }
              await sleep(1000);
              // 切到「职业技能」Sheet，测试「只看自己」自动识别「创建策划 / Author」列并筛选
              const wb = tablesEditor?.__debugGetActiveWorkbook?.();
              const jobSheet = wb?.getSheetByName?.('职业技能');
              if (jobSheet && wb) {
                wb.setActiveSheet(jobSheet);
                await sleep(600);
              }
              // 验证切回对话再切回表格不丢实例状态
              setMode('chat');
              await sleep(400);
              setMode('tables');
              await sleep(500);
              const stAfterSwitch = tablesEditor?.getState();
              console.log('[SMOKE_TABLES_EDITOR]', JSON.stringify({
                mode,
                dblInfo,
                currentMode,
                state: stAfterSwitch,
              }));
            } else if (mode.startsWith('e2e:')) {
              // e2e:<xlsxPath>|<csvPath>|<dark|light>
              const parts = mode.slice(4).split('|');
              const xlsxPath = parts[0] || '';
              const csvPath = parts[1] || '';
              const wantDark = parts[2] === 'dark';

              if (xlsxPath) await openTableInStandaloneEditor(xlsxPath, { projectName: '主干分支' });
              await sleep(800);
              if (csvPath) await openTableInStandaloneEditor(csvPath, { projectName: '主干分支' });
              await sleep(800);

              // 在 CSV 表中写入测试单元格并通过保存按钮/网关写回磁盘
              const csvWb = tablesEditor?.__debugGetActiveWorkbook?.();
              let editSaved = null;
              if (csvWb) {
                const ws = csvWb.getActiveSheet();
                ws.getRange('B2').setValue('烈火斩·Univer保存验证');
                await sleep(500);
                editSaved = await tablesEditor.saveActive();
              }

              // 切回第 1 张表测试「只看自己」筛选 & 取消恢复
              if (xlsxPath) await openTableInStandaloneEditor(xlsxPath, { projectName: '主干分支' });
              await sleep(500);
              const beforeOnlyMine = tablesEditor?.getState();
              tablesEditor?.toggleOnlyMine();
              await sleep(500);
              const duringOnlyMine = tablesEditor?.getState();

              const wb1 = tablesEditor?.__debugGetActiveWorkbook?.();
              const filteredOut = wb1?.getActiveSheet?.()?.getFilter?.()?.getFilteredOutRows?.() || [];

              // 测试关闭「只看自己」能完整恢复全部行
              tablesEditor?.toggleOnlyMine();
              await sleep(300);
              const filteredOutAfterClear = wb1?.getActiveSheet?.()?.getFilter?.()?.getFilteredOutRows?.() || [];

              // 再打开「只看自己」用于截图取证
              tablesEditor?.toggleOnlyMine();
              await sleep(300);

              if (wantDark) {
                await invokeDshTablesBridge(`(() => {
                  document.body.setAttribute('data-ds-dark-theme', '');
                  return true;
                })()`);
                await syncStateFromDsh();
                await sleep(500);
              }

              console.log('[SMOKE_TABLES_EDITOR]', JSON.stringify({
                mode: wantDark ? 'e2e-dark' : 'e2e-light',
                editSaved,
                beforeOnlyMine,
                duringOnlyMine,
                filteredOutCount: filteredOut.length,
                filteredOutRows: filteredOut,
                filteredOutAfterClearCount: filteredOutAfterClear.length,
                finalDarkMode: tablesEditor?.getState()?.darkMode,
              }));
            }
          } catch (err) {
            console.log('[SMOKE_TABLES_EDITOR_ERR]', err instanceof Error ? err.message : String(err));
          } finally {
            if (!webviewNotifiedReady) {
              webviewNotifiedReady = true;
              api?.notifyWebviewReady();
            }
          }
        };
        setTimeout(() => { void runTablesEditorSmoke(); }, 1000);
      } else if (appMeta.smokeOpenTables || appMeta.smokeTablesMode) {
        const mode = appMeta.smokeTablesMode || 'open';
        const pollUntilReady = (attemptsLeft) => {
          invokeDshTablesBridge(`(async () => {
            const b = window.__XIAHUA_TABLES_BRIDGE__;
            if (!b) return { ok: false, reason: 'waiting-bridge' };
            const mode = ${JSON.stringify(mode)};
            if (mode === 'closed-with-dsh' || mode === 'both-open') {
              const expandBtn = document.querySelector('[data-sidebar-right-expand]');
              const panelOpen = Boolean(document.querySelector('[data-sidebar-right-open]'));
              if (!panelOpen && expandBtn) {
                expandBtn.click();
                return { ok: false, reason: 'expanding-dsh-rightbar' };
              }
            }
            const st = b.getState();
            if (mode === 'closed-with-dsh') {
              if (st.expanded) {
                b.closeTables();
                return { ok: false, reason: 'closing-xiahua-tables' };
              }
              const toggleRect = document.querySelector('[data-xiahua-tables-toggle]')?.getBoundingClientRect();
              const dshToggleRect = document.querySelector('[data-sidebar-right-toggle]')?.getBoundingClientRect();
              const guideEntries = Array.from(document.querySelectorAll('[data-sidebar-right-guide-entry]'))
                .map((el) => el.getAttribute('data-sidebar-right-guide-entry'));
              return {
                ok: true,
                st,
                dshRightOpen: Boolean(document.querySelector('[data-sidebar-right-open]')),
                guideEntries,
                toggleRect: toggleRect ? { left: Math.round(toggleRect.left), right: Math.round(toggleRect.right), top: Math.round(toggleRect.top), width: Math.round(toggleRect.width) } : null,
                dshToggleRect: dshToggleRect ? { left: Math.round(dshToggleRect.left), right: Math.round(dshToggleRect.right), top: Math.round(dshToggleRect.top), width: Math.round(dshToggleRect.width) } : null,
              };
            }
            if (!st.expanded) {
              b.openTables();
              return { ok: false, reason: 'opening-xiahua-tables', st };
            }
            const rootRect = document.getElementById('root')?.getBoundingClientRect();
            const panelRect = document.querySelector('[data-xiahua-tables-panel]')?.getBoundingClientRect();
            const toggleRect = document.querySelector('[data-xiahua-tables-toggle]')?.getBoundingClientRect();
            const dshRightOpen = Boolean(document.querySelector('[data-sidebar-right-open]'));
            return {
              ok: true,
              st,
              dshRightOpen,
              rootRight: rootRect ? Math.round(rootRect.right) : 0,
              panelLeft: panelRect ? Math.round(panelRect.left) : 0,
              panelWidth: panelRect ? Math.round(panelRect.width) : 0,
              toggleRect: toggleRect ? { left: Math.round(toggleRect.left), right: Math.round(toggleRect.right), top: Math.round(toggleRect.top) } : null,
            };
          })()`).then((res) => {
            const scanStatus = res?.st?.scan?.status;
            const scanReady = mode === 'closed-with-dsh' || scanStatus === 'done' || scanStatus === 'error' || attemptsLeft <= 0;
            if (res?.ok && scanReady) {
              console.log('[SMOKE_TABLES_STATE]', JSON.stringify(res));
              if (!webviewNotifiedReady) {
                webviewNotifiedReady = true;
                api?.notifyWebviewReady();
              }
              return;
            }
            if (attemptsLeft > 0) {
              setTimeout(() => pollUntilReady(attemptsLeft - 1), 400);
            } else if (!webviewNotifiedReady) {
              console.log('[SMOKE_TABLES_TIMEOUT]', JSON.stringify(res));
              webviewNotifiedReady = true;
              api?.notifyWebviewReady();
            }
          });
        };
        setTimeout(() => pollUntilReady(35), 1000);
      } else if (!webviewNotifiedReady) {
        webviewNotifiedReady = true;
        api?.notifyWebviewReady();
      }
    }
  });

  els.dshWebview.addEventListener('console-message', (e) => {
    if (e.level >= 2 && appMeta.smokeSettingsTab) {
      console.log('[SMOKE_WEBVIEW_ERR]', e.message);
    }
  });

  els.dshWebview.addEventListener('did-fail-load', (event) => {
    if (event.errorCode === -3) return;
    els.dshOverlay.classList.remove('hidden');
    els.dshSpinner.classList.add('hidden');
    els.dshOverlayTitle.textContent = '主会话页面加载中断';
    els.dshOverlayDesc.textContent = `错误码 ${event.errorCode}: ${event.errorDescription || '无法连接到本地 DSH 服务'}`;
    els.dshOverlayActions.classList.remove('hidden');
  });

  // 接收来自 DSH webview 内 xiahua-tables / xiahua-browser 插件的宿主联动请求
  els.dshWebview.addEventListener('ipc-message', (event) => {
    if (event.channel === 'xiahua:open-table-editor') {
      const payload = event.args?.[0];
      if (payload && typeof payload.filePath === 'string' && payload.filePath.trim()) {
        void openTableInStandaloneEditor(payload.filePath, { projectName: payload.projectName || '' });
      }
    } else if (event.channel === 'xiahua:open-flowchart-page') {
      const payload = event.args?.[0];
      void openStandaloneFlowchart(payload?.file || '', payload?.cwd || '');
    } else if (event.channel === 'xiahua:flowchart-ai-event') {
      const evt = event.args?.[0];
      if (evt) {
        if (currentMode !== 'flowchart' && evt.type !== 'deleted') {
          updateFlowchartModeUnreadDot(1, evt.file || '');
        }
        void ensureFlowchartEditorMounted()
          .then((editor) => editor?.handleExternalEvent?.(evt))
          .catch(() => {});
      }
    } else if (event.channel === 'xiahua:open-browser-dock') {
      const payload = event.args?.[0];
      openStandaloneBrowser(payload?.url || '');
    } else if (event.channel === 'xiahua:toggle-browser-dock') {
      setMode(currentMode === 'browser' ? 'chat' : 'browser');
    }
  });

  // Top header events
  els.modeButtons.forEach((btn) => {
    btn.addEventListener('click', () => setMode(btn.dataset.mode));
  });

  els.headerTableSearch.addEventListener('focus', () => {
    if (currentMode === 'tables') {
      cachedProjectTables = null;
      void renderTablesQuickSearch(els.headerTableSearch.value);
    }
  });

  els.headerTableSearch.addEventListener('input', () => {
    if (currentMode === 'tables') {
      void renderTablesQuickSearch(els.headerTableSearch.value);
    }
  });

  els.headerTableSearch.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      hideSearchDropdown();
      return;
    }
    if (e.key === 'Enter') {
      const q = els.headerTableSearch.value.trim();
      if (currentMode === 'tables') {
        const firstBtn = els.headerSearchDropdown?.querySelector('[data-quick-open]');
        if (firstBtn) {
          const target = firstBtn.getAttribute('data-quick-open');
          hideSearchDropdown();
          if (target) void openTableInStandaloneEditor(target, { projectName: cachedProjectTables?.profileName || '' });
        } else {
          void renderTablesQuickSearch(q);
        }
      } else {
        openDshTablesWithQuery(q);
      }
    }
  });

  els.headerSearchDropdown?.addEventListener('click', (e) => {
    const item = e.target.closest('[data-quick-open]');
    if (!item) return;
    const target = item.getAttribute('data-quick-open');
    hideSearchDropdown();
    if (target) {
      void openTableInStandaloneEditor(target, { projectName: cachedProjectTables?.profileName || '' });
    }
  });

  document.addEventListener('click', (e) => {
    if (els.headerSearchDropdown && !els.headerSearchDropdown.classList.contains('hidden')) {
      if (!els.headerSearchDropdown.contains(e.target) && e.target !== els.headerTableSearch) {
        hideSearchDropdown();
      }
    }
  });

  async function openDshSettingsTab(sectionId = 'xiahua-game-project') {
    if (currentMode !== 'chat') setMode('chat');
    const serialized = JSON.stringify(sectionId);
    const res = await invokeDshTablesBridge(`(() => {
      const sb = window.__XIAHUA_SETTINGS_BRIDGE__;
      if (!sb) return { ok: false, reason: 'bridge-missing' };
      return sb.openSettingsTab(${serialized});
    })()`);
    if (!res?.ok) {
      showToast('正在等待 DeepSeek Harness 设置插件就绪，也可点击左下角「设置」打开');
    }
  }

  els.branchSwitcher?.addEventListener('click', (e) => {
    if (branchState.profiles.length <= 1) return;
    e.stopPropagation();
    toggleBranchMenu();
  });

  els.branchSwitcher?.addEventListener('keydown', (e) => {
    if (branchState.profiles.length <= 1) return;
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') {
      e.preventDefault();
      if (!branchMenuOpen) openBranchMenu();
      else if (e.key !== 'ArrowDown') closeBranchMenu();
    }
  });

  els.branchDropdownMenu?.addEventListener('click', (e) => {
    const manageBtn = e.target.closest('[data-branch-manage]');
    if (manageBtn) {
      closeBranchMenu();
      void openDshSettingsTab('xiahua-game-project');
      return;
    }
    const item = e.target.closest('[data-branch-id]');
    if (item) {
      const id = item.getAttribute('data-branch-id');
      if (id) void switchBranchProfile(id);
    }
  });

  document.addEventListener('click', (e) => {
    if (branchMenuOpen && els.branchDropdownMenu && els.branchSwitcher) {
      if (!els.branchDropdownMenu.contains(e.target) && !els.branchSwitcher.contains(e.target)) {
        closeBranchMenu();
      }
    }
  });

  window.addEventListener('blur', () => {
    closeBranchMenu();
  });

  window.addEventListener('resize', () => {
    if (branchMenuOpen) positionBranchMenu();
  });

  async function openDshSkillsPanel() {
    if (currentMode !== 'chat') setMode('chat');
    const res = await invokeDshTablesBridge(`(() => {
      const kb = window.__XIAHUA_SKILLS_BRIDGE__;
      if (!kb) return { ok: false, reason: 'bridge-missing' };
      return kb.openPanel();
    })()`);
    if (!res?.ok) {
      showToast('正在等待技能面板就绪，也可点击左侧「技能」打开');
    }
  }

  function openQuickStartGuide() {
    openModal(
      '快速上手',
      `
      <div class="guide-root" data-testid="xiahua-quickstart-guide">
        <div>
          <div class="guide-section-head">
            <div class="guide-section-title">界面分区</div>
            <span class="guide-section-hint">悬停联动高亮</span>
          </div>
          <div class="guide-map">
            <div class="guide-wireframe" aria-label="虾滑工作台界面示意图">
              <div class="wf-zone wf-top" data-zone="top">
                <span class="wf-badge">1</span>
                <div class="wf-top-pills">
                  <span class="wf-pill"></span>
                  <span class="wf-pill is-wide"></span>
                  <span class="wf-pill"></span>
                </div>
                <span class="wf-dot-green"></span>
              </div>
              <div class="wf-body">
                <div class="wf-zone wf-col" data-zone="left">
                  <span class="wf-badge">2</span>
                  <span class="wf-bar w-80"></span>
                  <span class="wf-bar w-60"></span>
                  <span class="wf-bar w-80"></span>
                  <span class="wf-bar w-45"></span>
                </div>
                <div class="wf-zone wf-center" data-zone="center">
                  <div style="display:flex;align-items:center;justify-content:space-between;">
                    <span class="wf-badge">3</span>
                    <span class="wf-bar w-45"></span>
                  </div>
                  <div class="wf-chat-bubbles">
                    <span class="wf-bubble is-me"></span>
                    <span class="wf-bubble"></span>
                  </div>
                  <div class="wf-composer">
                    <span>/ 唤起技能</span>
                    <span>↑</span>
                  </div>
                </div>
                <div class="wf-zone wf-col" data-zone="right">
                  <span class="wf-badge">4</span>
                  <span class="wf-bar w-80"></span>
                  <span class="wf-bar"></span>
                  <span class="wf-bar w-60"></span>
                  <span class="wf-bar w-80"></span>
                </div>
              </div>
            </div>

            <div class="guide-legend">
              <div class="guide-legend-item" data-zone="top">
                <span class="wf-badge">1</span>
                <div>
                  <div class="guide-legend-title">顶栏切换与快搜</div>
                  <div class="guide-legend-desc">切换项目分支、对话 / 表格 / 流程图 / 浏览器</div>
                </div>
              </div>
              <div class="guide-legend-item" data-zone="left">
                <span class="wf-badge">2</span>
                <div>
                  <div class="guide-legend-title">左侧导航与工作区</div>
                  <div class="guide-legend-desc">管理分支会话、插件、技能、定时任务与设置</div>
                </div>
              </div>
              <div class="guide-legend-item" data-zone="center">
                <span class="wf-badge">3</span>
                <div>
                  <div class="guide-legend-title">中央主工作区</div>
                  <div class="guide-legend-desc">AI 策划对话助手，或一键切换至独立表格 / 独立流程图 / 独立浏览器工作台</div>
                </div>
              </div>
              <div class="guide-legend-item" data-zone="right">
                <span class="wf-badge">4</span>
                <div>
                  <div class="guide-legend-title">右侧策划表格树</div>
                  <div class="guide-legend-desc">在对话页旁快速浏览与检索项目配表（双击直接在表格工作台打开）</div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div>
          <div class="guide-section-title">三步开始使用</div>
          <div class="guide-steps">
            <div class="guide-step">
              <div class="guide-step-head">
                <span class="guide-step-num">01</span>
                <span class="guide-step-title">绑定项目目录</span>
              </div>
              <div class="guide-step-desc">配置表格与工程目录，自动同步分支并识别引擎。</div>
              <button type="button" class="guide-step-link" data-guide-action="settings-project">去配置 →</button>
            </div>
            <div class="guide-step">
              <div class="guide-step-head">
                <span class="guide-step-num">02</span>
                <span class="guide-step-title">查表与安全改表</span>
              </div>
              <div class="guide-step-desc">跨表秒查数值引用，AI 改表附对比卡并支持撤回。</div>
              <button type="button" class="guide-step-link" data-guide-action="mode-tables">打开表格 →</button>
            </div>
            <div class="guide-step">
              <div class="guide-step-head">
                <span class="guide-step-num">03</span>
                <span class="guide-step-title">调用技能与画布</span>
              </div>
              <div class="guide-step-desc">输入 / 唤起引擎技能，AI 修改表格/流程图/网页时顶栏亮绿点实时提醒。</div>
              <button type="button" class="guide-step-link" data-guide-action="panel-skills">查看技能 →</button>
            </div>
          </div>
        </div>

        <div class="guide-tips">
          <div class="guide-tip"><kbd class="guide-kbd">/</kbd><span>输入框快捷唤起策划技能</span></div>
          <div class="guide-tip"><kbd class="guide-kbd">双击表名</kbd><span>从右侧表格树直接打开编辑</span></div>
          <div class="guide-tip"><kbd class="guide-kbd">Ctrl + S</kbd><span>保存表格并自动生成回退快照</span></div>
          <div class="guide-tip"><kbd class="guide-kbd">只看自己</kbd><span>填署名后一键筛选你负责的行</span></div>
        </div>
      </div>
      `,
      { wide: true }
    );

    // 示意图 <-> 图例悬停联动
    const zoneEls = Array.from(els.modalBody.querySelectorAll('[data-zone]'));
    const setHotZone = (zone) => {
      zoneEls.forEach((el) => el.classList.toggle('is-hot', Boolean(zone) && el.dataset.zone === zone));
    };
    zoneEls.forEach((el) => {
      el.addEventListener('mouseenter', () => setHotZone(el.dataset.zone));
      el.addEventListener('mouseleave', () => setHotZone(''));
    });

    // 快捷跳转动作
    els.modalBody.querySelectorAll('[data-guide-action]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const action = btn.dataset.guideAction;
        closeModal();
        if (action === 'settings-project') {
          void openDshSettingsTab('xiahua-game-project');
        } else if (action === 'mode-tables') {
          setMode('tables');
        } else if (action === 'panel-skills') {
          void openDshSkillsPanel();
        }
      });
    });
  }

  els.btnHelp.addEventListener('click', () => {
    openQuickStartGuide();
  });

  // Status popover events
  els.btnDshStatus.addEventListener('click', (e) => {
    e.stopPropagation();
    closeBranchMenu();
    els.dshPopover.classList.toggle('hidden');
  });

  document.addEventListener('click', (e) => {
    if (!els.dshPopover.classList.contains('hidden')) {
      if (!els.dshPopover.contains(e.target) && !els.btnDshStatus.contains(e.target)) {
        els.dshPopover.classList.add('hidden');
      }
    }
  });

  els.btnReloadWebview.addEventListener('click', () => {
    els.dshPopover.classList.add('hidden');
    if (currentDshState.url) {
      els.dshWebview.reload();
      showToast('已刷新界面');
    }
  });

  async function restartDshFlow() {
    els.dshPopover.classList.add('hidden');
    loadedDshUrl = '';
    webviewNotifiedReady = false;
    showToast('正在重启 DeepSeek Harness...');
    if (api?.restartDsh) {
      const state = await api.restartDsh();
      renderDshState(state);
    }
  }

  els.btnRestartDsh.addEventListener('click', restartDshFlow);
  els.btnRetryDsh.addEventListener('click', restartDshFlow);

  els.btnOpenBrowser.addEventListener('click', () => {
    els.dshPopover.classList.add('hidden');
    if (currentDshState.url && api?.openExternal) {
      api.openExternal(currentDshState.url);
    } else {
      showToast('引擎尚未就绪');
    }
  });

  els.btnQuitApp?.addEventListener('click', () => {
    els.dshPopover.classList.add('hidden');
    api?.quitApp?.();
  });

  // Modal close
  els.modalClose.addEventListener('click', closeModal);
  els.modalBackdrop.addEventListener('click', (e) => {
    if (e.target === els.modalBackdrop) closeModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeModal();
      closeBranchMenu();
      els.dshPopover.classList.add('hidden');
    }
  });

  // Bootstrap IPC state
  async function init() {
    if (!api) {
      renderDshState({
        status: 'error',
        error: 'preload 桥接未注入 (window.xiahuaAPI 不可用)',
        logs: [],
      });
      return;
    }

    try {
      appMeta = await api.getMeta();
      els.popModel.textContent = appMeta.defaultModel || els.popModel.textContent;
      if (appMeta.webviewPreloadUrl) {
        els.dshWebview.setAttribute('preload', appMeta.webviewPreloadUrl);
      }
    } catch {
      // ignore
    }

    api.onDshStateChange((state) => {
      renderDshState(state);
    });

    // 初始化独立浏览器工作台页面（与 Univer 同级独立挂载 + 主进程 CDP 联动）
    if (window.XiaHuaBrowserDock?.create) {
      let latestBrowserUnread = false;
      let latestBrowserOperating = false;
      let latestBrowserAction = '';
      browserDock = window.XiaHuaBrowserDock.create({
        api,
        showToast,
        onRequestSwitchMode: (targetMode) => {
          if (targetMode && currentMode !== targetMode) {
            setMode(targetMode);
          }
        },
        onAiActivityChange: (operating, info) => {
          latestBrowserOperating = Boolean(operating);
          latestBrowserAction = info?.action || '';
          updateBrowserModeIndicator({
            aiOperating: latestBrowserOperating,
            hasUnread: latestBrowserUnread,
            action: latestBrowserAction,
          });
        },
        onUnreadChange: (unread) => {
          latestBrowserUnread = Boolean(unread);
          updateBrowserModeIndicator({
            aiOperating: latestBrowserOperating,
            hasUnread: latestBrowserUnread,
            action: latestBrowserAction,
          });
        },
      });
      window.__XIAHUA_BROWSER_DOCK__ = browserDock;
      window.__XIAHUA_BROWSER_WORKBENCH__ = browserDock;
    }

    // 监听后台磁盘上的流程图与表格 AI 修改事件：即使尚未切入过该独立页面，也能实时预热更新并点亮顶栏小绿点
    api.flowchart?.onChanged?.((evt) => {
      if (currentMode !== 'flowchart' && evt?.type !== 'deleted') {
        updateFlowchartModeUnreadDot(1, evt?.file || '');
      }
      void ensureFlowchartEditorMounted()
        .then((editor) => editor?.handleExternalEvent?.(evt))
        .catch(() => {});
    });

    api.tables?.onAiEdited?.((evt) => {
      if (currentMode !== 'tables') {
        updateTablesModeUnreadDot(1, evt?.fileName || '');
      }
    });

    const initialState = await api.getDshState();
    renderDshState(initialState);
  }

  init();
})();
