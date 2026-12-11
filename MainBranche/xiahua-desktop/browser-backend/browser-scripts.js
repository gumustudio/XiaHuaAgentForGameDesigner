/**
 * 虾滑 V2 原生浏览器页面内执行脚本集合（运行于 CDP 隔离世界，零页面 JS 污染）。
 *
 * 包含四大核心能力：
 * 1. Antigravity 同款可视化操控反馈浮层（Shadow DOM 隔离、虚拟光标轨迹、高亮框、点击涟漪、SoM 角标）；
 * 2. Aria / DOM 语义标号快照引擎（生成稳定短编号 e1..eN，附带核心正文摘要与登录/验证码安全检测）；
 * 3. Ref 元素定位与视口滚动校准（精确返回最新 BoundingBox 供 CDP 硬件输入）；
 * 4. 长网页正文与 HTML 表格提纯抽取（输出干净 Markdown 与结构化 JSON）。
 */
'use strict';

function buildOverlayBootstrapCode() {
  return `(() => {
    if (globalThis.__xiahuaOverlayApi) return true;
    const HOST_ID = '__xiahua-ai-overlay-host__';

    function ensureRoot() {
      let host = document.getElementById(HOST_ID);
      if (!host) {
        host = document.createElement('div');
        host.id = HOST_ID;
        host.setAttribute('data-xiahua-overlay', '1');
        host.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none!important;z-index:2147483647;overflow:hidden;';
        const parent = document.documentElement || document.body;
        if (!parent) return null;
        parent.appendChild(host);
      }
      if (!host.shadowRoot) {
        const sr = host.attachShadow({ mode: 'open' });
        const style = document.createElement('style');
        style.textContent = \`
          :host { all: initial; pointer-events: none !important; }
          .xh-layer { position: fixed; inset: 0; pointer-events: none; overflow: hidden; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }
          .xh-layer.is-hidden { display: none !important; }
          .xh-highlight {
            position: fixed;
            border: 2px solid #3b82f6;
            background: rgba(59, 130, 246, 0.11);
            border-radius: 6px;
            box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.16), 0 4px 16px rgba(37, 99, 235, 0.18);
            transition: left 160ms cubic-bezier(0.22, 1, 0.36, 1), top 160ms cubic-bezier(0.22, 1, 0.36, 1), width 160ms ease, height 160ms ease, opacity 180ms ease;
            opacity: 0;
            box-sizing: border-box;
          }
          .xh-highlight.is-visible { opacity: 1; }
          .xh-highlight-tag {
            position: absolute;
            top: -22px;
            left: -2px;
            padding: 2px 7px;
            border-radius: 5px;
            background: #2563eb;
            color: #ffffff;
            font-size: 11px;
            font-weight: 600;
            line-height: 1.3;
            white-space: nowrap;
            box-shadow: 0 2px 8px rgba(37, 99, 235, 0.35);
          }
          .xh-cursor {
            position: fixed;
            left: 0;
            top: 0;
            width: 24px;
            height: 24px;
            margin-left: -2px;
            margin-top: -2px;
            transform: translate3d(-80px, -80px, 0);
            transition: transform 240ms cubic-bezier(0.22, 1, 0.36, 1), opacity 200ms ease;
            opacity: 0;
            filter: drop-shadow(0 2px 6px rgba(37, 99, 235, 0.45));
          }
          .xh-cursor.is-visible { opacity: 1; }
          .xh-ripple {
            position: fixed;
            width: 14px;
            height: 14px;
            margin-left: -7px;
            margin-top: -7px;
            border-radius: 50%;
            border: 2.5px solid #2563eb;
            background: rgba(59, 130, 246, 0.25);
            transform: scale(0.4);
            opacity: 0.95;
            animation: xh-ripple-anim 560ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
          }
          @keyframes xh-ripple-anim {
            0% { transform: scale(0.4); opacity: 0.95; }
            100% { transform: scale(3.4); opacity: 0; }
          }
          .xh-som-layer { position: fixed; inset: 0; pointer-events: none; }
          .xh-som-box {
            position: fixed;
            border: 1.5px solid rgba(37, 99, 235, 0.82);
            border-radius: 4px;
            box-sizing: border-box;
            background: rgba(59, 130, 246, 0.05);
          }
          .xh-som-box.role-input { border-color: rgba(16, 185, 129, 0.9); background: rgba(16, 185, 129, 0.06); }
          .xh-som-box.role-select { border-color: rgba(217, 119, 6, 0.9); background: rgba(245, 158, 11, 0.06); }
          .xh-som-badge {
            position: absolute;
            top: -1px;
            left: -1px;
            transform: translateY(-88%);
            padding: 0 4px;
            min-width: 18px;
            height: 15px;
            line-height: 15px;
            border-radius: 3px;
            background: #2563eb;
            color: #ffffff;
            font-size: 10px;
            font-weight: 700;
            text-align: center;
            box-shadow: 0 1px 3px rgba(0, 0, 0, 0.35);
            letter-spacing: -0.02em;
          }
          .xh-som-box.role-input .xh-som-badge { background: #059669; }
          .xh-som-box.role-select .xh-som-badge { background: #d97706; }
        \`;
        const layer = document.createElement('div');
        layer.className = 'xh-layer';
        layer.innerHTML = \`
          <div class="xh-highlight"><span class="xh-highlight-tag"></span></div>
          <div class="xh-cursor">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
              <path d="M4.2 3.2L19.6 10.7L12.6 12.9L9.8 19.8L4.2 3.2Z" fill="#2563eb" stroke="#ffffff" stroke-width="1.8" stroke-linejoin="round"/>
            </svg>
          </div>
          <div class="xh-som-layer"></div>
        \`;
        sr.appendChild(style);
        sr.appendChild(layer);
      }
      return host.shadowRoot;
    }

    let fadeTimer = null;
    let lastX = 120;
    let lastY = 120;

    globalThis.__xiahuaOverlayApi = {
      showTarget(rect, cx, cy, label, withRipple) {
        const sr = ensureRoot();
        if (!sr) return;
        const layer = sr.querySelector('.xh-layer');
        const box = sr.querySelector('.xh-highlight');
        const tag = sr.querySelector('.xh-highlight-tag');
        const cursor = sr.querySelector('.xh-cursor');
        layer.classList.remove('is-hidden');
        if (fadeTimer) { clearTimeout(fadeTimer); fadeTimer = null; }

        if (rect && rect.width > 0 && rect.height > 0) {
          box.style.left = Math.max(0, rect.x - 2) + 'px';
          box.style.top = Math.max(0, rect.y - 2) + 'px';
          box.style.width = Math.max(8, rect.width + 4) + 'px';
          box.style.height = Math.max(8, rect.height + 4) + 'px';
          tag.textContent = label || '';
          tag.style.display = label ? 'inline-block' : 'none';
          box.classList.add('is-visible');
        } else {
          box.classList.remove('is-visible');
        }

        if (typeof cx === 'number' && typeof cy === 'number') {
          if (!cursor.classList.contains('is-visible')) {
            cursor.style.transition = 'none';
            cursor.style.transform = 'translate3d(' + lastX + 'px,' + lastY + 'px,0)';
            void cursor.offsetWidth;
            cursor.style.transition = '';
          }
          cursor.classList.add('is-visible');
          cursor.style.transform = 'translate3d(' + Math.round(cx) + 'px,' + Math.round(cy) + 'px,0)';
          lastX = Math.round(cx);
          lastY = Math.round(cy);

          if (withRipple) {
            const ripple = document.createElement('div');
            ripple.className = 'xh-ripple';
            ripple.style.left = Math.round(cx) + 'px';
            ripple.style.top = Math.round(cy) + 'px';
            layer.appendChild(ripple);
            setTimeout(() => { try { ripple.remove(); } catch {} }, 620);
          }
        }

        fadeTimer = setTimeout(() => {
          box.classList.remove('is-visible');
          cursor.classList.remove('is-visible');
        }, 2200);
      },

      hideForScreenshot() {
        const sr = ensureRoot();
        if (!sr) return;
        const box = sr.querySelector('.xh-highlight');
        const cursor = sr.querySelector('.xh-cursor');
        box.classList.remove('is-visible');
        cursor.classList.remove('is-visible');
        sr.querySelectorAll('.xh-ripple').forEach((n) => n.remove());
      },

      showSomBadges(items) {
        const sr = ensureRoot();
        if (!sr) return 0;
        const layer = sr.querySelector('.xh-layer');
        const som = sr.querySelector('.xh-som-layer');
        layer.classList.remove('is-hidden');
        this.hideForScreenshot();
        som.innerHTML = '';
        let count = 0;
        for (const it of (items || [])) {
          if (!it || !it.rect || it.rect.width < 4 || it.rect.height < 4) continue;
          if (it.rect.y + it.rect.height < 0 || it.rect.y > window.innerHeight) continue;
          if (it.rect.x + it.rect.width < 0 || it.rect.x > window.innerWidth) continue;
          const div = document.createElement('div');
          const roleCls = (it.role === 'textbox' || it.role === 'searchbox' || it.tag === 'input' || it.tag === 'textarea')
            ? 'role-input'
            : ((it.role === 'combobox' || it.role === 'tab' || it.tag === 'select') ? 'role-select' : 'role-btn');
          div.className = 'xh-som-box ' + roleCls;
          div.style.left = Math.max(0, Math.round(it.rect.x)) + 'px';
          div.style.top = Math.max(0, Math.round(it.rect.y)) + 'px';
          div.style.width = Math.max(10, Math.round(it.rect.width)) + 'px';
          div.style.height = Math.max(10, Math.round(it.rect.height)) + 'px';
          const badge = document.createElement('span');
          badge.className = 'xh-som-badge';
          badge.textContent = it.ref;
          if (it.rect.y < 18) {
            badge.style.transform = 'translateY(0)';
          }
          div.appendChild(badge);
          som.appendChild(div);
          count++;
        }
        return count;
      },

      clearSomBadges() {
        const sr = ensureRoot();
        if (!sr) return;
        const som = sr.querySelector('.xh-som-layer');
        if (som) som.innerHTML = '';
      },
    };
    return true;
  })()`;
}

function buildSnapshotScript(options = {}) {
  const maxTextChars = Math.max(400, Math.min(12000, Number(options.maxTextChars) || 3200));
  const maxElements = Math.max(20, Math.min(180, Number(options.maxElements) || 90));
  const includeOffscreen = options.includeOffscreen !== false;

  return `(() => {
    const MAX_TEXT = ${maxTextChars};
    const MAX_ELEMENTS = ${maxElements};
    const INCLUDE_OFFSCREEN = ${includeOffscreen ? 'true' : 'false'};
    const OVERLAY_HOST_ID = '__xiahua-ai-overlay-host__';

    const clean = (s) => String(s || '').replace(/\\s+/g, ' ').trim();
    const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

    function isVisible(el) {
      if (!el || !el.isConnected) return false;
      if (el.id === OVERLAY_HOST_ID || el.closest?.('#' + OVERLAY_HOST_ID)) return false;
      const style = window.getComputedStyle(el);
      if (!style) return false;
      if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
      if (parseFloat(style.opacity || '1') <= 0.02) return false;
      const rect = el.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) return false;
      return true;
    }

    function getAccessibleName(el) {
      const ariaLabel = clean(el.getAttribute('aria-label'));
      if (ariaLabel) return ariaLabel;
      const labelledBy = clean(el.getAttribute('aria-labelledby'));
      if (labelledBy) {
        const parts = labelledBy.split(/\\s+/).map((id) => clean(document.getElementById(id)?.innerText || document.getElementById(id)?.textContent || '')).filter(Boolean);
        if (parts.length) return parts.join(' ');
      }
      const tag = el.tagName.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') {
        if (el.id) {
          const lbl = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
          if (lbl) {
            const t = clean(lbl.innerText || lbl.textContent);
            if (t) return t;
          }
        }
        const parentLabel = el.closest('label');
        if (parentLabel) {
          const clone = parentLabel.cloneNode(true);
          clone.querySelectorAll('input,textarea,select').forEach((n) => n.remove());
          const t = clean(clone.textContent);
          if (t) return t;
        }
        const ph = clean(el.getAttribute('placeholder'));
        if (ph) return ph;
        const title = clean(el.getAttribute('title') || el.getAttribute('name'));
        if (title) return title;
      }
      const titleAttr = clean(el.getAttribute('title'));
      const text = clean(el.innerText || el.textContent);
      if (text) return text;
      const img = el.querySelector('img[alt]');
      if (img) {
        const alt = clean(img.getAttribute('alt'));
        if (alt) return alt;
      }
      return titleAttr || clean(el.getAttribute('value')) || '';
    }

    function inferRole(el) {
      const explicit = clean(el.getAttribute('role')).toLowerCase();
      if (explicit) return explicit;
      const tag = el.tagName.toLowerCase();
      if (tag === 'a') return 'link';
      if (tag === 'button' || tag === 'summary') return 'button';
      if (tag === 'textarea') return 'textbox';
      if (tag === 'select') return 'combobox';
      if (tag === 'input') {
        const t = (el.getAttribute('type') || 'text').toLowerCase();
        if (t === 'search') return 'searchbox';
        if (t === 'checkbox') return 'checkbox';
        if (t === 'radio') return 'radio';
        if (t === 'submit' || t === 'button' || t === 'reset') return 'button';
        return 'textbox';
      }
      if (el.isContentEditable) return 'textbox';
      return 'button';
    }

    // 1. 收集可交互元素并建立隔离世界 Ref 映射表
    const INTERACTIVE_SELECTOR = [
      'a[href]',
      'button',
      'input:not([type="hidden"])',
      'textarea',
      'select',
      'summary',
      '[role="button"]',
      '[role="link"]',
      '[role="tab"]',
      '[role="textbox"]',
      '[role="searchbox"]',
      '[role="combobox"]',
      '[role="checkbox"]',
      '[role="radio"]',
      '[role="switch"]',
      '[role="menuitem"]',
      '[role="option"]',
      '[contenteditable="true"]',
      '[tabindex]:not([tabindex="-1"])',
    ].join(',');

    const rawCandidates = [];
    const seen = new Set();

    function collectFromRoot(root) {
      let nodes;
      try {
        nodes = root.querySelectorAll(INTERACTIVE_SELECTOR);
      } catch {
        return;
      }
      for (const el of nodes) {
        if (seen.has(el)) continue;
        seen.add(el);
        if (!isVisible(el)) continue;
        const tag = el.tagName.toLowerCase();
        // 跳过没有实际交互标签/文字的纯容器 tabindex 元素
        if (el.hasAttribute('tabindex') && !el.matches('a[href],button,input,textarea,select,summary,[role],[contenteditable="true"]')) {
          const cs = window.getComputedStyle(el);
          if (cs.cursor !== 'pointer') continue;
        }
        const rect = el.getBoundingClientRect();
        const inViewport = rect.bottom > 0 && rect.top < window.innerHeight && rect.right > 0 && rect.left < window.innerWidth;
        if (!INCLUDE_OFFSCREEN && !inViewport) continue;
        if (rect.top > window.innerHeight * 3.5 || rect.bottom < -window.innerHeight * 1.5) continue;

        const name = clip(getAccessibleName(el), 90);
        const role = inferRole(el);
        if (!name && role !== 'textbox' && role !== 'searchbox' && role !== 'combobox' && tag !== 'input' && tag !== 'textarea' && tag !== 'select') {
          continue;
        }
        rawCandidates.push({ el, tag, role, name, rect, inViewport });
      }
      // 轻度扫描一层开放 ShadowRoot（跳过我们自己的浮层）
      try {
        for (const host of root.querySelectorAll('*')) {
          if (host.id === OVERLAY_HOST_ID) continue;
          if (host.shadowRoot) collectFromRoot(host.shadowRoot);
        }
      } catch {}
    }

    collectFromRoot(document);

    // 优先排序：视口内元素优先，其次按从上到下、从左到右
    rawCandidates.sort((a, b) => {
      if (a.inViewport !== b.inViewport) return a.inViewport ? -1 : 1;
      const dy = Math.round(a.rect.top / 16) - Math.round(b.rect.top / 16);
      if (dy !== 0) return dy;
      return a.rect.left - b.rect.left;
    });

    const selected = rawCandidates.slice(0, MAX_ELEMENTS);
    const refMap = new Map();
    const elements = [];

    selected.forEach((item, idx) => {
      const ref = 'e' + (idx + 1);
      refMap.set(ref, item.el);
      const el = item.el;
      const entry = {
        ref,
        role: item.role,
        tag: item.tag,
        name: item.name,
        inViewport: item.inViewport,
        rect: {
          x: Math.round(item.rect.left),
          y: Math.round(item.rect.top),
          width: Math.round(item.rect.width),
          height: Math.round(item.rect.height),
        },
      };
      if (item.tag === 'input' || item.tag === 'textarea') {
        const inputType = (el.getAttribute('type') || 'text').toLowerCase();
        if (inputType !== 'password') {
          const val = clean(el.value);
          if (val) entry.value = clip(val, 80);
        } else {
          entry.type = 'password';
        }
        const ph = clean(el.getAttribute('placeholder'));
        if (ph && ph !== entry.name) entry.placeholder = clip(ph, 60);
      } else if (item.tag === 'select') {
        const opt = el.options?.[el.selectedIndex];
        if (opt) entry.value = clip(clean(opt.text || opt.value), 60);
        entry.optionCount = el.options?.length || 0;
      } else if (item.tag === 'a') {
        const href = el.getAttribute('href') || '';
        if (href && !href.startsWith('javascript:')) entry.href = clip(href, 110);
      }
      if (el.disabled || el.getAttribute('aria-disabled') === 'true') entry.disabled = true;
      if (typeof el.checked === 'boolean' && (item.role === 'checkbox' || item.role === 'radio')) entry.checked = el.checked;
      if (el.getAttribute('aria-expanded') !== null) entry.expanded = el.getAttribute('aria-expanded') === 'true';
      if (el.getAttribute('aria-selected') === 'true') entry.selected = true;
      elements.push(entry);
    });

    globalThis.__xiahuaRefMap = refMap;
    globalThis.__xiahuaLastSnapshotElements = elements;

    // 2. 提取核心可读正文摘要（优先 main / article，按标题与段落结构紧凑输出）
    const mainRoot = document.querySelector('main, article, [role="main"], #content, #mw-content-text, .markdown-body') || document.body;
    const textLines = [];
    const seenLine = new Set();
    let totalChars = 0;

    if (mainRoot) {
      const blocks = mainRoot.querySelectorAll('h1, h2, h3, h4, p, li, pre, blockquote, tr, dt, dd');
      const sourceNodes = blocks.length > 0 ? blocks : [mainRoot];
      for (const node of sourceNodes) {
        if (totalChars >= MAX_TEXT) break;
        if (!isVisible(node)) continue;
        if (node.closest('nav, header, footer, aside, script, style, noscript, #' + OVERLAY_HOST_ID)) continue;
        const tag = node.tagName.toLowerCase();
        let line = '';
        if (tag === 'tr') {
          const cells = Array.from(node.querySelectorAll('th, td')).map((c) => clean(c.innerText || c.textContent)).filter(Boolean);
          if (cells.length) line = '| ' + cells.join(' | ') + ' |';
        } else {
          line = clean(node.innerText || node.textContent);
        }
        if (!line || line.length < 2) continue;
        if (tag === 'h1') line = '# ' + line;
        else if (tag === 'h2') line = '## ' + line;
        else if (tag === 'h3' || tag === 'h4') line = '### ' + line;
        else if (tag === 'li') line = '- ' + line;

        const key = line.slice(0, 120);
        if (seenLine.has(key)) continue;
        seenLine.add(key);
        const remain = MAX_TEXT - totalChars;
        const finalLine = line.length > remain ? line.slice(0, Math.max(0, remain - 1)) + '…' : line;
        textLines.push(finalLine);
        totalChars += finalLine.length + 1;
      }
      if (textLines.length === 0) {
        const fallback = clean(mainRoot.innerText || '');
        if (fallback) textLines.push(clip(fallback, MAX_TEXT));
      }
    }

    // 3. 安全检测：识别 CAPTCHA / 人机验证挑战与登录鉴权墙（供 AI 自动暂停并交由人工接管）
    const captchaSignals = [];
    const captchaSelectors = [
      'iframe[src*="recaptcha"]',
      'iframe[src*="hcaptcha"]',
      'iframe[src*="challenges.cloudflare.com"]',
      'iframe[src*="turnstile"]',
      'iframe[src*="geetest"]',
      'iframe[src*="tcaptcha"]',
      '.g-recaptcha',
      '.h-captcha',
      '.cf-turnstile',
      '#cf-challenge-running',
      '.geetest_holder',
      '.nc_wrapper',
      '[class*="captcha" i]',
      '[id*="captcha" i]',
    ];
    for (const sel of captchaSelectors) {
      try {
        const hit = document.querySelector(sel);
        if (hit && isVisible(hit)) {
          captchaSignals.push(sel);
          break;
        }
      } catch {}
    }
    const visibleBodyHead = clean((document.body?.innerText || '').slice(0, 1800));
    if (/(verify you are human|are you a robot|just a moment|cloudflare|安全验证|人机验证|拖动滑块完成拼图|点击完成验证|行为验证)/i.test(visibleBodyHead)) {
      if (document.title.toLowerCase().includes('just a moment') || visibleBodyHead.length < 600 || captchaSignals.length > 0) {
        captchaSignals.push('challenge-text');
      }
    }

    const passwordInputs = Array.from(document.querySelectorAll('input[type="password"]')).filter(isVisible);
    const loginWallDetected = passwordInputs.length > 0 && (
      /login|signin|sign-in|auth|passport|oauth|sso/i.test(window.location.href)
      || /(登录|登入|Sign in|Log in)/i.test(document.title)
    );

    const scrollMaxY = Math.max(0, (document.documentElement.scrollHeight || document.body?.scrollHeight || 0) - window.innerHeight);
    const scrollMaxX = Math.max(0, (document.documentElement.scrollWidth || document.body?.scrollWidth || 0) - window.innerWidth);
    const scrollY = Math.round(window.scrollY || 0);
    const percentY = scrollMaxY > 0 ? Math.min(100, Math.round((scrollY / scrollMaxY) * 100)) : 100;

    return {
      url: window.location.href,
      title: document.title || '',
      readyState: document.readyState,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      scroll: { x: Math.round(window.scrollX || 0), y: scrollY, maxX: Math.round(scrollMaxX), maxY: Math.round(scrollMaxY), percentY },
      totalInteractiveCandidates: rawCandidates.length,
      elements,
      textSummary: textLines.join('\\n'),
      pageNotices: {
        captchaDetected: captchaSignals.length > 0,
        captchaSignals,
        loginWallDetected,
      },
    };
  })()`;
}

function buildResolveAndScrollRefScript(ref) {
  return `(async () => {
    const refKey = ${JSON.stringify(String(ref || ''))};
    const map = globalThis.__xiahuaRefMap;
    if (!map || typeof map.get !== 'function') {
      return { ok: false, error: '当前页面尚未建立元素快照，请先调用 xiahua_browser_snapshot 获取最新 ref 编号。' };
    }
    const el = map.get(refKey);
    if (!el || !el.isConnected) {
      return { ok: false, error: '元素 ' + refKey + ' 已失效或页面已重新渲染，请重新调用 xiahua_browser_snapshot 获取最新编号。' };
    }
    try {
      el.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'center' });
    } catch {
      try { el.scrollIntoView(true); } catch {}
    }
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

    const rect = el.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) {
      return { ok: false, error: '元素 ' + refKey + ' 当前不可见（尺寸为 0）。' };
    }
    const cx = Math.max(2, Math.min(window.innerWidth - 2, rect.left + rect.width / 2));
    const cy = Math.max(2, Math.min(window.innerHeight - 2, rect.top + rect.height / 2));
    const tag = el.tagName.toLowerCase();
    const role = (el.getAttribute('role') || '').toLowerCase();
    const inputType = (el.getAttribute('type') || '').toLowerCase();
    const label = (el.getAttribute('aria-label') || el.innerText || el.getAttribute('placeholder') || el.getAttribute('title') || '').replace(/\\s+/g, ' ').trim().slice(0, 48);

    // 防止意外点击验证码元素
    const combinedAttr = [el.id, el.className, el.getAttribute('aria-label'), el.getAttribute('name'), el.getAttribute('title')].filter(Boolean).join(' ');
    const isCaptchaElement = /recaptcha|hcaptcha|turnstile|geetest|captcha|滑块验证|人机验证/i.test(combinedAttr)
      || Boolean(el.closest?.('.g-recaptcha, .h-captcha, .cf-turnstile, .geetest_holder, .nc_wrapper'));

    return {
      ok: true,
      ref: refKey,
      tag,
      role,
      inputType,
      label,
      isEditable: tag === 'input' || tag === 'textarea' || el.isContentEditable,
      disabled: Boolean(el.disabled || el.getAttribute('aria-disabled') === 'true'),
      isCaptchaElement,
      rect: {
        x: Math.round(rect.left),
        y: Math.round(rect.top),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      },
      cx: Math.round(cx),
      cy: Math.round(cy),
    };
  })()`;
}

function buildSelectOptionScript(ref, value, label) {
  return `(() => {
    const refKey = ${JSON.stringify(String(ref || ''))};
    const targetVal = ${value !== undefined && value !== null ? JSON.stringify(String(value)) : 'null'};
    const targetLabel = ${label !== undefined && label !== null ? JSON.stringify(String(label)) : 'null'};
    const el = globalThis.__xiahuaRefMap?.get?.(refKey);
    if (!el || !el.isConnected) return { ok: false, error: '元素 ' + refKey + ' 已失效，请重新 snapshot。' };
    if (el.tagName.toLowerCase() !== 'select') {
      return { ok: false, error: '元素 ' + refKey + ' 不是原生 <select> 下拉框（实际为 <' + el.tagName.toLowerCase() + '>），请改用 click 打开自定义下拉菜单。' };
    }
    const opts = Array.from(el.options || []);
    let matched = null;
    if (targetVal !== null) {
      matched = opts.find((o) => o.value === targetVal);
    }
    if (!matched && targetLabel !== null) {
      const needle = targetLabel.trim().toLowerCase();
      matched = opts.find((o) => o.text.trim().toLowerCase() === needle)
        || opts.find((o) => o.text.trim().toLowerCase().includes(needle));
    }
    if (!matched && targetVal !== null) {
      const needle = targetVal.trim().toLowerCase();
      matched = opts.find((o) => o.text.trim().toLowerCase() === needle || o.text.trim().toLowerCase().includes(needle));
    }
    if (!matched) {
      return {
        ok: false,
        error: '未找到匹配的下拉选项',
        availableOptions: opts.slice(0, 30).map((o) => ({ value: o.value, label: o.text.trim() })),
      };
    }
    const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value')?.set;
    if (setter) setter.call(el, matched.value);
    else el.value = matched.value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return { ok: true, selectedValue: matched.value, selectedLabel: matched.text.trim() };
  })()`;
}

function buildExtractContentScript(options = {}) {
  const mode = String(options.mode || 'auto').toLowerCase();
  const selector = options.selector ? String(options.selector) : '';
  const maxChars = Math.max(1000, Math.min(40000, Number(options.maxChars) || 14000));

  return `(() => {
    const MODE = ${JSON.stringify(mode)};
    const SELECTOR = ${JSON.stringify(selector)};
    const MAX_CHARS = ${maxChars};
    const OVERLAY_HOST_ID = '__xiahua-ai-overlay-host__';
    const clean = (s) => String(s || '').replace(/\\s+/g, ' ').trim();

    function isVisible(el) {
      if (!el || !el.isConnected) return false;
      if (el.id === OVERLAY_HOST_ID || el.closest?.('#' + OVERLAY_HOST_ID)) return false;
      const st = window.getComputedStyle(el);
      if (!st || st.display === 'none' || st.visibility === 'hidden') return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    }

    const scopeRoot = SELECTOR
      ? document.querySelector(SELECTOR)
      : (document.querySelector('main, article, [role="main"], #mw-content-text, #content, .markdown-body') || document.body);

    if (!scopeRoot) {
      return { ok: false, error: SELECTOR ? '未找到匹配选择器的元素：' + SELECTOR : '页面正文容器为空' };
    }

    function extractTable(tableEl, index) {
      const caption = clean(tableEl.querySelector('caption')?.innerText || '');
      const trs = Array.from(tableEl.querySelectorAll('tr')).filter((tr) => {
        if (!isVisible(tr)) return false;
        // 避免把嵌套子表格的行重复算入外层表格
        return tr.closest('table') === tableEl;
      });
      if (trs.length === 0) return null;

      const grid = [];
      for (const tr of trs) {
        const cells = Array.from(tr.children).filter((c) => c.tagName === 'TH' || c.tagName === 'TD');
        const rowVals = cells.map((c) => clean(c.innerText || c.textContent).replace(/\\|/g, '\\\\|'));
        if (rowVals.some(Boolean)) grid.push({ isHeader: cells.every((c) => c.tagName === 'TH'), values: rowVals });
      }
      if (grid.length === 0) return null;

      const colCount = Math.max(...grid.map((r) => r.values.length));
      if (colCount === 0) return null;
      const pad = (arr) => Array.from({ length: colCount }, (_, i) => arr[i] ?? '');

      const hasHeaderRow = grid[0].isHeader || grid.length >= 2;
      const headers = hasHeaderRow ? pad(grid[0].values) : Array.from({ length: colCount }, (_, i) => 'Col' + (i + 1));
      const dataRows = (hasHeaderRow ? grid.slice(1) : grid).map((r) => pad(r.values));

      const mdLines = [
        '| ' + headers.join(' | ') + ' |',
        '| ' + headers.map(() => '---').join(' | ') + ' |',
        ...dataRows.slice(0, 120).map((r) => '| ' + r.join(' | ') + ' |'),
      ];
      return {
        index: index + 1,
        caption,
        headers,
        rowCount: dataRows.length,
        rows: dataRows.slice(0, 120).map((r) => {
          const obj = {};
          headers.forEach((h, i) => { obj[h || ('Col' + (i + 1))] = r[i]; });
          return obj;
        }),
        markdown: mdLines.join('\\n'),
      };
    }

    const allTables = Array.from(scopeRoot.querySelectorAll('table'))
      .filter(isVisible)
      .map((tbl, idx) => extractTable(tbl, idx))
      .filter(Boolean);

    if (MODE === 'tables') {
      return {
        ok: true,
        mode: 'tables',
        url: window.location.href,
        title: document.title || '',
        tableCount: allTables.length,
        tables: allTables.slice(0, 12),
      };
    }

    // Markdown 正文抽取（保留标题层次、段落、列表、代码块、引用与表格）
    const out = [];
    const seen = new Set();
    const visitedTables = new Set();

    function walk(node) {
      if (!node || node.nodeType !== 1) return;
      if (!isVisible(node)) return;
      const tag = node.tagName.toLowerCase();
      if (['script', 'style', 'noscript', 'svg', 'canvas', 'iframe', 'nav', 'footer', 'aside'].includes(tag)) return;
      if (node.id === OVERLAY_HOST_ID) return;

      if (tag === 'table') {
        if (visitedTables.has(node)) return;
        visitedTables.add(node);
        const tbl = extractTable(node, visitedTables.size - 1);
        if (tbl?.markdown) out.push('\\n' + tbl.markdown + '\\n');
        return;
      }

      if (/^h[1-6]$/.test(tag)) {
        const t = clean(node.innerText || node.textContent);
        if (t && !seen.has(tag + ':' + t)) {
          seen.add(tag + ':' + t);
          out.push('\\n' + '#'.repeat(Number(tag[1])) + ' ' + t + '\\n');
        }
        return;
      }

      if (tag === 'pre') {
        const code = (node.innerText || node.textContent || '').trim();
        if (code) out.push('\\n\`\`\`\\n' + code.slice(0, 2400) + '\\n\`\`\`\\n');
        return;
      }

      if (tag === 'blockquote') {
        const t = clean(node.innerText || node.textContent);
        if (t) out.push('> ' + t);
        return;
      }

      if (tag === 'li') {
        // 避免嵌套列表父 li 重复输出子列表文本
        const hasNestedList = Boolean(node.querySelector('ul, ol'));
        if (!hasNestedList) {
          const t = clean(node.innerText || node.textContent);
          if (t && !seen.has('li:' + t.slice(0, 120))) {
            seen.add('li:' + t.slice(0, 120));
            out.push('- ' + t);
          }
          return;
        }
      }

      if (tag === 'p') {
        const t = clean(node.innerText || node.textContent);
        if (t && !seen.has('p:' + t.slice(0, 120))) {
          seen.add('p:' + t.slice(0, 120));
          out.push(t);
        }
        return;
      }

      for (const child of node.children) {
        walk(child);
      }
    }

    walk(scopeRoot);
    let markdown = out.join('\\n').replace(/\\n{3,}/g, '\\n\\n').trim();
    const rawInnerLines = String(scopeRoot.innerText || '')
      .split(/\\r?\\n/)
      .map((l) => clean(l))
      .filter((l) => l.length > 0);
    const dedupInner = [];
    const seenInner = new Set();
    for (const l of rawInnerLines) {
      const k = l.slice(0, 120);
      if (seenInner.has(k)) continue;
      seenInner.add(k);
      dedupInner.push(l);
    }
    const fallbackText = dedupInner.join('\\n');
    // 兼容现代 SPA（React/Tailwind 用 div/a 卡片而非 <p> 标签）页面：语义段落过稀时自动补充可视文本行
    if (!markdown || (markdown.length < 240 && fallbackText.length > Math.max(120, markdown.length * 2))) {
      const tableMd = allTables.length > 0 ? '\\n\\n' + allTables.slice(0, 4).map((t) => t.markdown).join('\\n\\n') : '';
      markdown = (fallbackText + tableMd).trim();
    }
    const totalLength = markdown.length;
    const truncated = totalLength > MAX_CHARS;
    if (truncated) {
      markdown = markdown.slice(0, MAX_CHARS) + '\\n\\n...[内容已按预算截断，可传入 selector 或增大 maxChars 分段读取]';
    }

    return {
      ok: true,
      mode: MODE,
      url: window.location.href,
      title: document.title || '',
      totalLength,
      truncated,
      tableCount: allTables.length,
      markdown,
      tables: MODE === 'auto' && allTables.length > 0 ? allTables.slice(0, 4) : [],
    };
  })()`;
}

module.exports = {
  buildOverlayBootstrapCode,
  buildSnapshotScript,
  buildResolveAndScrollRefScript,
  buildSelectOptionScript,
  buildExtractContentScript,
};
