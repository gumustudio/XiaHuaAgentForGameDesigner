/**
 * 虾滑 V2 同屏真浏览器 AI 工具集（挂载于 preset-xiahua-designer 预设作用域内）。
 *
 * 彻底移除旧无头 Playwright MCP 隔离实现，改为 100% 实时绑定右侧外层分屏真浏览器 + Electron 原生 CDP 内核：
 * 1. `xiahua_browser_navigate`   — 打开网址（自动滑出分屏浏览器）、前进/后退/刷新与多标签页管理
 * 2. `xiahua_browser_snapshot`   — Aria/DOM 语义标号快照（[e1..eN] 可交互元素 + 正文摘要 + 错误/验证码感知）
 * 3. `xiahua_browser_act`        — CDP 硬件级可信操作（click/type/press_key/select/hover/scroll/wait + 光标高亮反馈 + 自动稳定）
 * 4. `xiahua_browser_screenshot` — `capturePage()` 真截屏（支持 annotate=true 绘制 SoM 角标），经 `createMcpToolDefinition` 投影为多模态图片块
 * 5. `xiahua_browser_extract`    — 一键将长网页正文或 `<table>` 提纯为干净 Markdown / 结构化 JSON
 */
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { callBrowserCtl, getBrowserCtlConfig, validateHttpUrl } from './index.ts'

const __dirname = dirname(fileURLToPath(import.meta.url))
const DEV_DSH_DIR = resolve(__dirname, '..', '..', '..', 'deepseek-harness')

async function loadMcpClientModule(): Promise<any | null> {
  const dshRoot = (process.env.XIAHUA_DSH_DIR || '').trim()
  const candidates = [
    dshRoot ? join(dshRoot, 'node_modules', '@deepseek-ai', 'dsh-mcp-client', 'lib', 'index.js') : '',
    dshRoot ? join(dshRoot, 'packages', 'mcp', 'mcp-client', 'lib', 'index.js') : '',
    join(DEV_DSH_DIR, 'packages', 'mcp', 'mcp-client', 'lib', 'index.js'),
  ]
  for (const candidate of candidates) {
    if (!candidate || !existsSync(candidate)) continue
    try {
      return await import(pathToFileURL(candidate).href)
    } catch (err) {
      console.warn(`[XiaHua Browser] 加载 @deepseek-ai/dsh-mcp-client 失败 (${candidate}):`, err instanceof Error ? err.message : String(err))
    }
  }
  return null
}

const mcpClientMod = await loadMcpClientModule()
const createMcpToolDefinition: ((ctx: any, opts: any) => any) | null =
  typeof mcpClientMod?.createMcpToolDefinition === 'function' ? mcpClientMod.createMcpToolDefinition : null

const SAFETY_REMINDER =
  '安全接力准则：若检测到页面处于登录鉴权页或出现任何 CAPTCHA / 滑块 / 人机验证（如 reCAPTCHA、hCaptcha、Cloudflare Turnstile 等），严禁尝试自动点击、破解或绕过验证，必须立即暂停并友好提示用户点击顶栏第 4 个「🌐 浏览器」按钮切换到独立浏览器工作台页面手动完成后再继续。'

function formatTabsList(tabs: any[] = [], activeTabId = ''): string {
  if (!Array.isArray(tabs) || tabs.length === 0) return '（当前无打开标签页）'
  return tabs
    .map((t) => {
      const mark = t.id === activeTabId || t.active ? '*' : ' '
      const title = t.title || '无标题'
      const url = t.url || 'about:blank'
      return `${mark} [${t.id}] ${title} — ${url}`
    })
    .join('\n')
}

function formatElementLine(el: any): string {
  const parts: string[] = [`[${el.ref}]`, el.role || el.tag || 'el']
  if (el.name) parts.push(`"${el.name}"`)
  if (el.placeholder) parts.push(`placeholder="${el.placeholder}"`)
  if (el.value !== undefined && el.value !== '') parts.push(`val="${el.value}"`)
  if (el.type === 'password') parts.push('(password)')
  if (el.checked === true) parts.push('[checked]')
  if (el.selected === true) parts.push('[selected]')
  if (el.expanded === true) parts.push('[expanded]')
  if (el.disabled === true) parts.push('[disabled]')
  if (el.optionCount) parts.push(`(${el.optionCount} options)`)
  if (el.inViewport === false) parts.push('[offscreen]')
  if (el.href) parts.push(`-> ${el.href}`)
  return parts.join(' ')
}

function formatHumanActionAlert(humanActionRequired: any): string {
  if (!humanActionRequired?.required) return ''
  return `\n> ⚠️ [需要人工接管 · ${humanActionRequired.type}] ${humanActionRequired.message}\n`
}

function formatSnapshotText(data: any, heading = '页面语义快照'): string {
  const lines: string[] = [`# ${heading}`]
  if (data.note) lines.push(`执行结果: ${data.note}`)
  lines.push(`标题: ${data.title || '（无标题）'}`)
  lines.push(`URL: ${data.url || ''}`)
  if (data.viewport && data.scroll) {
    lines.push(
      `视口: ${data.viewport.width}x${data.viewport.height} | 滚动: ${data.scroll.y}/${data.scroll.maxY} (${data.scroll.percentY}%)`,
    )
  }
  const alert = formatHumanActionAlert(data.humanActionRequired)
  if (alert) lines.push(alert)

  const elements = Array.isArray(data.elements) ? data.elements : []
  lines.push(`\n## 可交互元素（共 ${elements.length} 项${data.totalInteractiveCandidates > elements.length ? ` / 页面总计 ${data.totalInteractiveCandidates}` : ''}）`)
  if (elements.length === 0) {
    lines.push('（当前未检测到可见可交互元素）')
  } else {
    for (const el of elements) {
      lines.push(formatElementLine(el))
    }
  }

  if (data.textSummary) {
    lines.push('\n## 页面核心正文摘要')
    lines.push(String(data.textSummary))
  }

  const errs = Array.isArray(data.recentConsoleErrors) ? data.recentConsoleErrors : []
  const netFails = Array.isArray(data.recentNetworkFailures) ? data.recentNetworkFailures : []
  if (errs.length > 0 || netFails.length > 0) {
    lines.push('\n## 最近控制台 / 网络异常')
    for (const e of errs) lines.push(`- [console/${e.source}] ${e.message}`)
    for (const n of netFails) lines.push(`- [network] ${n.status ? `HTTP ${n.status}` : n.error} ${n.url || ''}`.trim())
  }

  return lines.join('\n')
}

export const name = 'xiahua-browser-ai'
export const inject = ['tools']

export function apply(ctx: any): void {
  const cfg = getBrowserCtlConfig()
  if (!cfg.url || !cfg.token) {
    console.warn('[XiaHua Browser] 未检测到 XIAHUA_BROWSER_CTL_URL/TOKEN，浏览器工具将处于待机提示态（不影响普通会话）。')
  }

  // 1. xiahua_browser_navigate
  ctx.tools.register({
    name: 'xiahua_browser_navigate',
    description:
      `操控虾滑独立浏览器工作台（顶栏第 4 个按钮 🌐，与 Univer 表格工作台同级独立页面，持久保留用户登录态 Cookie，不受 X-Frame-Options 限制）打开指定网页，或执行前进、后退、刷新及多标签页管理（tabs/new_tab/switch_tab/close_tab）。默认在后台浏览器工作台中无干扰打开（不打断当前聊天视图并点亮顶栏浏览器图标）；仅当用户明确要求“在浏览器打开给我看”时可设 switchToBrowser=true 直接切到浏览器页面。打开网页后建议调用 xiahua_browser_snapshot 查看可交互元素编号。${SAFETY_REMINDER}`,
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['goto', 'back', 'forward', 'reload', 'tabs', 'new_tab', 'switch_tab', 'close_tab'],
          description: '导航动作；传入 url 且省略 action 时默认为 goto。',
        },
        url: {
          type: 'string',
          description: '目标 HTTP(S) 网页地址（action 为 goto 或 new_tab 时使用）。',
        },
        tabId: {
          type: 'string',
          description: '目标标签页 ID（switch_tab / close_tab 或指定某个标签页导航时使用）。',
        },
        newTab: {
          type: 'boolean',
          description: 'action 为 goto 时是否强制在新标签页打开（默认 false，在当前标签页打开）。',
        },
        switchToBrowser: {
          type: 'boolean',
          description: '是否自动把主界面切换到独立浏览器工作台页面（默认 false，保持在对话页以免打断用户阅读；当用户明确希望直接看网页或需要手动登录时可设为 true）。',
        },
      },
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args: unknown, value: unknown) => [
        { type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) },
      ],
    },
    async execute(args: { action?: string; url?: string; tabId?: string; newTab?: boolean; switchToBrowser?: boolean }) {
      const action = String(args?.action || (args?.url ? 'goto' : 'tabs')).toLowerCase()
      const payload: Record<string, unknown> = {
        action,
        tabId: args?.tabId || '',
        newTab: Boolean(args?.newTab),
        switchToBrowser: Boolean(args?.switchToBrowser),
      }
      if (args?.url) {
        payload.url = validateHttpUrl(args.url)
      }
      const res = await callBrowserCtl('/navigate', payload, { timeoutMs: 30000 })
      const lines: string[] = [
        `浏览器导航完成 (${res.action || action})`,
      ]
      if (res.note) lines.push(`说明: ${res.note}`)
      if (res.activeTab) {
        lines.push(`当前活动标签: [${res.activeTab.id}] ${res.activeTab.title || '无标题'} — ${res.activeTab.url || ''}`)
      }
      const alert = formatHumanActionAlert(res.humanActionRequired)
      if (alert) lines.push(alert)
      if (Array.isArray(res.tabs)) {
        lines.push('\n当前标签页列表:')
        lines.push(formatTabsList(res.tabs, res.activeTab?.id || res.activeTabId || ''))
      }
      return lines.join('\n')
    },
  })

  // 2. xiahua_browser_snapshot
  ctx.tools.register({
    name: 'xiahua_browser_snapshot',
    description:
      `读取独立浏览器工作台当前页面的语义快照：返回标题、URL、滚动进度、核心正文摘要、所有可见可交互元素的短编号列表 [e1..eN]（供 xiahua_browser_act 精准操作），以及控制台/网络报错和登录/人机验证提示。${SAFETY_REMINDER}`,
    parameters: {
      type: 'object',
      properties: {
        tabId: {
          type: 'string',
          description: '可选，指定要读取的标签页 ID，默认读取当前活动标签页。',
        },
        maxTextChars: {
          type: 'number',
          description: '正文摘要最大字符数（默认 3200，范围 400~12000）。',
        },
        maxElements: {
          type: 'number',
          description: '返回可交互元素最大数量（默认 90，范围 20~180）。',
        },
        includeOffscreen: {
          type: 'boolean',
          description: '是否包含当前视口外但靠近视口的可交互元素（默认 true）。',
        },
      },
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args: unknown, value: unknown) => [
        { type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) },
      ],
    },
    async execute(args: { tabId?: string; maxTextChars?: number; maxElements?: number; includeOffscreen?: boolean }) {
      const res = await callBrowserCtl('/snapshot', {
        tabId: args?.tabId || '',
        maxTextChars: args?.maxTextChars,
        maxElements: args?.maxElements,
        includeOffscreen: args?.includeOffscreen,
      })
      return formatSnapshotText(res, '页面语义快照')
    },
  })

  // 3. xiahua_browser_act
  ctx.tools.register({
    name: 'xiahua_browser_act',
    description:
      `对独立浏览器工作台执行 CDP 硬件级可信交互操作（click / type / press_key / select / hover / scroll / wait），自动将目标滚入视口、播放虚拟光标与高亮点击反馈、等待页面稳定并返回最新 URL、标题与增量快照。优先使用 xiahua_browser_snapshot 返回的 ref（如 "e5"）定位元素。${SAFETY_REMINDER}`,
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['click', 'type', 'press_key', 'select', 'hover', 'scroll', 'wait'],
          description: '要执行的交互动作类型。',
        },
        ref: {
          type: 'string',
          description: '目标元素短编号（来自 snapshot，如 "e3"）。',
        },
        x: {
          type: 'number',
          description: '可选：无 ref 时直接按视口 X 坐标（CSS 像素）点击/悬停。',
        },
        y: {
          type: 'number',
          description: '可选：无 ref 时直接按视口 Y 坐标（CSS 像素）点击/悬停。',
        },
        text: {
          type: 'string',
          description: 'action="type" 时要输入的文本（原生支持中文与 Unicode）。',
        },
        clearFirst: {
          type: 'boolean',
          description: 'action="type" 时输入前是否先全选清空原内容（默认 true）。',
        },
        submit: {
          type: 'boolean',
          description: 'action="type" 时输入完毕后是否自动按 Enter 提交（默认 false）。',
        },
        key: {
          type: 'string',
          description: 'action="press_key" 时的按键名（如 "Enter"、"Escape"、"Tab"、"Control+a"、"PageDown"）。',
        },
        value: {
          type: 'string',
          description: 'action="select" 时原生 <select> 的目标 option value。',
        },
        label: {
          type: 'string',
          description: 'action="select" 时原生 <select> 的目标选项文本。',
        },
        doubleClick: {
          type: 'boolean',
          description: 'action="click" 时是否双击（默认 false）。',
        },
        button: {
          type: 'string',
          enum: ['left', 'right'],
          description: 'action="click" 时的鼠标按键（默认 left）。',
        },
        direction: {
          type: 'string',
          enum: ['down', 'up', 'left', 'right', 'top', 'bottom'],
          description: 'action="scroll" 时的滚动方向（默认 down）。',
        },
        amount: {
          type: 'number',
          description: 'action="scroll" 时的滚动像素距离（默认 560）。',
        },
        ms: {
          type: 'number',
          description: 'action="wait" 时的等待毫秒数（100~10000，默认 1000）。',
        },
        waitForText: {
          type: 'string',
          description: 'action="wait" 时等待页面出现指定文字。',
        },
        waitForSelector: {
          type: 'string',
          description: 'action="wait" 时等待页面出现指定 CSS 选择器。',
        },
        tabId: {
          type: 'string',
          description: '可选，指定目标标签页 ID。',
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args: unknown, value: unknown) => [
        { type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) },
      ],
    },
    async execute(args: Record<string, unknown>) {
      const res = await callBrowserCtl('/act', args, { timeoutMs: 30000 })
      if (res?.blocked === 'CAPTCHA_GUARD') {
        return `⚠️ [安全拦截] ${res.message}`
      }
      return formatSnapshotText(res, `操作完成 (${String(args.action || '')})`)
    },
  })

  // 4. xiahua_browser_screenshot（经由 createMcpToolDefinition 规范投影为多模态图片块）
  const screenshotInputSchema: Record<string, unknown> = {
    type: 'object',
    properties: {
      annotate: {
        type: 'boolean',
        description: '是否在截图上叠加 Set-of-Marks [e1..eN] 彩色元素编号角标（默认 false；需要结合画面精确定位按钮/图表时设为 true）。',
      },
      format: {
        type: 'string',
        enum: ['jpeg', 'png'],
        description: '截图格式，默认 jpeg（体积更小传输更快）；需要无损细节时选 png。',
      },
      maxWidth: {
        type: 'number',
        description: '截图最大宽度像素（默认 1280，范围 480~1920）。',
      },
      tabId: {
        type: 'string',
        description: '可选，指定要截图的标签页 ID。',
      },
    },
    additionalProperties: false,
  }

  const screenshotDescription =
    '截取独立浏览器工作台当前网页画面并作为多模态图片直接返回给模型进行视觉分析（截图时自动隐藏操作光标避免污染画面；支持 annotate=true 绘制 [e1..eN] 元素编号角标）。适合查看页面视觉布局、游戏数值图表、UI 截图与弹窗状态。'

  if (createMcpToolDefinition) {
    const screenshotDef = createMcpToolDefinition(ctx, {
      name: 'xiahua_browser_screenshot',
      rawName: 'xiahua_browser_screenshot',
      description: screenshotDescription,
      inputSchema: screenshotInputSchema,
      async call(args: Record<string, unknown>) {
        const res = await callBrowserCtl('/screenshot', {
          annotate: Boolean(args?.annotate),
          format: args?.format || 'jpeg',
          maxWidth: args?.maxWidth,
          tabId: args?.tabId || '',
        }, { timeoutMs: 25000 })

        const summaryLines: string[] = [
          `已截取网页画面：${res.title || '无标题'}`,
          `URL: ${res.url || ''}`,
          `尺寸: ${res.width}x${res.height} (${res.mimeType}, ${(Number(res.byteLength || 0) / 1024).toFixed(1)} KB)`,
        ]
        if (res.annotated && Array.isArray(res.annotatedLegend) && res.annotatedLegend.length > 0) {
          summaryLines.push(`已标注可见元素角标（${res.annotatedLegend.length} 项）：`)
          for (const item of res.annotatedLegend.slice(0, 40)) {
            summaryLines.push(`- [${item.ref}] ${item.role}${item.name ? ` "${item.name}"` : ''}`)
          }
        }
        return {
          content: [
            { type: 'text', text: summaryLines.join('\n') },
            { type: 'image', data: String(res.base64 || ''), mimeType: String(res.mimeType || 'image/jpeg') },
          ],
          isError: false,
        }
      },
    })
    ctx.tools.register(screenshotDef)
  } else {
    // 兜底降级（理论上不会触发，仅防特殊精简运行环境缺少 mcp-client）
    ctx.tools.register({
      name: 'xiahua_browser_screenshot',
      description: screenshotDescription,
      parameters: screenshotInputSchema,
      output: {
        schema: { type: 'string' },
        render: (_args: unknown, value: unknown) => [
          { type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) },
        ],
      },
      async execute(args: Record<string, unknown>) {
        const res = await callBrowserCtl('/screenshot', {
          annotate: Boolean(args?.annotate),
          format: args?.format || 'jpeg',
          maxWidth: args?.maxWidth,
          tabId: args?.tabId || '',
        })
        return `已截图 ${res.title} (${res.width}x${res.height}, ${res.mimeType})，但当前运行环境未加载 dsh-mcp-client 多模态图片投影模块。`
      },
    })
  }

  // 5. xiahua_browser_extract
  ctx.tools.register({
    name: 'xiahua_browser_extract',
    description:
      '将独立浏览器工作台当前长网页正文或网页内 `<table>` 数据表一键提纯为干净 Markdown 与结构化 JSON，方便策划从 Wiki、竞品资料库、社区攻略或飞书文档中快速提取数值表格与长文。',
    parameters: {
      type: 'object',
      properties: {
        mode: {
          type: 'string',
          enum: ['auto', 'article', 'tables'],
          description: '提取模式：auto（Markdown 正文 + 前 4 张结构化表）、article（仅干净 Markdown 正文）、tables（仅提取所有可见 HTML 表格的 JSON 与 Markdown）。默认 auto。',
        },
        selector: {
          type: 'string',
          description: '可选：限定提取范围的 CSS 选择器（如 "#mw-content-text" 或 "article"）。',
        },
        maxChars: {
          type: 'number',
          description: '正文 Markdown 最大字符数（默认 14000，范围 1000~40000）。',
        },
        tabId: {
          type: 'string',
          description: '可选，指定目标标签页 ID。',
        },
      },
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args: unknown, value: unknown) => [
        { type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) },
      ],
    },
    async execute(args: { mode?: string; selector?: string; maxChars?: number; tabId?: string }) {
      const res = await callBrowserCtl('/extract', {
        mode: args?.mode || 'auto',
        selector: args?.selector || '',
        maxChars: args?.maxChars,
        tabId: args?.tabId || '',
      })

      if (res.mode === 'tables') {
        const tables = Array.isArray(res.tables) ? res.tables : []
        const lines: string[] = [
          `# 网页表格提取结果`,
          `标题: ${res.title || ''}`,
          `URL: ${res.url || ''}`,
          `检测到可见表格: ${res.tableCount || tables.length} 张`,
        ]
        if (tables.length === 0) {
          lines.push('\n（当前页面或指定选择器下未检测到可见 HTML <table>）')
        } else {
          for (const t of tables) {
            lines.push(`\n## 表格 #${t.index}${t.caption ? ` · ${t.caption}` : ''}（${t.rowCount} 行）`)
            lines.push(t.markdown)
            lines.push('\nJSON 预览:')
            lines.push('```json')
            lines.push(JSON.stringify(t.rows.slice(0, 30), null, 2))
            lines.push('```')
          }
        }
        return lines.join('\n')
      }

      const lines: string[] = [
        `# 网页正文提取`,
        `标题: ${res.title || ''}`,
        `URL: ${res.url || ''}`,
        `正文长度: ${res.totalLength || 0} 字符${res.truncated ? '（已截断）' : ''} | 包含表格: ${res.tableCount || 0} 张`,
        '',
        String(res.markdown || ''),
      ]
      return lines.join('\n')
    },
  })
}
