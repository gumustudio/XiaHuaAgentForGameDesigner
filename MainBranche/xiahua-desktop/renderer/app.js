(() => {
  const api = window.xiahuaAPI;

  const els = {
    // Header
    btnConfig: document.getElementById('btn-config'),
    btnSettings: document.getElementById('btn-settings'),
    btnHelp: document.getElementById('btn-help'),
    headerTableSearch: document.getElementById('header-table-search'),
    modeButtons: Array.from(document.querySelectorAll('.mode-btn')),
    btnDshStatus: document.getElementById('btn-dsh-status'),
    statusText: document.getElementById('status-text'),

    // Main stage & DSH webview
    dshWebview: document.getElementById('dsh-webview'),
    dshOverlay: document.getElementById('dsh-overlay'),
    dshSpinner: document.getElementById('dsh-spinner'),
    dshOverlayTitle: document.getElementById('dsh-overlay-title'),
    dshOverlayDesc: document.getElementById('dsh-overlay-desc'),
    dshOverlayLogs: document.getElementById('dsh-overlay-logs'),
    dshOverlayActions: document.getElementById('dsh-overlay-actions'),
    btnRetryDsh: document.getElementById('btn-retry-dsh'),

    // Placeholder layer
    placeholderLayer: document.getElementById('placeholder-layer'),
    placeholderBadge: document.getElementById('placeholder-badge'),
    placeholderTitle: document.getElementById('placeholder-title'),
    placeholderDesc: document.getElementById('placeholder-desc'),
    placeholderItems: document.getElementById('placeholder-items'),
    btnBackToChat: document.getElementById('btn-back-to-chat'),

    // Right sidebar
    rightSidebar: document.getElementById('right-sidebar'),
    btnCollapseRight: document.getElementById('btn-collapse-right'),
    btnExpandRight: document.getElementById('btn-expand-right'),
    rightTableSearch: document.getElementById('right-table-search'),
    btnRefreshTables: document.getElementById('btn-refresh-tables'),
    refreshIcon: document.getElementById('refresh-icon'),
    rightEmptyText: document.getElementById('right-empty-text'),

    // Popover & Modal & Toast
    dshPopover: document.getElementById('dsh-popover'),
    popStatusTag: document.getElementById('pop-status-tag'),
    popModel: document.getElementById('pop-model'),
    popPort: document.getElementById('pop-port'),
    popLogs: document.getElementById('pop-logs'),
    btnReloadWebview: document.getElementById('btn-reload-webview'),
    btnRestartDsh: document.getElementById('btn-restart-dsh'),
    btnOpenBrowser: document.getElementById('btn-open-browser'),
    modalBackdrop: document.getElementById('modal-backdrop'),
    modalTitle: document.getElementById('modal-title'),
    modalBody: document.getElementById('modal-body'),
    modalClose: document.getElementById('modal-close'),
    toast: document.getElementById('toast'),
  };

  let currentMode = 'chat';
  let currentDshState = { status: 'starting', url: '', port: 0, error: '', logs: [] };
  let appMeta = {
    version: '2.0.0-m0.1',
    milestone: 'M0.5 · Electron 壳 + DeepSeek Harness 原生融合',
    mainRoot: '',
    dshHome: '',
    patchFile: '',
    defaultModel: 'zai-coding-cn / glm-5.3-flash',
  };
  let loadedDshUrl = '';
  let webviewNotifiedReady = false;
  let themeSyncTimer = null;
  let toastTimer = null;

  const PLACEHOLDER_VIEWS = {
    table: {
      badge: 'M1 / M2 计划迁移',
      title: '表格工作区（结构占位）',
      desc: 'Agent 会话、插件与自动化能力已直接交由 DeepSeek Harness 托管；后续将在 M1/M2 把只读查表与 Univer 表格视图迁入此工作区。',
      items: [
        { name: '只读查表与跨表索引（Excel / CSV）', tag: 'M1 规划', live: false },
        { name: 'Univer 在线表格预览与精准写回', tag: 'M2 规划', live: false },
        { name: '当前激活表选区同步给 DeepSeek Harness', tag: 'M2 规划', live: false },
      ],
    },
    flow: {
      badge: 'M4 计划迁移',
      title: '流程图画布（结构占位）',
      desc: '保留虾滑顶部流程图模式入口，待核心对话与表格工具稳定后再按需迁入可视化节点编排。',
      items: [
        { name: '策划系统流程 / 状态机画布', tag: 'M4 规划', live: false },
        { name: '从对话一键生成流程图节点', tag: 'M4 规划', live: false },
      ],
    },
    browser: {
      badge: 'M4 计划迁移',
      title: '内置浏览器（结构占位）',
      desc: '保留虾滑内置资料查阅入口，便于后续查阅在线策划文档、Wiki 或数据看板。',
      items: [
        { name: '内置网页预览与文档采集', tag: 'M4 规划', live: false },
        { name: '网页内容一键送入对话上下文', tag: 'M4 规划', live: false },
      ],
    },
  };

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

  function openModal(title, htmlContent) {
    els.modalTitle.textContent = title;
    els.modalBody.innerHTML = htmlContent;
    els.modalBackdrop.classList.remove('hidden');
  }

  function closeModal() {
    els.modalBackdrop.classList.add('hidden');
  }

  function setMode(mode) {
    currentMode = mode;

    els.modeButtons.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mode === mode);
    });

    if (mode === 'chat') {
      els.placeholderLayer.classList.add('hidden');
      try {
        els.dshWebview.focus();
      } catch {
        // ignore
      }
      return;
    }

    const cfg = PLACEHOLDER_VIEWS[mode];
    if (!cfg) return;

    els.placeholderBadge.textContent = cfg.badge;
    els.placeholderTitle.textContent = cfg.title;
    els.placeholderDesc.textContent = cfg.desc;
    els.placeholderItems.innerHTML = cfg.items
      .map(
        (item) => `
          <div class="placeholder-item">
            <span>${escapeHtml(item.name)}</span>
            <span class="placeholder-item-tag ${item.live ? 'is-live' : ''}">${escapeHtml(item.tag)}</span>
          </div>
        `
      )
      .join('');
    els.placeholderLayer.classList.remove('hidden');
  }

  // 自动跟随 DeepSeek Harness 浅色 / 深色主题（data-ds-dark-theme）
  async function syncThemeFromDsh() {
    try {
      const currentUrl = els.dshWebview.getURL ? els.dshWebview.getURL() : '';
      if (!currentUrl || !currentUrl.startsWith('http://127.0.0.1')) return;
      const isDark = await els.dshWebview.executeJavaScript(
        "Boolean(document.body && document.body.hasAttribute('data-ds-dark-theme'))"
      );
      document.body.toggleAttribute('data-ds-dark-theme', Boolean(isDark));
    } catch {
      // ignore transient navigation errors
    }
  }

  function startThemeSync() {
    if (themeSyncTimer) return;
    syncThemeFromDsh();
    themeSyncTimer = setInterval(() => {
      if (!document.hidden) syncThemeFromDsh();
    }, 1500);
  }

  function renderDshState(state) {
    currentDshState = state || currentDshState;
    const { status, url, port, error, logs = [] } = currentDshState;
    const recentLogs = logs.slice(-16).join('\n') || '等待 DeepSeek Harness 输出...';

    els.btnDshStatus.classList.remove('is-starting', 'is-connected', 'is-error');
    els.popStatusTag.classList.remove('is-connected', 'is-error');

    els.popPort.textContent = port ? `127.0.0.1:${port}` : '-';
    els.popLogs.textContent = recentLogs;
    els.dshOverlayLogs.textContent = recentLogs;

    if (status === 'connected' && url) {
      els.btnDshStatus.classList.add('is-connected');
      els.statusText.textContent = 'DSH 已连接';
      els.popStatusTag.classList.add('is-connected');
      els.popStatusTag.textContent = '已连接';

      if (loadedDshUrl !== url) {
        loadedDshUrl = url;
        els.dshOverlayTitle.textContent = '正在加载 DeepSeek Harness 界面...';
        els.dshOverlayDesc.textContent = '已连接本地会话服务，正在完成首屏渲染';
        els.dshSpinner.classList.remove('hidden');
        els.dshOverlayActions.classList.add('hidden');
        els.dshWebview.setAttribute('src', url);
      }
    } else if (status === 'error') {
      els.btnDshStatus.classList.add('is-error');
      els.statusText.textContent = 'DSH 连接异常';
      els.popStatusTag.classList.add('is-error');
      els.popStatusTag.textContent = '异常';

      els.dshOverlay.classList.remove('hidden');
      els.dshSpinner.classList.add('hidden');
      els.dshOverlayTitle.textContent = 'DeepSeek Harness 启动失败';
      els.dshOverlayDesc.textContent = error || '请检查本地 .env 配置与 Node 环境后重试。';
      els.dshOverlayActions.classList.remove('hidden');
    } else {
      els.btnDshStatus.classList.add('is-starting');
      els.statusText.textContent = 'DSH 启动中...';
      els.popStatusTag.textContent = '启动中';

      els.dshOverlay.classList.remove('hidden');
      els.dshSpinner.classList.remove('hidden');
      els.dshOverlayTitle.textContent = '正在启动 DeepSeek Harness 会话引擎...';
      els.dshOverlayDesc.textContent = '正在拉起本地 dsh 服务并加载 GLM-5.3-Flash 与 xiahua-bootstrap 插件';
      els.dshOverlayActions.classList.add('hidden');
    }
  }

  // Webview lifecycle events
  els.dshWebview.addEventListener('did-finish-load', () => {
    const currentUrl = els.dshWebview.getURL ? els.dshWebview.getURL() : '';
    if (currentUrl && currentUrl.startsWith('http://127.0.0.1')) {
      els.dshOverlay.classList.add('hidden');
      startThemeSync();
      if (!webviewNotifiedReady) {
        webviewNotifiedReady = true;
        api?.notifyWebviewReady();
      }
    }
  });

  els.dshWebview.addEventListener('did-fail-load', (event) => {
    // Ignore aborted navigations caused by token redirect (/?token=... -> /)
    if (event.errorCode === -3) return;
    els.dshOverlay.classList.remove('hidden');
    els.dshSpinner.classList.add('hidden');
    els.dshOverlayTitle.textContent = '主会话页面加载中断';
    els.dshOverlayDesc.textContent = `错误码 ${event.errorCode}: ${event.errorDescription || '无法连接到本地 DSH 服务'}`;
    els.dshOverlayActions.classList.remove('hidden');
  });

  // Top header events
  els.modeButtons.forEach((btn) => {
    btn.addEventListener('click', () => setMode(btn.dataset.mode));
  });

  els.btnBackToChat.addEventListener('click', () => setMode('chat'));

  els.btnConfig.addEventListener('click', () => {
    openModal(
      '当前配置 · 虾滑 V2',
      `
      <div class="modal-kv-list">
        <div class="modal-kv">
          <div class="modal-kv-label">当前阶段</div>
          <div class="modal-kv-val">${escapeHtml(appMeta.milestone)}</div>
        </div>
        <div class="modal-kv">
          <div class="modal-kv-label">默认模型通道</div>
          <div class="modal-kv-val">${escapeHtml(appMeta.defaultModel)}</div>
        </div>
        <div class="modal-kv">
          <div class="modal-kv-label">配置补丁 (cordis.patch.yml)</div>
          <div class="modal-kv-val">${escapeHtml(appMeta.patchFile)}</div>
        </div>
        <div class="modal-kv">
          <div class="modal-kv-label">独立数据目录 (DSH_HOME)</div>
          <div class="modal-kv-val">${escapeHtml(appMeta.dshHome)}</div>
        </div>
      </div>
      `
    );
  });

  els.btnSettings.addEventListener('click', () => {
    openModal(
      '设置说明',
      `
      <p style="margin-bottom: 12px;">会话管理、插件管理、自动化任务与外观主题（含浅色/深色）均直接使用左侧 DeepSeek Harness 原生界面管理，虾滑外框会自动跟随主题切换。</p>
      <div class="modal-kv-list">
        <div class="modal-kv">
          <div class="modal-kv-label">桌面端版本</div>
          <div class="modal-kv-val">v${escapeHtml(appMeta.version)}</div>
        </div>
        <div class="modal-kv">
          <div class="modal-kv-label">模型与插件配置入口</div>
          <div class="modal-kv-val">MainBranche/.env 与 MainBranche/xiahua/cordis.patch.yml</div>
        </div>
      </div>
      `
    );
  });

  els.btnHelp.addEventListener('click', () => {
    openModal(
      '虾滑 V2 渐进式重构说明',
      `
      <div class="modal-kv-list">
        <div class="modal-kv">
          <div class="modal-kv-label">架构分工</div>
          <div class="modal-kv-val">Agent 对话、会话管理、插件与自动化能力完全复用 DeepSeek Harness；虾滑桌面壳专注承载游戏策划专属工作区（表格目录、Univer 画布、流程图等）。</div>
        </div>
        <div class="modal-kv">
          <div class="modal-kv-label">下一步 · M1 只读查表</div>
          <div class="modal-kv-val">右侧表格目录扫描与只读 Excel/CSV 检索插件（作为 DSH 原生插件挂载）。</div>
        </div>
        <div class="modal-kv">
          <div class="modal-kv-label">后续 · M2 / M3 / M4</div>
          <div class="modal-kv-val">Univer 表格视图安全写回、策划技能体系沉淀、流程图与内置浏览器按需迁入。</div>
        </div>
      </div>
      `
    );
  });

  els.headerTableSearch.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const q = els.headerTableSearch.value.trim();
      els.rightTableSearch.value = q;
      updateRightEmptyText(q);
      if (els.rightSidebar.classList.contains('collapsed')) {
        setRightCollapsed(false);
      }
      showToast(q ? `暂无匹配“${q}”的表格（表格目录待 M1 接入）` : '表格目录将在 M1 迭代接入');
    }
  });

  // Right table sidebar events
  function setRightCollapsed(collapsed) {
    els.rightSidebar.classList.toggle('collapsed', collapsed);
    els.btnExpandRight.classList.toggle('hidden', !collapsed);
  }

  els.btnCollapseRight.addEventListener('click', () => setRightCollapsed(true));
  els.btnExpandRight.addEventListener('click', () => setRightCollapsed(false));

  function updateRightEmptyText(query) {
    els.rightEmptyText.textContent = query
      ? `未找到包含“${query}”的表格文件`
      : '无表格文件';
  }

  els.rightTableSearch.addEventListener('input', () => {
    updateRightEmptyText(els.rightTableSearch.value.trim());
  });

  els.btnRefreshTables.addEventListener('click', () => {
    els.refreshIcon.classList.remove('spin-once');
    void els.refreshIcon.offsetWidth;
    els.refreshIcon.classList.add('spin-once');
    showToast('表格文件树当前为结构占位，将在 M1 接入目录扫描');
  });

  // Status popover events
  els.btnDshStatus.addEventListener('click', (e) => {
    e.stopPropagation();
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
      showToast('已刷新主会话视图');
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
      showToast('DSH 尚未就绪');
    }
  });

  // Modal close
  els.modalClose.addEventListener('click', closeModal);
  els.modalBackdrop.addEventListener('click', (e) => {
    if (e.target === els.modalBackdrop) closeModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeModal();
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
    } catch {
      // ignore
    }

    api.onDshStateChange((state) => {
      renderDshState(state);
    });

    const initialState = await api.getDshState();
    renderDshState(initialState);
  }

  init();
})();
