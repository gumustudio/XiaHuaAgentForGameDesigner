/**
 * 虾滑 AI 浏览器能力插件（挂载于 preset-xiahua-designer 预设作用域内）。
 *
 * 1. 自动探测本机 Chrome / Edge 可执行文件路径，动态加载 DSH 已构建的
 *    `@deepseek-ai/dsh-browser-use` 与 `@deepseek-ai/dsh-experimental-browser-use-playwright-mcp`
 *    （mode: 'launch', headless: true），无需下载 Playwright Chromium；
 *    兼容源码工作区与打包后 `dsh-runtime` 两种布局，缺失 Chromium 或包时自动安全降级跳过，绝不阻塞普通会话创建；
 * 2. 注册轻量联动工具 `xiahua_open_browser`，让 AI 可直接把指定网页弹到右侧内置浏览器给策划查看。
 */
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { detectChromiumExecutable, validateHttpUrl } from './index.ts'

const __dirname = dirname(fileURLToPath(import.meta.url))
const DEV_DSH_DIR = resolve(__dirname, '..', '..', '..', 'deepseek-harness')

async function loadOptionalDshModule(candidates: string[]): Promise<any | null> {
  for (const candidate of candidates) {
    if (!candidate || !existsSync(candidate)) continue
    try {
      return await import(pathToFileURL(candidate).href)
    } catch (err) {
      console.warn(`[XiaHua Browser] 加载模块失败 (${candidate}):`, err instanceof Error ? err.message : String(err))
    }
  }
  return null
}

const dshRoot = (process.env.XIAHUA_DSH_DIR || '').trim()
const browserUseMod = await loadOptionalDshModule([
  dshRoot ? join(dshRoot, 'node_modules', '@deepseek-ai', 'dsh-browser-use', 'lib', 'index.js') : '',
  dshRoot ? join(dshRoot, 'packages', 'browser-use', 'browser-use', 'lib', 'index.js') : '',
  join(DEV_DSH_DIR, 'packages', 'browser-use', 'browser-use', 'lib', 'index.js'),
])
const playwrightMcpMod = await loadOptionalDshModule([
  dshRoot ? join(dshRoot, 'node_modules', '@deepseek-ai', 'dsh-experimental-browser-use-playwright-mcp', 'lib', 'index.js') : '',
  dshRoot ? join(dshRoot, 'packages', 'experimental', 'browser-use-playwright-mcp', 'lib', 'index.js') : '',
  join(DEV_DSH_DIR, 'packages', 'experimental', 'browser-use-playwright-mcp', 'lib', 'index.js'),
])

const BrowserUseRegistry = browserUseMod?.default ?? browserUseMod
const PlaywrightMcpProvider = playwrightMcpMod

export const name = 'xiahua-browser-ai'
export const inject = ['tools']

export function apply(ctx: any): void {
  // 1. 挂载 AI 后台浏览器工具（Playwright MCP），缺失 Chromium 或依赖包时优雅降级跳过
  const bridge = typeof ctx.get === 'function' ? ctx.get('xiahuaBrowserBridge') : ctx.xiahuaBrowserBridge
  const executablePath = bridge?.executablePath || detectChromiumExecutable()

  if (executablePath && BrowserUseRegistry && PlaywrightMcpProvider) {
    const isolated = typeof ctx.isolate === 'function' ? ctx.isolate('browserUse') : ctx
    isolated.plugin(BrowserUseRegistry)
    isolated.plugin(PlaywrightMcpProvider, {
      mode: 'launch',
      headless: true,
      executablePath,
      toolCallTimeoutMs: 60000,
    })
  } else if (!executablePath) {
    console.warn('[XiaHua Browser] 未检测到本机 Chrome/Edge 可执行文件，已自动降级禁用 AI Playwright 浏览器工具（不影响普通对话）。')
  } else {
    console.warn('[XiaHua Browser] 未找到内置 Playwright MCP 模块，已自动降级跳过（不影响普通对话与右侧内置浏览器）。')
  }

  // 2. 注册面向界面右侧浏览器的轻量联动工具
  ctx.tools.register({
    name: 'xiahua_open_browser',
    description: '在虾滑右侧「内置浏览器」标签页中直接为策划打开指定 HTTP(S) 网页（适用于向用户展示预览页、文档或参考页面；如需后台自动抓取/点击/截图动态网页请使用 mcp__playwright-mcp__* 工具）。',
    parameters: {
      type: 'object',
      properties: {
        url: {
          type: 'string',
          description: '要打开的 HTTP 或 HTTPS 网页地址（例如 https://example.com 或 http://127.0.0.1:8080）。',
        },
      },
      required: ['url'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args: unknown, value: unknown) => [
        { type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) },
      ],
    },
    async execute(args: { url?: string }) {
      const normalized = validateHttpUrl(args?.url)
      const svc = typeof ctx.get === 'function' ? ctx.get('xiahuaBrowserBridge') : ctx.xiahuaBrowserBridge
      if (!svc || typeof svc.openUrlInSidebar !== 'function') {
        return JSON.stringify({ ok: false, url: normalized, message: '当前环境未挂载右侧浏览器桥接服务' })
      }
      const res = svc.openUrlInSidebar(normalized)
      return JSON.stringify({
        ok: true,
        url: res.url,
        deliveredClients: res.deliveredClients,
        message: res.deliveredClients > 0
          ? `已在右侧内置浏览器打开：${res.url}`
          : `已发送打开指令（${res.url}），待前端界面连接后生效`,
      })
    },
  })
}
