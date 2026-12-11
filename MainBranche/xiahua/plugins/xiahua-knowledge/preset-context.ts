/**
 * 虾滑 V2 知识库三级渐进式披露（Progressive Disclosure）预设挂载层（挂载于 `preset-xiahua-designer`）。
 *
 * 三级披露架构：
 * - 第 0 层（常驻总入口）：通过 `ctx.systemPrompt.context()` 仅注入 `INDEX.md` + 未覆盖已启用顶层目录清单
 *   （硬预算 ≤ 120 行且 ≤ 3.5KB UTF-8，绝不注入任何分支文档正文）；
 * - 第 1 层（目录树与大纲骨架）：`xiahua_kb_tree` + `xiahua_kb_outline`（极低 Token 查看长文档 H1~H4 骨架）；
 * - 第 2 层（精准下钻与标题分块检索）：`xiahua_kb_read`（按章节/行号读取并解析文内相对链接）+ `xiahua_kb_search`（兜底毫秒检索）。
 */
export const name = 'xiahua-knowledge-preset'
export const inject = ['systemPrompt', 'tools']

function getKnowledgeService(ctx: any) {
  return typeof ctx.get === 'function' ? ctx.get('xiahuaKnowledge') : ctx.xiahuaKnowledge
}

export function apply(ctx: any): void {
  // 第 0 层：仅注入总入口 INDEX.md + 未覆盖顶层目录极简清单（order: 109，紧跟 xiahua:memory-index(108)）
  ctx.systemPrompt.context({
    name: 'xiahua:knowledge-index',
    order: 109,
    interpolate: false,
    required: false,
    text: () => {
      const svc = getKnowledgeService(ctx)
      if (!svc || typeof svc.buildLayer0PromptContext !== 'function') return ''
      try {
        return svc.buildLayer0PromptContext()
      } catch {
        return ''
      }
    },
  })

  // 第 1 层工具①：xiahua_kb_tree
  ctx.tools.register({
    name: 'xiahua_kb_tree',
    description:
      '查看虾滑知识库当前已启用的完整文件夹树（含个人知识库 personal、当前分支项目挂载目录 project、内置预置库 builtin），'
      + '返回每篇分支文档的一句话摘要、字数、行数与顶层章节概览。当总入口 INDEX.md 未列出细分子目录时先调用本工具定位文档路径。',
    parameters: {
      type: 'object',
      properties: {
        scope: {
          type: 'string',
          enum: ['all', 'personal', 'project', 'builtin'],
          description: '限定查看的作用域，默认 "all"。',
        },
        folder: {
          type: 'string',
          description: '可选子目录前缀过滤，例如 "personal/战斗系统" 或 "builtin/02-通用游戏配表规范"。',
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
    async execute(args: any) {
      const svc = getKnowledgeService(ctx)
      if (!svc) return JSON.stringify({ ok: false, error: 'xiahuaKnowledge 宿主服务未挂载' })
      try {
        const tree = svc.getEnabledTree({ scope: args?.scope, folder: args?.folder })
        return JSON.stringify({ ok: true, ...tree }, null, 2)
      } catch (err: any) {
        return JSON.stringify({ ok: false, error: err?.message || String(err) })
      }
    },
  })

  // 第 1 层工具②：xiahua_kb_outline
  ctx.tools.register({
    name: 'xiahua_kb_outline',
    description:
      '查看指定知识库分支文档的 Markdown H1~H4 章节大纲（包含每个章节的标题、行号范围、字数以及文内相对路径链接），'
      + '用极少 Token 看清长文档骨架后再决定用 xiahua_kb_read 读取哪一节。',
    parameters: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: '分支文档的虚拟路径（例如 "personal/战斗/伤害公式.md" 或 "builtin/02-通用游戏配表规范/数值公式与验表清单.md"）。',
        },
      },
      required: ['path'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args: unknown, value: unknown) => [
        { type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) },
      ],
    },
    async execute(args: any) {
      const svc = getKnowledgeService(ctx)
      if (!svc) return JSON.stringify({ ok: false, error: 'xiahuaKnowledge 宿主服务未挂载' })
      try {
        const outline = svc.getDocumentOutline(String(args?.path || ''))
        return JSON.stringify({ ok: true, ...outline }, null, 2)
      } catch (err: any) {
        return JSON.stringify({ ok: false, error: err?.message || String(err) })
      }
    },
  })

  // 第 2 层工具①：xiahua_kb_read
  ctx.tools.register({
    name: 'xiahua_kb_read',
    description:
      '精准读取知识库分支文档内容。强烈建议先通过总入口或 xiahua_kb_outline 确定章节标题后传入 `heading` 仅读取目标章节，'
      + '也可传入 `startLine` / `endLine` 或省略以读取全文。返回结果同时解析文内相对路径 Markdown 链接（linkedDocs），便于继续追踪关联分支文档。',
    parameters: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: '目标文档虚拟路径（例如 "personal/战斗/伤害公式.md" 或 "builtin/02-通用游戏配表规范/数值公式与验表清单.md"）。',
        },
        heading: {
          type: 'string',
          description: '可选：要精准读取的章节标题（支持精确或模糊匹配 H1~H4 标题），返回该章节及其子章节内容。',
        },
        startLine: {
          type: 'number',
          description: '可选：起始行号（1-based，未传 heading 时生效）。',
        },
        endLine: {
          type: 'number',
          description: '可选：结束行号（1-based，未传 heading 时生效）。',
        },
        maxChars: {
          type: 'number',
          description: '可选：单次最大返回字符数（默认 12000，上限 40000）。',
        },
      },
      required: ['path'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args: unknown, value: unknown) => [
        { type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) },
      ],
    },
    async execute(args: any) {
      const svc = getKnowledgeService(ctx)
      if (!svc) return JSON.stringify({ ok: false, error: 'xiahuaKnowledge 宿主服务未挂载' })
      try {
        const doc = svc.readDocument(String(args?.path || ''), {
          heading: args?.heading,
          startLine: args?.startLine,
          endLine: args?.endLine,
          maxChars: args?.maxChars,
        })
        return JSON.stringify({ ok: true, ...doc }, null, 2)
      } catch (err: any) {
        return JSON.stringify({ ok: false, error: err?.message || String(err) })
      }
    },
  })

  // 第 2 层工具②：xiahua_kb_search
  ctx.tools.register({
    name: 'xiahua_kb_search',
    description:
      '基于本地 Markdown 标题分块（保证代码块与表格完整不腰斩）+ 关键词覆盖率打分的毫秒级知识库检索工具。'
      + '当总入口 INDEX.md 未直接命中某个细节术语、数值公式或子模块规则时，用本工具快速定位相关分支文档与章节行号。',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: '检索关键词或短语（支持中英文混排，例如 "护甲减伤 有效生命" 或 "编辑器脏锁"）。',
        },
        scope: {
          type: 'string',
          enum: ['all', 'personal', 'project', 'builtin'],
          description: '可选作用域过滤，默认 "all"。',
        },
        limit: {
          type: 'number',
          description: '最多返回的命中分块数量（默认 8，上限 20）。',
        },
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
      const svc = getKnowledgeService(ctx)
      if (!svc) return JSON.stringify({ ok: false, error: 'xiahuaKnowledge 宿主服务未挂载' })
      try {
        const result = svc.searchDocuments(String(args?.query || ''), {
          scope: args?.scope,
          limit: args?.limit,
        })
        return JSON.stringify({ ok: true, ...result }, null, 2)
      } catch (err: any) {
        return JSON.stringify({ ok: false, error: err?.message || String(err) })
      }
    },
  })
}
