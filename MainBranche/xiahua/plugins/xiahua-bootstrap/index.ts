/**
 * XiaHua V2 — M0 最小验证插件（xiahua-bootstrap）
 *
 * 目的：
 * 1. 验证外部独立目录下的插件可通过 cordis.patch.yml 干净挂载进 deepseek-harness
 * 2. 保持 dsh 原始对话循环与系统提示词纯净，只提供一个最小只读自检工具 `xiahua_status`
 */

export const name = 'xiahua-bootstrap'
export const inject = ['tools']

export function apply(ctx: any) {
  console.log('[XiaHua V2] xiahua-bootstrap plugin loaded (M0)')

  ctx.tools.register({
    name: 'xiahua_status',
    description: '返回虾滑 V2（基于 DeepSeek Harness）的当前迁移里程碑与插件挂载状态，用于 M0 链路验证。',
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
        product: 'XiaHuaForGameDesigner V2',
        milestone: 'M0 - Minimal DeepSeek Harness Bootstrap',
        baseRuntime: 'deepseek-harness (Cordis)',
        pluginMounted: 'xiahua-bootstrap',
        timestamp: new Date().toISOString(),
      })
    },
  })
}
