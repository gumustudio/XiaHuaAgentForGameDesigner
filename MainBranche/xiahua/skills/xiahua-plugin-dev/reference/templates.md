# 虾滑 V2 插件最小脚手架模板

> 开发新插件时直接参照以下最小模板，替换 `xiahua-demo` / `xiahuaDemo` 为你的插件名。

## 1. `package.json`（双端插件必填；纯后端单文件插件可省略）

```json
{
  "name": "xiahua-demo",
  "version": "0.1.0",
  "private": true,
  "description": "虾滑 V2 示例双端插件",
  "type": "module",
  "exports": {
    ".": "./index.ts",
    "./client": "./client.js"
  },
  "dsh": {
    "client": {
      "platform": "web",
      "inject": [
        "@deepseek-ai/dsh-client-ui-layout",
        "@deepseek-ai/dsh-client-ui-renderer"
      ]
    }
  }
}
```

## 2. `index.ts`（Node 24 宿主服务 + 受鉴权 HTTP 路由）

```ts
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

export const name = 'xiahua-demo'

function resolveDataPath(): string {
  const dshHome = (process.env.DSH_HOME || '').trim() || resolve(process.cwd(), '..', '.dsh-home')
  return join(dshHome, 'xiahua-demo.json')
}

function atomicWriteJson(filePath: string, data: unknown): void {
  mkdirSync(resolve(filePath, '..'), { recursive: true })
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`
  writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
  renameSync(tmp, filePath)
}

export function apply(ctx: any): void {
  const service = {
    getInfo() {
      const p = resolveDataPath()
      return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : { ready: true }
    },
    saveInfo(payload: Record<string, unknown>) {
      atomicWriteJson(resolveDataPath(), payload)
      return { ok: true }
    },
  }

  // 1. 暴露给预设内工具或其他插件
  ctx.provide('xiahuaDemo', service)

  // 2. 按需注册受鉴权 HTTP 路由（供 client.js 调用）
  ctx.inject(['webServer'], (webCtx: any) => {
    webCtx.effect(() => {
      return webCtx.webServer.register({
        kind: 'prefix',
        path: '/xiahua/demo',
        auth: 'required',
        handler: async (req: any, res: any) => {
          const url = new URL(req.url || '/', 'http://127.0.0.1')
          if (req.method === 'GET' && url.pathname === '/xiahua/demo/info') {
            const body = Buffer.from(JSON.stringify({ ok: true, data: service.getInfo() }), 'utf8')
            res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'content-length': String(body.length) })
            res.end(body)
            return
          }
          res.writeHead(404)
          res.end()
        },
      })
    }, 'xiahua-demo: http routes')
  })
}
```

## 3. `tools.ts`（挂载到 `preset-xiahua-designer` 内部）

```ts
export const name = 'xiahua-demo-tools'
export const inject = ['tools']

export function apply(ctx: any): void {
  ctx.tools.register({
    name: 'xiahua_demo_action',
    description: '简明描述工具用途、适用场景与返回结构。',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '查询关键词' },
      },
      required: ['query'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args: unknown, value: unknown) => [
        { type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) },
      ],
    },
    async execute(args: any) {
      const svc = typeof ctx.get === 'function' ? ctx.get('xiahuaDemo') : ctx.xiahuaDemo
      if (!svc) return JSON.stringify({ ok: false, error: 'xiahuaDemo 服务未挂载' })
      return JSON.stringify({ ok: true, query: String(args?.query || ''), info: svc.getInfo() })
    },
  })
}
```

## 4. `client.js`（DSH 原生客户端免编译模块）

```js
window.__ModuleLoader__.load({
  id: 'xiahua-demo',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    const React = require('react')
    const h = React.createElement
    const inject = ['slots']

    function DemoView() {
      return h('div', { className: 'xh-demo-box' }, '虾滑示例插件面板')
    }

    function apply(ctx) {
      // 示例：挂载插槽（请按需替换为 sidebar.panellist / tool.call.toolview 等实际插槽名）
      void DemoView
      void ctx
    }

    exports.inject = inject
    exports.apply = apply
    return module.exports
  },
  meta: () => ({
    stylesheets: {
      'xiahua-demo.css': {
        text: () => `
.xh-demo-box {
  padding: 12px 16px;
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  border: 0.5px solid var(--dsw-alias-border-l1);
}
`,
      },
    },
  }),
})
```

## 5. `MainBranche/xiahua/cordis.patch.yml` 挂载位置

```yaml
# 顶层 - insert: 下挂载宿主服务（含 ./client 自动加载）
- id: xiahua-demo
  name: 'D:/AIWork/XiaHuaForGameDesigner/MainBranche/xiahua/plugins/xiahua-demo/index.ts'

# preset-xiahua-designer -> config.plugins 下挂载 AI 工具（隔离到虾滑策划模式）
- id: xiahua-demo-tools
  name: 'D:/AIWork/XiaHuaForGameDesigner/MainBranche/xiahua/plugins/xiahua-demo/tools.ts'
```
