/**
 * 虾滑 V2 Electron 主进程原生 CDP 浏览器操控内核。
 *
 * 职责：
 * 1. 管理外层分屏多标签 `<webview partition="persist:xiahua-browser">` 的生命周期、弹窗拦截与主/渲染双向同步；
 * 2. 按需挂载 Electron 原生 `guest.debugger.attach('1.3')`（零外部 Chrome / Playwright 依赖）；
 * 3. 提供隔离世界 Aria/DOM 语义标号快照、CDP 硬件级可信动作执行（带 Antigravity 光标/高亮/水波纹反馈 + 自动稳定等待）、
 *    `guest.capturePage()`（含可选 Set-of-Marks 角标）与长网页/表格提纯抽取。
 */
'use strict';

const crypto = require('crypto');
const { nativeImage, session, webContents } = require('electron');
const {
  buildOverlayBootstrapCode,
  buildSnapshotScript,
  buildResolveAndScrollRefScript,
  buildSelectOptionScript,
  buildExtractContentScript,
} = require('./browser-scripts');

const BROWSER_PARTITION = 'persist:xiahua-browser';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const KEY_DEFS = {
  enter: { key: 'Enter', code: 'Enter', keyCode: 13, text: '\r' },
  return: { key: 'Enter', code: 'Enter', keyCode: 13, text: '\r' },
  tab: { key: 'Tab', code: 'Tab', keyCode: 9 },
  escape: { key: 'Escape', code: 'Escape', keyCode: 27 },
  esc: { key: 'Escape', code: 'Escape', keyCode: 27 },
  backspace: { key: 'Backspace', code: 'Backspace', keyCode: 8 },
  delete: { key: 'Delete', code: 'Delete', keyCode: 46 },
  space: { key: ' ', code: 'Space', keyCode: 32, text: ' ' },
  ' ': { key: ' ', code: 'Space', keyCode: 32, text: ' ' },
  arrowup: { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 },
  up: { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 },
  arrowdown: { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 },
  down: { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 },
  arrowleft: { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 },
  left: { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 },
  arrowright: { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 },
  right: { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 },
  home: { key: 'Home', code: 'Home', keyCode: 36 },
  end: { key: 'End', code: 'End', keyCode: 35 },
  pageup: { key: 'PageUp', code: 'PageUp', keyCode: 33 },
  pagedown: { key: 'PageDown', code: 'PageDown', keyCode: 34 },
};

function parseKeySpec(rawKey) {
  const parts = String(rawKey || '').trim().split('+').map((s) => s.trim()).filter(Boolean);
  if (parts.length === 0) throw new Error('按键名称不能为空');
  let modifiers = 0;
  let mainKey = parts[parts.length - 1];
  for (let i = 0; i < parts.length - 1; i++) {
    const mod = parts[i].toLowerCase();
    if (mod === 'alt' || mod === 'option') modifiers |= 1;
    else if (mod === 'ctrl' || mod === 'control') modifiers |= 2;
    else if (mod === 'meta' || mod === 'cmd' || mod === 'command' || mod === 'win') modifiers |= 4;
    else if (mod === 'shift') modifiers |= 8;
  }
  const lower = mainKey.toLowerCase();
  if (KEY_DEFS[lower]) {
    return { ...KEY_DEFS[lower], modifiers };
  }
  if (/^f([1-9]|1[0-2])$/i.test(mainKey)) {
    const n = Number(mainKey.slice(1));
    return { key: `F${n}`, code: `F${n}`, keyCode: 111 + n, modifiers };
  }
  if (mainKey.length === 1) {
    const upper = mainKey.toUpperCase();
    const isLetter = upper >= 'A' && upper <= 'Z';
    const isDigit = mainKey >= '0' && mainKey <= '9';
    return {
      key: mainKey,
      code: isLetter ? `Key${upper}` : isDigit ? `Digit${mainKey}` : '',
      keyCode: upper.charCodeAt(0),
      text: modifiers === 0 || modifiers === 8 ? mainKey : undefined,
      modifiers,
    };
  }
  return { key: mainKey, code: mainKey, keyCode: 0, modifiers };
}

function validateHttpUrl(raw) {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) throw new Error('URL 不能为空');
  const normalized = /^https?:\/\//i.test(text) ? text : `https://${text}`;
  let parsed;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new Error(`无效的网页地址：${text}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`仅支持打开 http/https 网页，不支持协议：${parsed.protocol}`);
  }
  return parsed.toString();
}

function createBrowserCdpController({ app, ipcMain, getMainWindow }) {
  let dockState = {
    open: false,
    activeTabId: '',
    tabs: [],
  };

  /** @type {Map<string, { resolve: Function, reject: Function, timer: NodeJS.Timeout }>} */
  const pendingUiCommands = new Map();
  /** @type {Map<number, { isolatedContextId: number | null, consoleErrors: any[], networkFailures: any[], inflightRequests: Set<string>, lastNetworkIdleAt: number, attached: boolean }>} */
  const guestStates = new Map();

  let aiIdleTimer = null;
  let aiBusyDepth = 0;
  // 接管使所有已发起的异步任务失效。即使用户很快恢复 AI，旧任务也不能继续点击或输入。
  const commands = new (require('node:async_hooks').AsyncLocalStorage)();
  let generation = 0;
  let manual = false;

  function assertAiControl() {
    if (manual || commands.getStore() !== generation) {
      throw new Error('浏览器已由用户接管，请等待用户点击“恢复 AI”后再试。');
    }
  }

  async function sendCdp(guest, method, params) {
    assertAiControl();
    return guest.debugger.sendCommand(method, params);
  }

  function sendToRenderer(channel, payload) {
    const win = getMainWindow?.();
    if (win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
      win.webContents.send(channel, payload);
      return true;
    }
    return false;
  }

  function setAiActivity(active, actionLabel = '') {
    if (aiIdleTimer) {
      clearTimeout(aiIdleTimer);
      aiIdleTimer = null;
    }
    if (active) {
      aiBusyDepth += 1;
      sendToRenderer('xiahua:browser:ai-activity', {
        active: true,
        action: actionLabel,
        tabId: dockState.activeTabId || '',
      });
    } else {
      aiBusyDepth = Math.max(0, aiBusyDepth - 1);
      if (aiBusyDepth === 0) {
        aiIdleTimer = setTimeout(() => {
          aiIdleTimer = null;
          if (aiBusyDepth === 0) {
            sendToRenderer('xiahua:browser:ai-activity', {
              active: false,
              action: '',
              tabId: dockState.activeTabId || '',
            });
          }
        }, 1600);
      }
    }
  }

  async function withAiActivity(actionLabel, fn) {
    return commands.run(generation, async () => {
      assertAiControl();
      setAiActivity(true, actionLabel);
      try {
        const result = await fn();
        assertAiControl();
        return result;
      } finally {
        if (commands.getStore() === generation) setAiActivity(false);
      }
    });
  }

  // 拦截浏览器分屏 webview 内的弹窗（target="_blank" / window.open），自动在右侧分屏新建标签页打开
  const onWebContentsCreated = (_event, contents) => {
    try {
      if (contents.getType() !== 'webview') return;
      const browserSession = session.fromPartition(BROWSER_PARTITION);
      if (contents.session !== browserSession) return;

      contents.setWindowOpenHandler(({ url }) => {
        if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
          sendToRenderer('xiahua:browser:open-tab-from-popup', {
            url,
            sourceWebContentsId: contents.id,
          });
        }
        return { action: 'deny' };
      });
    } catch {
      // ignore non-browser webContents
    }
  };
  app.on('web-contents-created', onWebContentsCreated);

  // 双向 IPC：渲染进程上报状态、回传命令结果、通知人工接管
  const onSyncState = (_event, snapshot) => {
    if (!snapshot || typeof snapshot !== 'object') return;
    dockState = {
      open: Boolean(snapshot.open),
      activeTabId: typeof snapshot.activeTabId === 'string' ? snapshot.activeTabId : '',
      tabs: Array.isArray(snapshot.tabs) ? snapshot.tabs : [],
    };
  };

  const onReplyCommand = (_event, payload) => {
    const reqId = payload?.requestId;
    if (!reqId || !pendingUiCommands.has(reqId)) return;
    const entry = pendingUiCommands.get(reqId);
    pendingUiCommands.delete(reqId);
    clearTimeout(entry.timer);
    if (payload.ok === false) {
      entry.reject(new Error(payload.error || '浏览器面板命令执行失败'));
    } else {
      entry.resolve(payload.result);
    }
  };

  const onHumanTakeover = () => {
    manual = true;
    generation++;
    for (const pending of pendingUiCommands.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error('用户已接管浏览器'));
    }
    pendingUiCommands.clear();
    if (aiIdleTimer) {
      clearTimeout(aiIdleTimer);
      aiIdleTimer = null;
    }
    aiBusyDepth = 0;
    sendToRenderer('xiahua:browser:ai-activity', {
      active: false,
      action: '',
      takeover: true,
      tabId: dockState.activeTabId || '',
    });
  };

  ipcMain.on('xiahua:browser:sync-state', onSyncState);
  ipcMain.on('xiahua:browser:command-reply', onReplyCommand);
  const resumeAi = () => {
    manual = false;
    sendToRenderer('xiahua:browser:ai-activity', { active: false, takeover: false });
  };
  ipcMain.on('xiahua:browser:resume-ai', resumeAi);
  ipcMain.on('xiahua:browser:human-takeover', onHumanTakeover);

  function invokeRendererCommand(method, params = {}, timeoutMs = 18000) {
    assertAiControl();
    return new Promise((resolve, reject) => {
      const win = getMainWindow?.();
      if (!win || win.isDestroyed()) {
        reject(new Error('虾滑桌面窗口未就绪'));
        return;
      }
      const requestId = `bcmd_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
      const timer = setTimeout(() => {
        pendingUiCommands.delete(requestId);
        reject(new Error(`浏览器面板命令超时：${method}`));
      }, timeoutMs);
      pendingUiCommands.set(requestId, { resolve, reject, timer });
      win.webContents.send('xiahua:browser:command', { requestId, method, params });
    });
  }

  function getOrCreateGuestState(wcId) {
    let st = guestStates.get(wcId);
    if (!st) {
      st = {
        isolatedContextId: null,
        consoleErrors: [],
        networkFailures: [],
        inflightRequests: new Set(),
        lastNetworkIdleAt: Date.now(),
        attached: false,
      };
      guestStates.set(wcId, st);
    }
    return st;
  }

  async function ensureDebugger(guest) {
    if (!guest || guest.isDestroyed()) {
      throw new Error('目标浏览器标签页已关闭');
    }
    const wcId = guest.id;
    const st = getOrCreateGuestState(wcId);

    if (!guest.debugger.isAttached()) {
      st.isolatedContextId = null;
      st.attached = false;
      guest.debugger.attach('1.3');
      st.attached = true;

      guest.debugger.removeAllListeners('message');
      guest.debugger.removeAllListeners('detach');

      guest.debugger.on('detach', () => {
        st.attached = false;
        st.isolatedContextId = null;
        st.inflightRequests.clear();
      });

      guest.once('destroyed', () => {
        guestStates.delete(wcId);
      });

      guest.debugger.on('message', (_ev, method, params) => {
        if (method === 'Page.frameNavigated') {
          if (!params?.frame?.parentId) {
            st.isolatedContextId = null;
            st.inflightRequests.clear();
          }
        } else if (method === 'Runtime.executionContextDestroyed') {
          if (params?.executionContextId === st.isolatedContextId) {
            st.isolatedContextId = null;
          }
        } else if (method === 'Runtime.executionContextsCleared') {
          st.isolatedContextId = null;
        } else if (method === 'Runtime.consoleAPICalled' && (params?.type === 'error' || params?.type === 'assert')) {
          const msg = (params.args || []).map((a) => a.value ?? a.description ?? '').filter(Boolean).join(' ').slice(0, 240);
          if (msg) {
            st.consoleErrors.push({ at: Date.now(), source: 'console', message: msg });
            if (st.consoleErrors.length > 20) st.consoleErrors.shift();
          }
        } else if (method === 'Runtime.exceptionThrown') {
          const details = params?.exceptionDetails;
          const msg = (details?.exception?.description || details?.text || 'Uncaught exception').slice(0, 240);
          st.consoleErrors.push({ at: Date.now(), source: 'exception', message: msg });
          if (st.consoleErrors.length > 20) st.consoleErrors.shift();
        } else if (method === 'Log.entryAdded' && params?.entry?.level === 'error') {
          st.consoleErrors.push({
            at: Date.now(),
            source: params.entry.source || 'log',
            message: String(params.entry.text || '').slice(0, 240),
          });
          if (st.consoleErrors.length > 20) st.consoleErrors.shift();
        } else if (method === 'Network.requestWillBeSent') {
          if (params?.requestId) st.inflightRequests.add(params.requestId);
        } else if (method === 'Network.loadingFinished') {
          if (params?.requestId) st.inflightRequests.delete(params.requestId);
          if (st.inflightRequests.size === 0) st.lastNetworkIdleAt = Date.now();
        } else if (method === 'Network.loadingFailed') {
          if (params?.requestId) st.inflightRequests.delete(params.requestId);
          if (st.inflightRequests.size === 0) st.lastNetworkIdleAt = Date.now();
          if (!params?.canceled) {
            st.networkFailures.push({
              at: Date.now(),
              type: params?.type || 'other',
              error: params?.errorText || 'Network failed',
            });
            if (st.networkFailures.length > 20) st.networkFailures.shift();
          }
        } else if (method === 'Network.responseReceived') {
          const status = params?.response?.status || 0;
          if (status >= 400) {
            st.networkFailures.push({
              at: Date.now(),
              status,
              url: String(params?.response?.url || '').slice(0, 140),
            });
            if (st.networkFailures.length > 20) st.networkFailures.shift();
          }
        }
      });

      await sendCdp(guest, 'Page.enable').catch(() => {});
      await sendCdp(guest, 'Runtime.enable').catch(() => {});
      await sendCdp(guest, 'Network.enable').catch(() => {});
      await sendCdp(guest, 'Log.enable').catch(() => {});
    }

    return st;
  }

  async function ensureIsolatedWorld(guest, forceNew = false) {
    const st = await ensureDebugger(guest);
    if (!forceNew && st.isolatedContextId) {
      return st.isolatedContextId;
    }
    const tree = await sendCdp(guest, 'Page.getFrameTree');
    const mainFrameId = tree?.frameTree?.frame?.id;
    if (!mainFrameId) throw new Error('无法获取当前页面主 Frame');
    const created = await sendCdp(guest, 'Page.createIsolatedWorld', {
      frameId: mainFrameId,
      worldName: 'xiahua-cdp-agent',
      grantUniveralAccess: false,
    });
    st.isolatedContextId = created.executionContextId;
    return st.isolatedContextId;
  }

  async function evalInIsolatedWorld(guest, expression) {
    let contextId = await ensureIsolatedWorld(guest, false);
    const run = async (cid) => {
      const res = await sendCdp(guest, 'Runtime.evaluate', {
        contextId: cid,
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (res?.exceptionDetails) {
        const msg = res.exceptionDetails.exception?.description || res.exceptionDetails.text || '页面脚本执行异常';
        throw new Error(msg);
      }
      return res?.result?.value;
    };

    try {
      return await run(contextId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/Cannot find context|Execution context was destroyed|Inspected target navigated/i.test(msg)) {
        contextId = await ensureIsolatedWorld(guest, true);
        return await run(contextId);
      }
      throw err;
    }
  }

  async function ensureOverlay(guest) {
    await evalInIsolatedWorld(guest, buildOverlayBootstrapCode());
  }

  async function resolveActiveGuest({ openDockIfNeeded = true, tabId = '' } = {}) {
    if (openDockIfNeeded && (!Array.isArray(dockState.tabs) || dockState.tabs.length === 0)) {
      const snap = await invokeRendererCommand('openDock', {});
      if (snap && Array.isArray(snap.tabs)) {
        dockState = {
          open: Boolean(snap.open),
          activeTabId: snap.activeTabId || '',
          tabs: snap.tabs,
        };
      }
    }
    let state = dockState;
    let targetTab = tabId
      ? state.tabs.find((t) => t.id === tabId)
      : state.tabs.find((t) => t.id === state.activeTabId) || state.tabs[0];

    if (!targetTab || !targetTab.webContentsId) {
      const latest = await invokeRendererCommand('listTabs', {});
      if (latest && Array.isArray(latest.tabs)) {
        dockState = {
          open: Boolean(latest.open),
          activeTabId: latest.activeTabId || '',
          tabs: latest.tabs,
        };
        targetTab = tabId
          ? dockState.tabs.find((t) => t.id === tabId)
          : dockState.tabs.find((t) => t.id === dockState.activeTabId) || dockState.tabs[0];
      }
    }

    if (!targetTab) {
      throw new Error('独立浏览器工作台当前还没有打开任何网页，请先调用 xiahua_browser_navigate 打开目标 URL。');
    }
    if (!targetTab.webContentsId) {
      throw new Error('当前标签页尚未加载网页内容，请先调用 xiahua_browser_navigate 打开具体网址。');
    }
    const guest = webContents.fromId(Number(targetTab.webContentsId));
    if (!guest || guest.isDestroyed()) {
      throw new Error('目标浏览器标签页 WebContents 不可用，请重新导航或切换标签页。');
    }
    return { guest, tab: targetTab };
  }

  async function waitForSettle(guest, minMs = 280, maxMs = 1500) {
    const start = Date.now();
    const st = getOrCreateGuestState(guest.id);
    await sleep(minMs);
    while (Date.now() - start < maxMs) {
      if (guest.isDestroyed()) return;
      const loading = guest.isLoading();
      const quietMs = Date.now() - st.lastNetworkIdleAt;
      if (!loading && st.inflightRequests.size === 0 && quietMs >= 240) {
        return;
      }
      await sleep(100);
    }
  }

  function buildHumanActionNotice(pageNotices) {
    if (!pageNotices) return null;
    if (pageNotices.captchaDetected) {
      return {
        required: true,
        type: 'CAPTCHA_OR_VERIFICATION',
        message: '检测到页面存在人机验证 / CAPTCHA / 滑块挑战。严禁自动点击、破解或绕过，请立即暂停并提醒用户点击顶栏第 4 个「🌐 浏览器」按钮切换到独立浏览器页面手动完成验证后再继续。',
      };
    }
    if (pageNotices.loginWallDetected) {
      return {
        required: true,
        type: 'LOGIN_REQUIRED',
        message: '检测到当前页面需要账号登录。请提示用户点击顶栏第 4 个「🌐 浏览器」按钮切换到独立浏览器页面手动登录（登录态 Cookie 会自动持久化保留），完成后再继续操作。',
      };
    }
    return null;
  }

  // ==================== 1. Navigate & Tabs ====================
  async function handleNavigate(params = {}) {
    const action = String(params.action || (params.url ? 'goto' : 'tabs')).toLowerCase();
    const labelMap = {
      goto: `打开网页 ${String(params.url || '').slice(0, 48)}`,
      new_tab: `新建标签页 ${String(params.url || '').slice(0, 40)}`,
      back: '后退',
      forward: '前进',
      reload: '刷新网页',
      switch_tab: '切换标签页',
      close_tab: '关闭标签页',
      tabs: '查看标签页列表',
    };

    return withAiActivity(labelMap[action] || '浏览器导航', async () => {
      if (action === 'tabs') {
        const res = await invokeRendererCommand('listTabs', {});
        return { ok: true, action, ...res };
      }
      if (action === 'new_tab') {
        const url = params.url ? validateHttpUrl(params.url) : '';
        const res = await invokeRendererCommand('newTab', {
          url,
          activate: params.activate !== false,
          switchToBrowser: Boolean(params.switchToBrowser),
        }, 22000);
        if (url && res?.activeTab?.webContentsId) {
          const guest = webContents.fromId(Number(res.activeTab.webContentsId));
          if (guest && !guest.isDestroyed()) {
            await ensureDebugger(guest).catch(() => {});
            await waitForSettle(guest, 350, 1500);
          }
        }
        return { ok: true, action, ...res };
      }
      if (action === 'switch_tab') {
        const res = await invokeRendererCommand('switchTab', {
          tabId: String(params.tabId || ''),
          switchToBrowser: Boolean(params.switchToBrowser),
        });
        return { ok: true, action, ...res };
      }
      if (action === 'close_tab') {
        const res = await invokeRendererCommand('closeTab', { tabId: String(params.tabId || '') });
        return { ok: true, action, ...res };
      }
      if (action === 'back' || action === 'forward' || action === 'reload') {
        const res = await invokeRendererCommand(action, { tabId: params.tabId || '' }, 20000);
        if (res?.activeTab?.webContentsId) {
          const guest = webContents.fromId(Number(res.activeTab.webContentsId));
          if (guest && !guest.isDestroyed()) {
            await ensureDebugger(guest).catch(() => {});
            await waitForSettle(guest, 300, 1500);
          }
        }
        return { ok: true, action, ...res };
      }

      // 默认：goto 在独立浏览器工作台打开目标 URL（默认后台无干扰加载并点亮顶栏浏览器图标；若 switchToBrowser=true 则直接切到浏览器页面）
      const url = validateHttpUrl(params.url);
      const res = await invokeRendererCommand('navigate', {
        url,
        tabId: params.tabId || '',
        newTab: Boolean(params.newTab),
        switchToBrowser: Boolean(params.switchToBrowser),
      }, 24000);

      let pageNotices = null;
      let humanActionRequired = null;
      if (res?.activeTab?.webContentsId) {
        const guest = webContents.fromId(Number(res.activeTab.webContentsId));
        if (guest && !guest.isDestroyed()) {
          await ensureDebugger(guest).catch(() => {});
          await waitForSettle(guest, 350, 1500);
          try {
            const quickSnap = await evalInIsolatedWorld(guest, buildSnapshotScript({ maxTextChars: 600, maxElements: 20 }));
            pageNotices = quickSnap?.pageNotices || null;
            humanActionRequired = buildHumanActionNotice(pageNotices);
            res.activeTab.title = quickSnap?.title || res.activeTab.title;
            res.activeTab.url = quickSnap?.url || res.activeTab.url;
          } catch {
            // ignore quick check error
          }
        }
      }
      return {
        ok: true,
        action: 'goto',
        ...res,
        pageNotices,
        humanActionRequired,
      };
    });
  }

  // ==================== 2. Snapshot (Aria/DOM Semantic Refs) ====================
  async function handleSnapshot(params = {}) {
    return withAiActivity('读取页面语义快照', async () => {
      const { guest, tab } = await resolveActiveGuest({
        openDockIfNeeded: true,
        tabId: params.tabId || '',
      });
      const st = await ensureDebugger(guest);
      const snapshot = await evalInIsolatedWorld(guest, buildSnapshotScript({
        maxTextChars: params.maxTextChars,
        maxElements: params.maxElements,
        includeOffscreen: params.includeOffscreen,
      }));
      const humanActionRequired = buildHumanActionNotice(snapshot?.pageNotices);
      return {
        ok: true,
        tabId: tab.id,
        ...snapshot,
        recentConsoleErrors: st.consoleErrors.slice(-8),
        recentNetworkFailures: st.networkFailures.slice(-8),
        humanActionRequired,
      };
    });
  }

  // ==================== 3. Act (CDP Trusted Input + Visual Feedback + Auto-Settle) ====================
  async function dispatchCdpClick(guest, x, y, { button = 'left', doubleClick = false } = {}) {
    const cx = Math.round(x);
    const cy = Math.round(y);
    await sendCdp(guest, 'Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: cx,
      y: cy,
      button: 'none',
    });
    await sleep(30);
    await sendCdp(guest, 'Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: cx,
      y: cy,
      button,
      clickCount: 1,
    });
    await sendCdp(guest, 'Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: cx,
      y: cy,
      button,
      clickCount: 1,
    });
    if (doubleClick) {
      await sleep(45);
      await sendCdp(guest, 'Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x: cx,
        y: cy,
        button,
        clickCount: 2,
      });
      await sendCdp(guest, 'Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: cx,
        y: cy,
        button,
        clickCount: 2,
      });
    }
  }

  async function dispatchCdpKey(guest, rawKey) {
    const spec = parseKeySpec(rawKey);
    await sendCdp(guest, 'Input.dispatchKeyEvent', {
      type: 'rawKeyDown',
      key: spec.key,
      code: spec.code,
      windowsVirtualKeyCode: spec.keyCode,
      nativeVirtualKeyCode: spec.keyCode,
      modifiers: spec.modifiers || 0,
      text: spec.text || undefined,
      unmodifiedText: spec.text || undefined,
    });
    if (spec.text) {
      await sendCdp(guest, 'Input.dispatchKeyEvent', {
        type: 'char',
        key: spec.key,
        code: spec.code,
        windowsVirtualKeyCode: spec.keyCode,
        nativeVirtualKeyCode: spec.keyCode,
        modifiers: spec.modifiers || 0,
        text: spec.text,
        unmodifiedText: spec.text,
      });
    }
    await sendCdp(guest, 'Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: spec.key,
      code: spec.code,
      windowsVirtualKeyCode: spec.keyCode,
      nativeVirtualKeyCode: spec.keyCode,
      modifiers: spec.modifiers || 0,
    });
  }

  async function handleAct(params = {}) {
    const action = String(params.action || '').toLowerCase();
    const ref = params.ref ? String(params.ref).trim() : '';
    const descMap = {
      click: `点击 ${ref || `(${params.x}, ${params.y})`}`,
      hover: `悬停 ${ref || `(${params.x}, ${params.y})`}`,
      type: `输入文本${ref ? ` → ${ref}` : ''}`,
      press_key: `按键 ${params.key || ''}`,
      select: `选择下拉项 ${ref}`,
      scroll: `滚动页面 (${params.direction || 'down'})`,
      wait: '等待页面就绪',
    };

    return withAiActivity(descMap[action] || `操作页面 (${action})`, async () => {
      const { guest, tab } = await resolveActiveGuest({
        openDockIfNeeded: true,
        tabId: params.tabId || '',
      });
      await ensureDebugger(guest);
      await ensureOverlay(guest);

      let targetInfo = null;
      const resolveTarget = async () => {
        if (ref) {
          const resolved = await evalInIsolatedWorld(guest, buildResolveAndScrollRefScript(ref));
          if (!resolved?.ok) {
            throw new Error(resolved?.error || `无法定位元素 ${ref}`);
          }
          if (resolved.isCaptchaElement) {
            return { captchaBlocked: true, resolved };
          }
          return { captchaBlocked: false, resolved };
        }
        if (typeof params.x === 'number' && typeof params.y === 'number') {
          return {
            captchaBlocked: false,
            resolved: {
              ok: true,
              ref: '',
              label: '',
              rect: { x: params.x - 12, y: params.y - 12, width: 24, height: 24 },
              cx: params.x,
              cy: params.y,
            },
          };
        }
        throw new Error(`执行 ${action} 需要提供 ref（如 "e3"）或坐标 x/y`);
      };

      const showVisualFeedback = async (info, verb, withRipple) => {
        const tagText = info.ref
          ? `${verb} ${info.ref}${info.label ? ` · ${info.label.slice(0, 18)}` : ''}`
          : verb;
        await evalInIsolatedWorld(
          guest,
          `globalThis.__xiahuaOverlayApi?.showTarget(${JSON.stringify(info.rect)}, ${Number(info.cx)}, ${Number(info.cy)}, ${JSON.stringify(tagText)}, ${withRipple ? 'true' : 'false'})`,
        ).catch(() => {});
      };

      let actionNote = '';

      if (action === 'click' || action === 'hover') {
        const res = await resolveTarget();
        if (res.captchaBlocked) {
          return {
            ok: false,
            blocked: 'CAPTCHA_GUARD',
            message: '目标元素疑似人机验证 / CAPTCHA 控件，已安全拦截。请提醒用户在右侧浏览器面板中手动完成验证后再继续。',
            humanActionRequired: {
              required: true,
              type: 'CAPTCHA_OR_VERIFICATION',
              message: '请用户在右侧浏览器面板手动完成人机验证。',
            },
          };
        }
        targetInfo = res.resolved;
        await showVisualFeedback(targetInfo, action === 'click' ? '点击' : '悬停', action === 'click');
        await sleep(170);

        if (action === 'hover') {
          await sendCdp(guest, 'Input.dispatchMouseEvent', {
            type: 'mouseMoved',
            x: Math.round(targetInfo.cx),
            y: Math.round(targetInfo.cy),
            button: 'none',
          });
          actionNote = `已悬停至 ${ref || `(${targetInfo.cx}, ${targetInfo.cy})`}`;
          await waitForSettle(guest, 240, 800);
        } else {
          await dispatchCdpClick(guest, targetInfo.cx, targetInfo.cy, {
            button: params.button === 'right' ? 'right' : 'left',
            doubleClick: Boolean(params.doubleClick),
          });
          actionNote = `已点击 ${ref || `(${targetInfo.cx}, ${targetInfo.cy})`}${targetInfo.label ? `「${targetInfo.label}」` : ''}`;
          await waitForSettle(guest, 320, 1600);
        }
      } else if (action === 'type') {
        const text = typeof params.text === 'string' ? params.text : '';
        if (ref || (typeof params.x === 'number' && typeof params.y === 'number')) {
          const res = await resolveTarget();
          if (res.captchaBlocked) {
            return {
              ok: false,
              blocked: 'CAPTCHA_GUARD',
              message: '目标输入框疑似验证码控件，已安全拦截。请提示用户在右侧浏览器手动输入。',
            };
          }
          targetInfo = res.resolved;
          await showVisualFeedback(targetInfo, '输入', true);
          await sleep(150);
          await dispatchCdpClick(guest, targetInfo.cx, targetInfo.cy);
          await sleep(80);
        }
        if (params.clearFirst !== false) {
          await dispatchCdpKey(guest, 'Control+a');
          await sleep(30);
          await dispatchCdpKey(guest, 'Backspace');
          await sleep(30);
        }
        if (text) {
          await sendCdp(guest, 'Input.insertText', { text });
        }
        if (params.submit === true) {
          await sleep(80);
          await dispatchCdpKey(guest, 'Enter');
          actionNote = `已输入「${text.slice(0, 40)}」并按 Enter 提交`;
          await waitForSettle(guest, 380, 1800);
        } else {
          actionNote = `已输入「${text.slice(0, 40)}」`;
          await waitForSettle(guest, 220, 900);
        }
      } else if (action === 'press_key') {
        const keyName = String(params.key || '').trim();
        if (!keyName) throw new Error('press_key 必须提供 key 参数（如 Enter / Escape / Tab / Control+a）');
        await dispatchCdpKey(guest, keyName);
        actionNote = `已按下按键 ${keyName}`;
        await waitForSettle(guest, 280, 1400);
      } else if (action === 'select') {
        if (!ref) throw new Error('select 必须提供下拉框的 ref 编号');
        const res = await resolveTarget();
        targetInfo = res.resolved;
        await showVisualFeedback(targetInfo, '选择', false);
        await sleep(140);
        const selRes = await evalInIsolatedWorld(
          guest,
          buildSelectOptionScript(ref, params.value, params.label),
        );
        if (!selRes?.ok) {
          return { ok: false, ...selRes };
        }
        actionNote = `已选择 ${ref} → 「${selRes.selectedLabel}」(${selRes.selectedValue})`;
        await waitForSettle(guest, 280, 1200);
      } else if (action === 'scroll') {
        const dir = String(params.direction || 'down').toLowerCase();
        const amount = Math.max(80, Math.min(3000, Number(params.amount) || 560));
        if (dir === 'top') {
          await evalInIsolatedWorld(guest, 'window.scrollTo({ top: 0, behavior: "instant" }); true');
        } else if (dir === 'bottom') {
          await evalInIsolatedWorld(guest, 'window.scrollTo({ top: document.documentElement.scrollHeight || 999999, behavior: "instant" }); true');
        } else {
          const vp = await evalInIsolatedWorld(guest, '({ w: window.innerWidth, h: window.innerHeight })').catch(() => ({ w: 600, h: 700 }));
          const dx = dir === 'right' ? amount : dir === 'left' ? -amount : 0;
          const dy = dir === 'down' ? amount : dir === 'up' ? -amount : 0;
          await sendCdp(guest, 'Input.dispatchMouseEvent', {
            type: 'mouseWheel',
            x: Math.round((vp?.w || 600) / 2),
            y: Math.round((vp?.h || 700) / 2),
            deltaX: dx,
            deltaY: dy,
          });
        }
        actionNote = `已向 ${dir} 滚动${dir === 'top' || dir === 'bottom' ? '' : ` ${amount}px`}`;
        await waitForSettle(guest, 280, 900);
      } else if (action === 'wait') {
        const waitMs = Math.max(100, Math.min(10000, Number(params.ms) || 1000));
        const waitForText = params.waitForText ? String(params.waitForText) : '';
        const waitForSelector = params.waitForSelector ? String(params.waitForSelector) : '';
        if (waitForText || waitForSelector) {
          const deadline = Date.now() + Math.max(waitMs, 3000);
          let matched = false;
          while (Date.now() < deadline) {
            const hit = await evalInIsolatedWorld(
              guest,
              `(() => {
                const txt = ${JSON.stringify(waitForText)};
                const sel = ${JSON.stringify(waitForSelector)};
                if (sel && document.querySelector(sel)) return true;
                if (txt && (document.body?.innerText || '').includes(txt)) return true;
                return false;
              })()`,
            ).catch(() => false);
            if (hit) { matched = true; break; }
            await sleep(250);
          }
          actionNote = matched ? '等待条件已满足' : '等待超时，返回当前页面状态';
        } else {
          await sleep(waitMs);
          actionNote = `已等待 ${waitMs}ms`;
        }
      } else {
        throw new Error(`不支持的浏览器动作：${action}（支持 click / type / press_key / select / hover / scroll / wait）`);
      }

      // 若点击/提交触发了新标签页打开（target="_blank" 弹窗拦截），自动跟进新激活标签页并等待加载稳定
      let activeGuest = guest;
      let activeTabIdOut = tab.id;
      if (dockState.activeTabId && dockState.activeTabId !== tab.id) {
        const deadline = Date.now() + 7000;
        while (Date.now() < deadline) {
          const cur = dockState.tabs.find((t) => t.id === dockState.activeTabId);
          if (cur?.webContentsId && !cur.loading) break;
          await sleep(180);
        }
        const switchedTab = dockState.tabs.find((t) => t.id === dockState.activeTabId);
        if (switchedTab?.webContentsId) {
          const nextGuest = webContents.fromId(Number(switchedTab.webContentsId));
          if (nextGuest && !nextGuest.isDestroyed()) {
            activeGuest = nextGuest;
            activeTabIdOut = switchedTab.id;
            await ensureDebugger(activeGuest).catch(() => {});
            await waitForSettle(activeGuest, 350, 1800);
            actionNote += `（已自动跟进新标签页 [${switchedTab.id}]）`;
          }
        }
      }

      // 动作后自动返回最新增量快照（控制紧凑预算，避免上下文膨胀）
      const st = getOrCreateGuestState(activeGuest.id);
      let snapshot = null;
      try {
        snapshot = await evalInIsolatedWorld(activeGuest, buildSnapshotScript({
          maxTextChars: 1800,
          maxElements: 65,
          includeOffscreen: false,
        }));
      } catch {
        snapshot = { url: activeGuest.getURL(), title: activeGuest.getTitle() };
      }

      return {
        ok: true,
        tabId: activeTabIdOut,
        action,
        note: actionNote,
        url: snapshot?.url || activeGuest.getURL(),
        title: snapshot?.title || activeGuest.getTitle(),
        scroll: snapshot?.scroll || null,
        elements: snapshot?.elements || [],
        textSummary: snapshot?.textSummary || '',
        recentConsoleErrors: st.consoleErrors.slice(-5),
        recentNetworkFailures: st.networkFailures.slice(-5),
        pageNotices: snapshot?.pageNotices || null,
        humanActionRequired: buildHumanActionNotice(snapshot?.pageNotices),
      };
    });
  }

  // ==================== 4. Screenshot (capturePage + Optional Set-of-Marks) ====================
  async function handleScreenshot(params = {}) {
    const annotate = Boolean(params.annotate);
    return withAiActivity(annotate ? '截取网页画面（带编号标注）' : '截取网页画面', async () => {
      const { guest, tab } = await resolveActiveGuest({
        openDockIfNeeded: true,
        tabId: params.tabId || '',
      });
      await ensureDebugger(guest);
      await ensureOverlay(guest);

      let annotatedLegend = [];
      try {
        // 先临时隐藏光标与操作高亮，避免污染截图
        await evalInIsolatedWorld(guest, 'globalThis.__xiahuaOverlayApi?.hideForScreenshot(); true').catch(() => {});

        if (annotate) {
          const snap = await evalInIsolatedWorld(guest, buildSnapshotScript({
            maxTextChars: 600,
            maxElements: 60,
            includeOffscreen: false,
          }));
          const visibleEls = (snap?.elements || []).filter((e) => e.inViewport);
          annotatedLegend = visibleEls.map((e) => ({
            ref: e.ref,
            role: e.role,
            name: e.name,
          }));
          await evalInIsolatedWorld(
            guest,
            `globalThis.__xiahuaOverlayApi?.showSomBadges(${JSON.stringify(visibleEls)}); true`,
          );
        }

        // 等待两帧（带 120ms 超时保护，防止浏览器页面处于后台层时 rAF 节流卡住）
        await Promise.race([
          evalInIsolatedWorld(
            guest,
            'new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))',
          ).catch(() => {}),
          sleep(120),
        ]);
        await sleep(60);

        const usePng = String(params.format || 'jpeg').toLowerCase() === 'png';
        const quality = Math.max(50, Math.min(95, Number(params.quality) || 82));
        let image = await guest.capturePage().catch(() => null);
        let origSize = image ? image.getSize() : { width: 0, height: 0 };

        // 若浏览器工作台处于后台层时 capturePage 返回空帧，自动回退到 CDP Page.captureScreenshot
        if (!image || origSize.width === 0 || origSize.height === 0) {
          const cdpShot = await sendCdp(guest, 'Page.captureScreenshot', {
            format: usePng ? 'png' : 'jpeg',
            ...(usePng ? {} : { quality }),
          });
          if (cdpShot?.data) {
            image = nativeImage.createFromBuffer(Buffer.from(cdpShot.data, 'base64'));
            origSize = image.getSize();
          }
        }

        const maxWidth = Math.max(480, Math.min(1920, Number(params.maxWidth) || 1280));
        if (image && origSize.width > maxWidth) {
          image = image.resize({ width: maxWidth, quality: 'good' });
        }
        const finalSize = image ? image.getSize() : { width: 0, height: 0 };
        const buf = image ? (usePng ? image.toPNG() : image.toJPEG(quality)) : Buffer.alloc(0);
        const base64 = buf.toString('base64');
        const mimeType = usePng ? 'image/png' : 'image/jpeg';

        return {
          ok: true,
          tabId: tab.id,
          url: guest.getURL(),
          title: guest.getTitle(),
          width: finalSize.width,
          height: finalSize.height,
          mimeType,
          byteLength: buf.length,
          annotated: annotate,
          annotatedCount: annotatedLegend.length,
          annotatedLegend,
          base64,
        };
      } finally {
        if (annotate) {
          await evalInIsolatedWorld(guest, 'globalThis.__xiahuaOverlayApi?.clearSomBadges(); true').catch(() => {});
        }
      }
    });
  }

  // ==================== 5. Extract (Clean Markdown / Tables JSON) ====================
  async function handleExtract(params = {}) {
    return withAiActivity('提纯网页正文与表格数据', async () => {
      const { guest, tab } = await resolveActiveGuest({
        openDockIfNeeded: true,
        tabId: params.tabId || '',
      });
      await ensureDebugger(guest);
      const res = await evalInIsolatedWorld(guest, buildExtractContentScript({
        mode: params.mode || 'auto',
        selector: params.selector || '',
        maxChars: params.maxChars,
      }));
      return {
        tabId: tab.id,
        ...res,
      };
    });
  }

  function getStatus() {
    return {
      ok: true,
      open: dockState.open,
      activeTabId: dockState.activeTabId,
      tabCount: dockState.tabs.length,
      tabs: dockState.tabs.map((t) => ({
        id: t.id,
        title: t.title,
        url: t.url,
        loading: t.loading,
        active: t.id === dockState.activeTabId,
      })),
    };
  }

  function dispose() {
    app.removeListener('web-contents-created', onWebContentsCreated);
    ipcMain.removeListener('xiahua:browser:sync-state', onSyncState);
    ipcMain.removeListener('xiahua:browser:command-reply', onReplyCommand);
    ipcMain.removeListener('xiahua:browser:human-takeover', onHumanTakeover);
    ipcMain.removeListener('xiahua:browser:resume-ai', resumeAi);
    if (aiIdleTimer) clearTimeout(aiIdleTimer);
    for (const [, pending] of pendingUiCommands) {
      clearTimeout(pending.timer);
      pending.reject(new Error('Browser controller disposed'));
    }
    pendingUiCommands.clear();
    guestStates.clear();
  }

  return {
    getStatus,
    handleNavigate,
    handleSnapshot,
    handleAct,
    handleScreenshot,
    handleExtract,
    dispose,
  };
}

module.exports = {
  BROWSER_PARTITION,
  createBrowserCdpController,
};
