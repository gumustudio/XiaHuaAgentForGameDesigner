(() => {
  const api = window.xiahuaAPI;

  const els = {
    // Header
    btnConfig: document.getElementById('btn-config'),
    configBtnLabel: document.getElementById('config-btn-label'),
    btnHelp: document.getElementById('btn-help'),
    btnToggleTables: document.getElementById('btn-toggle-tables'),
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
    modalTitle: document.getElementById('modal-title'),
    modalBody: document.getElementById('modal-body'),
    modalClose: document.getElementById('modal-close'),
    toast: document.getElementById('toast'),
  };

  let currentMode = 'chat';
  let currentDshState = { status: 'starting', url: '', port: 0, error: '', logs: [] };
  let appMeta = {
    version: '2.0.0-m0.2',
    milestone: 'M0.5 · DeepSeek Harness 原生融合（含右侧表格树插件）',
    mainRoot: '',
    dshHome: '',
    patchFile: '',
    defaultModel: 'zai-coding-cn / glm-5.3-flash',
    smokeOpenTables: false,
    smokeTablesMode: '',
    smokeNewChat: false,
    smokeSettingsTab: '',
    smokeSkillsPanel: false,
    smokeSlashSkills: false,
  };
  let loadedDshUrl = '';
  let webviewNotifiedReady = false;
  let syncTimer = null;
  let toastTimer = null;

  const PLACEHOLDER_VIEWS = {
    flow: {
      badge: 'M4 计划迁移',
      title: '流程图画布（结构占位）',
      desc: '保留虾滑顶部流程图模式入口，待核心对话与表格工具稳定后再作为 DeepSeek Harness 原生插件或工作区迁入。',
      items: [
        { name: '策划系统流程 / 状态机画布', tag: 'M4 规划', live: false },
        { name: '从对话一键生成流程图节点', tag: 'M4 规划', live: false },
      ],
    },
    browser: {
      badge: 'M4 计划迁移',
      title: '内置浏览器（结构占位）',
      desc: 'DeepSeek Harness 右侧边栏已原生具备浏览器/文档预览能力，后续可按需接入策划文档与 Wiki 采集。',
      items: [
        { name: 'DeepSeek Harness 原生右侧边栏预览', tag: 'DSH 原生支持', live: true },
        { name: '内网策划文档与网页内容一键送入上下文', tag: 'M4 规划', live: false },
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

  // 自动同步 DSH 的深浅主题 + 右侧「表格文件」激活态 + 活跃项目环境名
  async function syncStateFromDsh() {
    const res = await invokeDshTablesBridge(`(() => {
      const isDark = Boolean(document.body && document.body.hasAttribute('data-ds-dark-theme'));
      const bridge = window.__XIAHUA_TABLES_BRIDGE__;
      const tables = bridge && typeof bridge.getState === 'function' ? bridge.getState() : null;
      const settingsBridge = window.__XIAHUA_SETTINGS_BRIDGE__;
      const activeProfile = settingsBridge && typeof settingsBridge.getActiveProfile === 'function'
        ? settingsBridge.getActiveProfile()
        : null;
      return { ok: true, isDark, tables, activeProfile };
    })()`);
    if (!res || !res.ok) return;
    document.body.toggleAttribute('data-ds-dark-theme', Boolean(res.isDark));
    const isTablesOpen = Boolean(currentMode === 'chat' && res.tables?.expanded);
    els.btnToggleTables.classList.toggle('active', isTablesOpen);
    if (els.configBtnLabel) {
      const profileName = res.activeProfile?.name;
      els.configBtnLabel.textContent = profileName ? `当前配置 · ${profileName}` : '当前配置';
      els.btnConfig.title = profileName
        ? `当前环境：${profileName}（点击打开「游戏项目」设置）`
        : '打开 DeepSeek Harness「游戏项目」设置页';
    }
  }

  function startDshSync() {
    if (syncTimer) return;
    syncStateFromDsh();
    syncTimer = setInterval(() => {
      if (!document.hidden) syncStateFromDsh();
    }, 1200);
  }

  async function toggleDshTables() {
    if (currentMode !== 'chat') setMode('chat');
    const res = await invokeDshTablesBridge(`(() => {
      const bridge = window.__XIAHUA_TABLES_BRIDGE__;
      if (!bridge) return { ok: false, reason: 'bridge-missing' };
      return bridge.toggleTables();
    })()`);
    if (res?.ok) {
      els.btnToggleTables.classList.toggle('active', Boolean(res.expanded));
    } else {
      showToast('正在等待策划表格面板就绪...');
    }
  }

  async function openDshTablesWithQuery(query) {
    if (currentMode !== 'chat') setMode('chat');
    const serialized = JSON.stringify(String(query || ''));
    const res = await invokeDshTablesBridge(`(() => {
      const bridge = window.__XIAHUA_TABLES_BRIDGE__;
      if (!bridge) return { ok: false, reason: 'bridge-missing' };
      return bridge.openTables(${serialized});
    })()`);
    if (res?.ok) {
      els.btnToggleTables.classList.add('active');
    } else {
      showToast('正在等待策划表格面板就绪...');
    }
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
      if (appMeta.smokeSkillsPanel) {
        const pollSkills = (attemptsLeft) => {
          invokeDshTablesBridge(`(() => {
            const kb = window.__XIAHUA_SKILLS_BRIDGE__;
            if (!kb) return { ok: false, reason: 'waiting-skills-bridge' };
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
            };
            const expectedLabel = expectedLabelMap[${targetTab}] || '游戏项目';
            const navText = (activeNav?.textContent || '').trim();
            if (navText !== expectedLabel) {
              sb.openSettingsTab(${targetTab});
              return { ok: false, reason: 'switching-tab', navText };
            }
            const loaded = !modal.querySelector('.xhs-loading');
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
              els.btnToggleTables.classList.toggle('active', Boolean(res.st?.expanded));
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

  // Top header events
  els.modeButtons.forEach((btn) => {
    btn.addEventListener('click', () => setMode(btn.dataset.mode));
  });

  els.btnToggleTables.addEventListener('click', () => {
    toggleDshTables();
  });

  els.btnBackToChat.addEventListener('click', () => setMode('chat'));

  els.headerTableSearch.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      openDshTablesWithQuery(els.headerTableSearch.value.trim());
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

  els.btnConfig.addEventListener('click', () => {
    openDshSettingsTab('xiahua-game-project');
  });

  els.btnHelp.addEventListener('click', () => {
    openModal(
      '虾滑 V2 架构说明（DeepSeek Harness 原生插件模式）',
      `
      <div class="modal-kv-list">
        <div class="modal-kv">
          <div class="modal-kv-label">已融入 DeepSeek Harness</div>
          <div class="modal-kv-val">左侧会话/插件/技能/自动化 + 中央主对话 + 右上角独立「策划表格」按钮与独立右侧停靠面板（直接扫描项目表格目录，与 DSH 原生右侧边栏完全解耦）+ 左下角「设置」原生页签（游戏项目、策划表格）。</div>
        </div>
        <div class="modal-kv">
          <div class="modal-kv-label">设置与环境管理入口</div>
          <div class="modal-kv-val">点击左上角「当前配置」或左下角「设置」即可配置多项目环境（Profile）、项目核心目录、快搜预热索引与表格简洁模式（全部本地持久化在 .dsh-home/xiahua-settings.json，不入 Git 库）。</div>
        </div>
        <div class="modal-kv">
          <div class="modal-kv-label">后续里程碑 · M1 / M2</div>
          <div class="modal-kv-val">基于同一份配置源接入 M1 表格只读快搜/查表工具，以及 M2 Univer 表格查看器与简洁模式渲染。</div>
        </div>
      </div>
      `
    );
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
