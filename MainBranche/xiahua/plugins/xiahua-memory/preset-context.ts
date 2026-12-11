/**
 * 虾滑 V2 原生长期记忆与 AutoDream 预设挂载层（挂载于 `preset-xiahua-designer` 作用域内）。
 *
 * 职责：
 * 1. 通过 `ctx.systemPrompt.context()` 将 `$DSH_HOME/xiahua-memory/MEMORY.md` 核心索引动态注入「虾滑策划模式」上下文（硬上限 ≤ 150 行 / 4KB）；
 * 2. 注册 3 个轻量原生记忆工具：
 *    - `xiahua_memory_read`  ：读取 MEMORY.md 或各分类记忆文件（project/lessons/preferences/recent/archive）与状态概览；
 *    - `xiahua_memory_write` ：写入/追加/更新记忆文件（强制校验 MEMORY.md ≤ 150 行 & ≤ 4KB，archive.md 只归档不硬删）；
 *    - `xiahua_dream_collect`：宿主侧增量会话摘要采集与游标推进工具（供 AutoDream 每日整理调用）。
 */
export const name = 'xiahua-memory-preset'
export const inject = ['systemPrompt', 'tools']

function getMemoryService(ctx: any) {
  return typeof ctx.get === 'function' ? ctx.get('xiahuaMemory') : ctx.xiahuaMemory
}

export function apply(ctx: any): void {
  // 1. 动态将 MEMORY.md 精简索引注入「虾滑策划模式」系统上下文
  ctx.systemPrompt.context({
    name: 'xiahua:memory-index',
    // 紧跟 xiahua:project-context(105)，位于 SANDBOX_POLICY(110) 之前
    order: 108,
    interpolate: false,
    required: false,
    text: () => {
      const svc = getMemoryService(ctx)
      if (!svc || typeof svc.getPromptIndex !== 'function') return ''
      try {
        return svc.getPromptIndex()
      } catch {
        return ''
      }
    },
  })

  // 2. 注册 xiahua_memory_read 工具
  ctx.tools.register({
    name: 'xiahua_memory_read',
    description:
      '读取虾滑原生长期记忆文件（存储于用户数据目录 <XIAHUA_DATA_DIR>/memory/）。支持读取 MEMORY.md（核心索引）、project.md（项目配表规范与术语）、'
      + 'lessons.md（踩坑教训）、preferences.md（策划偏好）、recent.md（近期推进）、archive.md（冷归档），或传 file="all" 查看所有文件元数据与 AutoDream 游标状态。',
    parameters: {
      type: 'object',
      properties: {
        file: {
          type: 'string',
          enum: [
            'all',
            'MEMORY.md',
            'project.md',
            'lessons.md',
            'preferences.md',
            'recent.md',
            'archive.md',
          ],
          description: '要读取的目标文件；传 "all" 返回所有记忆文件的行数、字节数与 dream-state.json 概览（默认 "all"）。',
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
      const svc = getMemoryService(ctx)
      if (!svc) {
        return JSON.stringify({ ok: false, error: 'xiahuaMemory 宿主服务未挂载' })
      }
      const target = typeof args?.file === 'string' && args.file.trim() ? args.file.trim() : 'all'
      try {
        if (target === 'all') {
          return JSON.stringify({ ok: true, ...svc.listFiles() }, null, 2)
        }
        const record = svc.readFile(target)
        return JSON.stringify({ ok: true, ...record }, null, 2)
      } catch (err: any) {
        return JSON.stringify({ ok: false, error: err?.message || String(err) })
      }
    },
  })

  // 3. 注册 xiahua_memory_write 工具
  ctx.tools.register({
    name: 'xiahua_memory_write',
    description:
      '写入或更新虾滑原生长期记忆 Markdown 文件（存储于用户数据目录 <XIAHUA_DATA_DIR>/memory/）。'
      + '策划主动叮嘱“记住 XXX”、纠正错误、或 AutoDream 整理时调用。'
      + '注意：MEMORY.md 硬上限为 ≤ 150 行且 ≤ 4KB；lessons.md 条目必须写清“错误做法 -> 下次遇到怎么做”；archive.md 只允许 append 冷归档，禁止硬删旧记录。',
    parameters: {
      type: 'object',
      properties: {
        file: {
          type: 'string',
          enum: [
            'MEMORY.md',
            'project.md',
            'lessons.md',
            'preferences.md',
            'recent.md',
            'archive.md',
          ],
          description: '目标记忆文件名。',
        },
        mode: {
          type: 'string',
          enum: ['append', 'replace'],
          description: '写入模式：append 追加条目（适合日常新增与 archive.md 归档）；replace 整体覆写（适合去重合并、纠偏覆盖旧条目与重建 MEMORY.md）。',
        },
        content: {
          type: 'string',
          description: '要写入的 Markdown 文本内容。',
        },
      },
      required: ['file', 'content'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args: unknown, value: unknown) => [
        { type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) },
      ],
    },
    async execute(args: any) {
      const svc = getMemoryService(ctx)
      if (!svc) {
        return JSON.stringify({ ok: false, error: 'xiahuaMemory 宿主服务未挂载' })
      }
      try {
        const result = svc.writeFile(args?.file, args?.content, args?.mode)
        return JSON.stringify(result, null, 2)
      } catch (err: any) {
        return JSON.stringify({ ok: false, error: err?.message || String(err) })
      }
    },
  })

  // 4. 注册 xiahua_dream_collect 工具（AutoDream 宿主侧增量会话采集 + 游标推进）
  ctx.tools.register({
    name: 'xiahua_dream_collect',
    description:
      '虾滑 AutoDream 宿主侧增量会话采集与游标推进工具。'
      + 'action="collect" 时读取自 dream-state.json 中 lastDreamAt 以来新增或更新的有效工作会话摘要（自动排除做梦任务自身、子代理、空会话与纯寒暄/短问候）；'
      + 'action="commit" 时在整理完成后推进 lastDreamAt 游标并记录本次整理摘要。',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['collect', 'commit'],
          description: '操作类型：collect 采集增量工作对话摘要（默认）；commit 在整理完成后推进 lastDreamAt 游标。',
        },
        maxSessions: {
          type: 'number',
          description: '仅 collect 生效：单次最多采集的有效会话条数（默认 12，上限 25）。',
        },
        until: {
          type: 'string',
          description: '仅 commit 生效：推进到的 ISO 时间游标，请直接传入 collect 返回的 collectedUntil。',
        },
        summary: {
          type: 'string',
          description: '仅 commit 生效：本次做梦整理的简短中文摘要（如新增/修正/归档条数）。',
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
    async execute(args: any, exec: any) {
      const svc = getMemoryService(ctx)
      if (!svc) {
        return JSON.stringify({ ok: false, error: 'xiahuaMemory 宿主服务未挂载' })
      }
      const action = String(args?.action || 'collect').trim().toLowerCase()
      try {
        if (action === 'commit') {
          const res = svc.commitDreamCursor(args?.until, args?.summary)
          return JSON.stringify(res, null, 2)
        }
        const currentSessionId = typeof exec?.agent?.session?.id === 'string'
          ? exec.agent.session.id
          : undefined
        const digest = await svc.collectDreamDigests({
          maxSessions: args?.maxSessions,
          currentSessionId,
        })
        return JSON.stringify({ ok: true, ...digest }, null, 2)
      } catch (err: any) {
        return JSON.stringify({ ok: false, error: err?.message || String(err) })
      }
    },
  })
}
