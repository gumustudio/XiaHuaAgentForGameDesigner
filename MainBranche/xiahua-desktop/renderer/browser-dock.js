/* global window, document */
/**
 * 虾滑 V2 独立浏览器工作台页面（与 Univer 独立表格工作台同级挂载）。
 *
 * 核心特性：
 * 1. 作为顶栏第 4 个主模式页面（`#browser-layer`，`data-mode="browser"`）独立全幅呈现，不再挤压对话页宽度；
 * 2. 切换回「对话」或「表格」页面时保持 DOM 与独立持久化分区 `<webview partition="persist:xiahua-browser">` 挂载，
 *    标签页、滚动位置、输入状态与账号登录态 Cookie 零丢失；
 * 3. 与主进程原生 CDP 操控内核实时联动：AI 在对话中后台浏览/点击/截屏/提纯网页表格时保持 100% 真实视口尺寸，
 *    并在顶栏浏览器图标显示实时脉冲/未读蓝点，支持一键切入查看或人工接管登录/验证。
 */
(() => {
  const PARTITION = 'persist:xiahua-browser';

  function normalizeUserUrl(raw) {
    const text = String(raw || '').trim();
    if (!text) return '';
    if (/^https?:\/\//i.test(text)) return text;
    if (/^localhost(:\d+)?(\/|$)/i.test(text) || /^127\.0\.0\.1(:\d+)?(\/|$)/.test(text)) {
      return `http://${text}`;
    }
    if (/^[a-z0-9.-]+\.[a-z]{2,}(\/|$|\?|#)/i.test(text) && !/\s/.test(text)) {
      return `https://${text}`;
    }
    return `https://cn.bing.com/search?q=${encodeURIComponent(text)}`;
  }

  function displayHostOrTitle(tab) {
    if (tab.title && tab.title.trim()) return tab.title.trim();
    if (tab.url) {
      try {
        const u = new URL(tab.url);
        return u.hostname || tab.url;
      } catch {
        return tab.url;
      }
    }
    return '新标签页';
  }

  function createBrowserWorkbench({
    api,
    onRequestSwitchMode,
    onAiActivityChange,
    onUnreadChange,
    showToast,
  }) {
    const layerEl = document.getElementById('browser-layer');
    const aiBannerEl = document.getElementById('browser-ai-banner');
    const aiStatusTextEl = document.getElementById('browser-ai-status-text');
    const aiTakeoverBtn = document.getElementById('browser-ai-takeover');
    const aiBackChatBtn = document.getElementById('browser-ai-back-chat');
    const tabsEl = document.getElementById('browser-tabs');
    const newTabBtn = document.getElementById('browser-tab-new');
    const backBtn = document.getElementById('browser-btn-back');
    const forwardBtn = document.getElementById('browser-btn-forward');
    const reloadBtn = document.getElementById('browser-btn-reload');
    const urlForm = document.getElementById('browser-url-form');
    const urlInput = document.getElementById('browser-url-input');
    const externalBtn = document.getElementById('browser-btn-external');
    const viewportEl = document.getElementById('browser-viewport');
    const emptyStateEl = document.getElementById('browser-empty-state');
    const startForm = document.getElementById('browser-start-form');
    const startInput = document.getElementById('browser-start-input');
    const startSubmit = document.getElementById('browser-start-submit');

    let isVisible = false;
    let hasUnread = false;
    let tabSeq = 1;
    let activeTabId = '';
    /** @type {Array<{ id: string, title: string, url: string, loading: boolean, canGoBack: boolean, canGoForward: boolean, webContentsId: number, webview: HTMLElement | null }>} */
    const tabs = [];
    let aiOperating = false;
    let manual = false;

    function getActiveTab() {
      return tabs.find((t) => t.id === activeTabId) || tabs[0] || null;
    }

    function buildSyncSnapshot() {
      const rect = layerEl?.getBoundingClientRect?.();
      return {
        open: isVisible,
        mode: 'standalone-page',
        width: rect ? Math.round(rect.width) : window.innerWidth,
        height: rect ? Math.round(rect.height) : window.innerHeight,
        activeTabId,
        aiOperating,
        hasUnread,
        tabs: tabs.map((t) => ({
          id: t.id,
          title: t.title || '',
          url: t.url || '',
          loading: Boolean(t.loading),
          canGoBack: Boolean(t.canGoBack),
          canGoForward: Boolean(t.canGoForward),
          webContentsId: Number(t.webContentsId || 0),
        })),
      };
    }

    function syncToMain() {
      try {
        api?.browser?.syncState(buildSyncSnapshot());
      } catch {
        // ignore
      }
    }

    function setUnread(nextUnread) {
      const flag = Boolean(nextUnread) && !isVisible;
      if (hasUnread === flag) return;
      hasUnread = flag;
      onUnreadChange?.(hasUnread);
    }

    function ensureInitialTab() {
      if (tabs.length === 0) {
        createTab('', true);
      }
    }

    function setVisible(nextVisible) {
      const flag = Boolean(nextVisible);
      isVisible = flag;
      layerEl?.classList.toggle('is-inactive', !isVisible);
      if (isVisible) {
        ensureInitialTab();
        setUnread(false);
      }
      syncToMain();
    }

    function updateToolbarUI() {
      const active = getActiveTab();
      if (!active) {
        if (backBtn) backBtn.disabled = true;
        if (forwardBtn) forwardBtn.disabled = true;
        if (reloadBtn) reloadBtn.disabled = true;
        if (externalBtn) externalBtn.disabled = true;
        if (urlInput && document.activeElement !== urlInput) urlInput.value = '';
        emptyStateEl?.classList.remove('hidden');
        return;
      }

      if (backBtn) backBtn.disabled = !active.canGoBack;
      if (forwardBtn) forwardBtn.disabled = !active.canGoForward;
      if (reloadBtn) {
        reloadBtn.disabled = !active.url;
        reloadBtn.classList.toggle('is-loading', Boolean(active.loading));
        reloadBtn.title = active.loading ? '停止加载' : '刷新页面';
      }
      if (externalBtn) externalBtn.disabled = !/^https?:\/\//i.test(active.url || '');
      if (urlInput && document.activeElement !== urlInput) {
        urlInput.value = active.url || '';
      }
      if (emptyStateEl) {
        const showEmpty = !active.url;
        emptyStateEl.classList.toggle('hidden', !showEmpty);
        if (showEmpty && startInput && document.activeElement !== startInput) {
          startInput.value = '';
          if (startSubmit) startSubmit.disabled = true;
        }
      }
    }

    function renderTabs() {
      if (!tabsEl) return;
      tabsEl.innerHTML = '';
      for (const tab of tabs) {
        const isActive = tab.id === activeTabId;
        const item = document.createElement('div');
        item.className = `browser-tab${isActive ? ' is-active' : ''}`;
        item.setAttribute('role', 'tab');
        item.setAttribute('aria-selected', isActive ? 'true' : 'false');
        item.dataset.tabId = tab.id;
        item.title = tab.url ? `${displayHostOrTitle(tab)}\n${tab.url}` : displayHostOrTitle(tab);

        if (tab.loading) {
          const spin = document.createElement('span');
          spin.className = 'browser-tab-spinner';
          item.appendChild(spin);
        } else {
          const iconWrap = document.createElement('span');
          iconWrap.className = 'browser-tab-icon';
          iconWrap.innerHTML = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.05" stroke-linecap="round" aria-hidden="true"><circle vector-effect="non-scaling-stroke" cx="8" cy="8" r="5.8"/><ellipse vector-effect="non-scaling-stroke" cx="8" cy="8" rx="2.5" ry="5.8"/><path vector-effect="non-scaling-stroke" d="M2.6 6.2h10.8M2.6 9.8h10.8"/></svg>';
          item.appendChild(iconWrap);
        }

        const label = document.createElement('span');
        label.className = 'browser-tab-title';
        label.textContent = displayHostOrTitle(tab);
        item.appendChild(label);

        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'browser-tab-close';
        closeBtn.title = '关闭标签页';
        closeBtn.innerHTML = '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"><path vector-effect="non-scaling-stroke" d="M3.5 3.5L12.5 12.5M12.5 3.5L3.5 12.5"/></svg>';
        closeBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          closeTab(tab.id);
        });
        item.appendChild(closeBtn);

        item.addEventListener('click', () => {
          switchTab(tab.id);
        });
        item.addEventListener('auxclick', (e) => {
          if (e.button === 1) {
            e.preventDefault();
            closeTab(tab.id);
          }
        });
        tabsEl.appendChild(item);
      }

      for (const tab of tabs) {
        if (tab.webview) {
          tab.webview.classList.toggle('is-active', tab.id === activeTabId && Boolean(tab.url));
        }
      }
      updateToolbarUI();
    }

    function refreshTabNavCaps(tab) {
      if (!tab?.webview || !tab.webContentsId) return;
      try {
        tab.canGoBack = Boolean(tab.webview.canGoBack?.());
        tab.canGoForward = Boolean(tab.webview.canGoForward?.());
      } catch {
        // ignore if not yet attached
      }
    }

    function mountWebviewForTab(tab, initialUrl) {
      if (tab.webview) return tab.webview;
      const wv = document.createElement('webview');
      wv.className = 'browser-tab-webview';
      wv.setAttribute('partition', PARTITION);
      wv.setAttribute('allowpopups', '');
      wv.dataset.tabId = tab.id;
      if (initialUrl) {
        wv.setAttribute('src', initialUrl);
      }

      const captureWcId = () => {
        try {
          const id = wv.getWebContentsId?.();
          if (id && id !== tab.webContentsId) {
            tab.webContentsId = id;
          }
        } catch {
          // webview not yet ready
        }
      };

      wv.addEventListener('dom-ready', () => {
        captureWcId();
        refreshTabNavCaps(tab);
        try {
          const curUrl = wv.getURL?.();
          if (curUrl) tab.url = curUrl;
          const curTitle = wv.getTitle?.();
          if (curTitle) tab.title = curTitle;
        } catch {}
        renderTabs();
        syncToMain();
      });

      wv.addEventListener('did-start-loading', () => {
        tab.loading = true;
        renderTabs();
        syncToMain();
      });

      wv.addEventListener('did-stop-loading', () => {
        tab.loading = false;
        captureWcId();
        refreshTabNavCaps(tab);
        try {
          const curUrl = wv.getURL?.();
          if (curUrl) tab.url = curUrl;
          const curTitle = wv.getTitle?.();
          if (curTitle) tab.title = curTitle;
        } catch {}
        renderTabs();
        syncToMain();
      });

      wv.addEventListener('did-navigate', (e) => {
        if (e?.url) tab.url = e.url;
        captureWcId();
        refreshTabNavCaps(tab);
        renderTabs();
        syncToMain();
      });

      wv.addEventListener('did-navigate-in-page', (e) => {
        if (e?.isMainFrame && e?.url) tab.url = e.url;
        captureWcId();
        refreshTabNavCaps(tab);
        renderTabs();
        syncToMain();
      });

      wv.addEventListener('page-title-updated', (e) => {
        if (e?.title) tab.title = e.title;
        renderTabs();
        syncToMain();
      });

      wv.addEventListener('did-fail-load', (e) => {
        if (e?.errorCode === -3) return; // ERR_ABORTED on redirects
        if (e?.isMainFrame) {
          tab.loading = false;
          renderTabs();
          syncToMain();
        }
      });

      wv.addEventListener('pointerdown', () => {
        if (aiOperating) {
          api?.browser?.humanTakeover?.();
        }
      });

      tab.webview = wv;
      viewportEl?.appendChild(wv);
      return wv;
    }

    function waitForTabLoad(tab, timeoutMs = 15000) {
      return new Promise((resolve) => {
        const wv = tab.webview;
        if (!wv) {
          resolve({ ok: false, timedOut: false });
          return;
        }
        let settled = false;
        let sawDomReady = Boolean(tab.webContentsId);

        const finish = (timedOut) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          wv.removeEventListener('dom-ready', onDomReady);
          wv.removeEventListener('did-stop-loading', onStop);
          wv.removeEventListener('did-fail-load', onFail);
          try {
            const id = wv.getWebContentsId?.();
            if (id) tab.webContentsId = id;
            const u = wv.getURL?.();
            if (u) tab.url = u;
            const t = wv.getTitle?.();
            if (t) tab.title = t;
          } catch {}
          refreshTabNavCaps(tab);
          renderTabs();
          syncToMain();
          resolve({ ok: Boolean(tab.webContentsId), timedOut });
        };

        const onDomReady = () => {
          sawDomReady = true;
          try {
            const id = wv.getWebContentsId?.();
            if (id) tab.webContentsId = id;
          } catch {}
          syncToMain();
        };

        const onStop = () => {
          if (sawDomReady || tab.webContentsId) {
            finish(false);
          } else {
            setTimeout(() => finish(false), 180);
          }
        };

        const onFail = (e) => {
          if (e?.errorCode === -3) return;
          if (e?.isMainFrame) finish(false);
        };

        wv.addEventListener('dom-ready', onDomReady);
        wv.addEventListener('did-stop-loading', onStop);
        wv.addEventListener('did-fail-load', onFail);
        const timer = setTimeout(() => finish(true), timeoutMs);
      });
    }

    function openPage() {
      ensureInitialTab();
      onRequestSwitchMode?.('browser');
    }

    function closePage() {
      if (isVisible) {
        onRequestSwitchMode?.('chat');
      }
    }

    function togglePage() {
      if (isVisible) {
        onRequestSwitchMode?.('chat');
        return false;
      }
      openPage();
      return true;
    }

    function createTab(initialUrl = '', activate = true) {
      const id = `tab-${tabSeq++}`;
      const cleanUrl = initialUrl ? normalizeUserUrl(initialUrl) : '';
      const tab = {
        id,
        title: cleanUrl ? '' : '新标签页',
        url: cleanUrl,
        loading: Boolean(cleanUrl),
        canGoBack: false,
        canGoForward: false,
        webContentsId: 0,
        webview: null,
      };
      tabs.push(tab);
      if (cleanUrl) {
        mountWebviewForTab(tab, cleanUrl);
      }
      if (activate || !activeTabId) {
        activeTabId = id;
      }
      renderTabs();
      if (tabsEl) {
        try { tabsEl.scrollLeft = tabsEl.scrollWidth; } catch {}
      }
      syncToMain();
      return tab;
    }

    function switchTab(tabId) {
      const target = tabs.find((t) => t.id === tabId);
      if (!target) return false;
      activeTabId = target.id;
      if (urlInput && document.activeElement === urlInput) {
        urlInput.blur();
      }
      renderTabs();
      syncToMain();
      return true;
    }

    function closeTab(tabId) {
      const idx = tabs.findIndex((t) => t.id === tabId);
      if (idx < 0) return false;
      const [removed] = tabs.splice(idx, 1);
      try {
        removed.webview?.remove();
      } catch {}
      if (tabs.length === 0) {
        activeTabId = '';
        createTab('', true);
      } else if (activeTabId === tabId) {
        const nextIdx = Math.min(idx, tabs.length - 1);
        activeTabId = tabs[nextIdx].id;
        if (urlInput && document.activeElement === urlInput) {
          urlInput.blur();
        }
        renderTabs();
      } else {
        renderTabs();
      }
      syncToMain();
      return true;
    }

    async function navigateTab(rawUrl, opts = {}) {
      const url = normalizeUserUrl(rawUrl);
      if (!url) return { ok: false, error: '无效网址' };
      ensureInitialTab();

      if (opts.switchToBrowser) {
        onRequestSwitchMode?.('browser');
      } else if (!isVisible) {
        setUnread(true);
      }

      let tab = null;
      if (opts.newTab) {
        tab = createTab(url, true);
      } else {
        tab = opts.tabId ? tabs.find((t) => t.id === opts.tabId) : getActiveTab();
        if (!tab) {
          tab = createTab(url, true);
        } else {
          activeTabId = tab.id;
          tab.url = url;
          tab.loading = true;
          if (!tab.webview) {
            mountWebviewForTab(tab, url);
          } else {
            try {
              if (tab.webContentsId) {
                void tab.webview.loadURL(url);
              } else {
                tab.webview.setAttribute('src', url);
              }
            } catch {
              tab.webview.setAttribute('src', url);
            }
          }
          renderTabs();
          syncToMain();
        }
      }

      if (opts.waitForLoad) {
        await waitForTabLoad(tab, opts.timeoutMs || 15000);
      }

      return {
        ok: true,
        activeTab: {
          id: tab.id,
          title: tab.title,
          url: tab.url,
          webContentsId: tab.webContentsId,
        },
        tabs: buildSyncSnapshot().tabs,
      };
    }

    function setAiActivityUI(info) {
      manual = Boolean(info?.takeover);
      aiOperating = Boolean(info?.active) && !manual;
      if (aiTakeoverBtn) {
        aiTakeoverBtn.textContent = manual ? '恢复 AI' : '接管';
        aiTakeoverBtn.title = manual ? '允许 AI 继续操控浏览器' : '立即停止 AI 操控并人工接管';
      }
      if (aiOperating && !isVisible) {
        setUnread(true);
      }
      if (aiBannerEl) {
        aiBannerEl.classList.toggle('hidden', !aiOperating && !manual);
      }
      layerEl?.classList.toggle('is-ai-operating', aiOperating);
      if (aiStatusTextEl) {
        const action = String(info?.action || '').trim();
        aiStatusTextEl.textContent = action ? `AI 操控中 · ${action}` : 'AI 操控中';
        if (manual) aiStatusTextEl.textContent = '人工接管中';
        aiStatusTextEl.title = manual ? '已暂停 AI 操作' : '点击网页任意位置或「接管」可随时人工接管';
      }
      onAiActivityChange?.(aiOperating, info);
      if (info?.takeover) {
        showToast?.('已切换为人工接管模式');
      }
      syncToMain();
    }

    // 顶栏与工具栏交互（支持 Chrome 同款 Ctrl+T 新建标签、Ctrl+W 关闭当前标签）
    window.addEventListener('keydown', (e) => {
      if (!isVisible) return;
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
        const k = String(e.key || '').toLowerCase();
        if (k === 't') {
          e.preventDefault();
          createTab('', true);
          (startInput || urlInput)?.focus();
        } else if (k === 'w' && activeTabId) {
          e.preventDefault();
          closeTab(activeTabId);
        }
      }
    });

    newTabBtn?.addEventListener('click', () => {
      createTab('', true);
      (startInput || urlInput)?.focus();
    });

    backBtn?.addEventListener('click', () => {
      const tab = getActiveTab();
      try { if (tab?.webview?.canGoBack?.()) tab.webview.goBack(); } catch {}
    });

    forwardBtn?.addEventListener('click', () => {
      const tab = getActiveTab();
      try { if (tab?.webview?.canGoForward?.()) tab.webview.goForward(); } catch {}
    });

    reloadBtn?.addEventListener('click', () => {
      const tab = getActiveTab();
      if (!tab?.webview) return;
      try {
        if (tab.loading) tab.webview.stop();
        else tab.webview.reload();
      } catch {}
    });

    externalBtn?.addEventListener('click', () => {
      const tab = getActiveTab();
      if (tab?.url && /^https?:\/\//i.test(tab.url)) {
        api?.openExternal?.(tab.url);
      }
    });

    urlForm?.addEventListener('submit', (e) => {
      e.preventDefault();
      const raw = urlInput?.value || '';
      if (!raw.trim()) return;
      void navigateTab(raw, { waitForLoad: false });
      urlInput?.blur();
    });

    startInput?.addEventListener('input', () => {
      if (startSubmit) startSubmit.disabled = !String(startInput.value || '').trim();
    });

    startForm?.addEventListener('submit', (e) => {
      e.preventDefault();
      const raw = startInput?.value || '';
      if (!raw.trim()) return;
      void navigateTab(raw, { waitForLoad: false });
      startInput.value = '';
      if (startSubmit) startSubmit.disabled = true;
      startInput.blur();
    });

    urlInput?.addEventListener('focus', () => {
      try { urlInput.select(); } catch {}
    });

    aiTakeoverBtn?.addEventListener('click', () => {
      if (manual) api?.browser?.resumeAi?.();
      else api?.browser?.humanTakeover?.();
    });

    aiBackChatBtn?.addEventListener('click', () => {
      onRequestSwitchMode?.('chat');
    });

    emptyStateEl?.addEventListener('click', (e) => {
      const quickBtn = e.target.closest('[data-browser-quick-url]');
      if (!quickBtn) return;
      const targetUrl = quickBtn.getAttribute('data-browser-quick-url');
      if (targetUrl) void navigateTab(targetUrl, { waitForLoad: false });
    });

    // 接收主进程命令（AI 工具调用入口）
    api?.browser?.onCommand?.(async (cmd) => {
      const reqId = cmd?.requestId;
      const method = cmd?.method;
      const params = cmd?.params || {};
      const reply = (ok, resultOrErr) => {
        if (!reqId) return;
        api.browser.replyCommand(
          ok ? { requestId: reqId, ok: true, result: resultOrErr } : { requestId: reqId, ok: false, error: resultOrErr },
        );
      };

      try {
        if (method === 'openDock') {
          ensureInitialTab();
          if (params.switchToBrowser) {
            onRequestSwitchMode?.('browser');
          }
          reply(true, buildSyncSnapshot());
          return;
        }
        if (method === 'closeDock') {
          closePage();
          reply(true, buildSyncSnapshot());
          return;
        }
        if (method === 'listTabs') {
          reply(true, buildSyncSnapshot());
          return;
        }
        if (method === 'navigate') {
          const res = await navigateTab(params.url, {
            tabId: params.tabId || '',
            newTab: Boolean(params.newTab),
            switchToBrowser: Boolean(params.switchToBrowser),
            waitForLoad: true,
            timeoutMs: 16000,
          });
          reply(true, res);
          return;
        }
        if (method === 'newTab') {
          ensureInitialTab();
          if (params.switchToBrowser) {
            onRequestSwitchMode?.('browser');
          } else if (params.url && !isVisible) {
            setUnread(true);
          }
          const tab = createTab(params.url || '', params.activate !== false);
          if (params.url) {
            await waitForTabLoad(tab, 15000);
          }
          reply(true, {
            activeTab: { id: tab.id, title: tab.title, url: tab.url, webContentsId: tab.webContentsId },
            tabs: buildSyncSnapshot().tabs,
          });
          return;
        }
        if (method === 'switchTab') {
          ensureInitialTab();
          if (params.switchToBrowser) {
            onRequestSwitchMode?.('browser');
          }
          const ok = switchTab(params.tabId);
          if (!ok) {
            reply(false, `未找到标签页：${params.tabId}`);
            return;
          }
          const cur = getActiveTab();
          reply(true, {
            activeTab: cur ? { id: cur.id, title: cur.title, url: cur.url, webContentsId: cur.webContentsId } : null,
            tabs: buildSyncSnapshot().tabs,
          });
          return;
        }
        if (method === 'closeTab') {
          const targetId = params.tabId || activeTabId;
          const ok = closeTab(targetId);
          if (!ok) {
            reply(false, `未找到标签页：${targetId}`);
            return;
          }
          const cur = getActiveTab();
          reply(true, {
            activeTab: cur ? { id: cur.id, title: cur.title, url: cur.url, webContentsId: cur.webContentsId } : null,
            tabs: buildSyncSnapshot().tabs,
          });
          return;
        }
        if (method === 'back' || method === 'forward' || method === 'reload') {
          ensureInitialTab();
          const tab = params.tabId ? tabs.find((t) => t.id === params.tabId) : getActiveTab();
          if (!tab?.webview) {
            reply(false, '当前没有已打开网页的标签页');
            return;
          }
          if (method === 'back') {
            if (!tab.webview.canGoBack?.()) {
              reply(true, { note: '已到达历史记录最前页', activeTab: { id: tab.id, title: tab.title, url: tab.url, webContentsId: tab.webContentsId }, tabs: buildSyncSnapshot().tabs });
              return;
            }
            tab.webview.goBack();
          } else if (method === 'forward') {
            if (!tab.webview.canGoForward?.()) {
              reply(true, { note: '没有可前进的历史记录', activeTab: { id: tab.id, title: tab.title, url: tab.url, webContentsId: tab.webContentsId }, tabs: buildSyncSnapshot().tabs });
              return;
            }
            tab.webview.goForward();
          } else {
            tab.webview.reload();
          }
          await waitForTabLoad(tab, 12000);
          reply(true, {
            activeTab: { id: tab.id, title: tab.title, url: tab.url, webContentsId: tab.webContentsId },
            tabs: buildSyncSnapshot().tabs,
          });
          return;
        }
        reply(false, `未知浏览器命令：${method}`);
      } catch (err) {
        reply(false, err instanceof Error ? err.message : String(err));
      }
    });

    // 拦截网页内新窗口自动新建标签页打开
    api?.browser?.onOpenTabFromPopup?.((data) => {
      if (data?.url) {
        if (!isVisible) setUnread(true);
        createTab(data.url, true);
      }
    });

    // AI 操作状态栏实时更新
    api?.browser?.onAiActivity?.((info) => {
      setAiActivityUI(info);
    });

    syncToMain();

    return {
      isOpen: () => isVisible,
      setVisible,
      open: openPage,
      close: closePage,
      toggle: togglePage,
      openUrl: (url, opts = {}) => navigateTab(url, { switchToBrowser: true, ...opts }),
      getState: buildSyncSnapshot,
    };
  }

  window.XiaHuaBrowserDock = { create: createBrowserWorkbench };
  window.XiaHuaBrowserWorkbench = { create: createBrowserWorkbench };
})();
