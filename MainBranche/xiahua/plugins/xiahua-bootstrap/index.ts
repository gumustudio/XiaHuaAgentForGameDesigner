/**
 * XiaHua — 运行时健康自检插件（xiahua-bootstrap）
 *
 * 提供轻量只读自检工具 `xiahua_status`，用于确认虾滑核心运行时与插件挂载状态。
 */

export const name = 'xiahua-bootstrap'
export const inject = ['tools']

export function apply(ctx: any) {
  console.log('[XiaHua] xiahua-bootstrap plugin loaded')

  ctx.tools.register({
    name: 'xiahua_status',
    description: '返回虾滑（基于 DeepSeek Harness）的当前版本与插件挂载状态，用于运行时健康自检。',
    parameters: {
      type: 'object',
      properties: {},
      required: [],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args: unknown, value: unknown) => [
        { type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) },
      ],
    },
    async execute() {
      return JSON.stringify({
        product: 'XiaHuaAgentForGameDesigner',
        version: '1.0.1',
        baseRuntime: 'deepseek-harness (Cordis)',
        pluginMounted: 'xiahua-bootstrap',
        timestamp: new Date().toISOString(),
      })
    },
  })
}
