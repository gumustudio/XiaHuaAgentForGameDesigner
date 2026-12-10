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

    // Left sidebar
    leftSidebar: document.getElementById('left-sidebar'),
    btnCollapseLeft: document.getElementById('btn-collapse-left'),
    btnExpandLeft: document.getElementById('btn-expand-left'),
    navNewChat: document.getElementById('nav-new-chat'),
    navSearch: document.getElementById('nav-search'),
    navSkills: document.getElementById('nav-skills'),
    navTools: document.getElementById('nav-tools'),
    btnArchiveAll: document.getElementById('btn-archive-all'),
    sessionCardDsh: document.getElementById('session-card-dsh'),
    sessionCardSub: document.getElementById('session-card-sub'),

    // Center stage & DSH webview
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
    milestone: 'M0.5 · Electron 壳 + DeepSeek Harness 主会话集成',
    mainRoot: '',
    dshHome: '',
    patchFile: '',
    defaultModel: 'zai-coding-cn / glm-5.3-flash',
  };
  let loadedDshUrl = '';
  let webviewNotifiedReady = false;
  let toastTimer = null;

  const PLACEHOLDER_VIEWS = {
    table: {
      badge: 'M1 / M2 计划迁移',
      title: '表格工作区（结构占位）',
      desc: '当前阶段先还原虾滑桌面壳结构并跑通 DeepSeek Harness 主对话。后续将在 M1/M2 把 Univer 表格编辑、选区上下文同步与只读查表工具迁移到此区域。',
      items: [
        { name: '只读查表与跨表索引（Excel / CSV）', tag: 'M1 规划', live: false },
        { name: 'Univer 在线表格预览与精准写回', tag: 'M2 规划', live: false },
        { name: '当前激活表选区同步给 AI', tag: 'M2 规划', live: false },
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
    skills: {
      badge: 'M3 计划迁移',
      title: '技能中心（结构占位）',
      desc: '未来将把虾滑 V1 的策划技能包与 DeepSeek Harness 的原生 Skill 体系对齐，支持按项目动态装载。',
      items: [
        { name: '数值平衡 / 掉落配置检查技能', tag: 'M3 规划', live: false },
        { name: '策划案拆解与表结构生成技能', tag: 'M3 规划', live: false },
        { name: '项目级自定义 SKILL.md 发现', tag: 'DSH 原生支持', live: true },
      ],
    },
    tools: {
      badge: '已接入 M0 最小插件',
      title: '工具清单（Cordis 插件层）',
      desc: '所有 V2 业务工具均以外置插件方式挂载到 DeepSeek Harness，不侵入上游源码。当前已完成首个探针工具验证：',
      items: [
        { name: 'xiahua_status · 检查虾滑 V2 环境与配置状态', tag: '已上线 (M0)', live: true },
        { name: 'excel_query / excel_schema · 只读查表工具', tag: 'M1 待接入', live: false },
        { name: 'excel_patch_cells · 事务性改表与 Diff 审批', tag: 'M2 待接入', live: false },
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

    // Header mode buttons highlight
    els.modeButtons.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mode === mode);
    });

    // Left sidebar nav highlight
    els.navSkills.classList.toggle('active', mode === 'skills');
    els.navTools.classList.toggle('active', mode === 'tools');
    els.sessionCardDsh.classList.toggle('active', mode === 'chat');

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
      els.sessionCardSub.textContent = `DSH 托管 · :${port}`;

      if (loadedDshUrl !== url) {
        loadedDshUrl = url;
        els.dshOverlayTitle.textContent = '正在加载 DeepSeek Harness 对话界面...';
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
      els.sessionCardSub.textContent = 'DSH 未就绪';

      els.dshOverlay.classList.remove('hidden');
      els.dshSpinner.classList.add('hidden');
      els.dshOverlayTitle.textContent = 'DeepSeek Harness 启动失败';
      els.dshOverlayDesc.textContent = error || '请检查本地 .env 配置与 Node 环境后重试。';
      els.dshOverlayActions.classList.remove('hidden');
    } else {
      els.btnDshStatus.classList.add('is-starting');
      els.statusText.textContent = 'DSH 启动中...';
      els.popStatusTag.textContent = '启动中';
      els.sessionCardSub.textContent = '正在启动 DSH...';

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
      '设置（占位）',
      `
      <p style="margin-bottom: 12px;">当前版本为结构搭建阶段，模型 Key 与默认模型由 <code>MainBranche/.env</code> 和 <code>cordis.patch.yml</code> 统一管理；可视化设置面板将在后续迭代迁入。</p>
      <div class="modal-kv-list">
        <div class="modal-kv">
          <div class="modal-kv-label">桌面端版本</div>
          <div class="modal-kv-val">v${escapeHtml(appMeta.version)}</div>
        </div>
        <div class="modal-kv">
          <div class="modal-kv-label">主会话内核</div>
          <div class="modal-kv-val">DeepSeek Harness（内嵌独立 Partition WebView）</div>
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
          <div class="modal-kv-label">已完成 · M0 + M0.5</div>
          <div class="modal-kv-val">DeepSeek Harness 基线、GLM-5.3-Flash 通道、xiahua_status 外置插件、Electron 虾滑桌面壳与主会话嵌入。</div>
        </div>
        <div class="modal-kv">
          <div class="modal-kv-label">下一步 · M1 只读查表</div>
          <div class="modal-kv-val">右侧表格目录扫描与只读 Excel/CSV 检索工具迁移。</div>
        </div>
        <div class="modal-kv">
          <div class="modal-kv-label">后续 · M2 / M3 / M4</div>
          <div class="modal-kv-val">Univer 表格视图写回、策划技能体系对齐、流程图与内置浏览器按需迁入。</div>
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

  // Left sidebar events
  els.navNewChat.addEventListener('click', () => {
    setMode('chat');
    if (currentDshState.status === 'connected' && currentDshState.url) {
      try {
        const baseUrl = new URL(currentDshState.url).origin + '/';
        els.dshWebview.loadURL(baseUrl);
      } catch {
        els.dshWebview.reload();
      }
      showToast('已切回主对话并打开新会话入口');
    } else {
      showToast('正在等待 DeepSeek Harness 就绪...');
    }
  });

  els.navSearch.addEventListener('click', () => {
    openModal(
      '全局搜索（占位）',
      `
      <p>跨会话与策划表全文检索将在后续迭代打通。当前可直接在主会话（DeepSeek Harness）中发起检索或命令。</p>
      `
    );
  });

  els.navSkills.addEventListener('click', () => setMode('skills'));
  els.navTools.addEventListener('click', () => setMode('tools'));
  els.sessionCardDsh.addEventListener('click', () => setMode('chat'));
  els.btnBackToChat.addEventListener('click', () => setMode('chat'));

  els.btnArchiveAll.addEventListener('click', () => {
    showToast('会话记录当前由 DeepSeek Harness 托管，将在后续迭代打通归档');
  });

  function setLeftCollapsed(collapsed) {
    els.leftSidebar.classList.toggle('collapsed', collapsed);
    els.btnExpandLeft.classList.toggle('hidden', !collapsed);
  }

  function setRightCollapsed(collapsed) {
    els.rightSidebar.classList.toggle('collapsed', collapsed);
    els.btnExpandRight.classList.toggle('hidden', !collapsed);
  }

  els.btnCollapseLeft.addEventListener('click', () => setLeftCollapsed(true));
  els.btnExpandLeft.addEventListener('click', () => setLeftCollapsed(false));
  els.btnCollapseRight.addEventListener('click', () => setRightCollapsed(true));
  els.btnExpandRight.addEventListener('click', () => setRightCollapsed(false));

  // Right table card events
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
