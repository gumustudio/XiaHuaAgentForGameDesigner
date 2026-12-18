/**
 * 虾滑 V2 通用流程图 AI 工具（挂载于 preset-xiahua-designer 预设作用域内）。
 *
 * 注册 `xiahua_flowchart` 工具（支持 list / read / save）：
 * - AI 只需提供语义化 nodes 与 edges；未提供坐标或 autoLayout !== false 时自动用 dagre 计算无重叠坐标；
 * - 保存至当前项目工作区 `flowcharts/<name>.flow.json`，并实时通知外层「独立流程图工作台」页面热刷新渲染与点亮顶栏小绿点提醒。
 */
import { existsSync, mkdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { resolveXiaHuaPaths } from '../../scripts/xiahua-paths.ts'

export const name = 'xiahua-flowchart-tool'
export const inject = ['tools', 'workingDirectory']

function isValidDir(p: unknown): p is string {
  if (typeof p !== 'string' || !p.trim()) return false
  try {
    return existsSync(p) && statSync(p).isDirectory()
  } catch {
    return false
  }
}

function isInternalRuntimeCwd(cwd: string): boolean {
  const norm = resolve(cwd).replace(/\\/g, '/').toLowerCase()
  return norm.endsWith('/deepseek-harness') || norm.endsWith('/dsh-runtime') || norm.includes('/deepseek-harness/')
}

async function resolveEffectiveFlowWorkspace(ctx: any, exec: any): Promise<string> {
  // 优先检查当前活跃的游戏项目分支目录（确保与外层独立流程图工作台 100% 指向同一目录）
  let profileDir = ''
  try {
    const settingsSvc = typeof ctx.get === 'function' ? ctx.get('xiahuaSettings') : ctx.xiahuaSettings
    const profile = typeof settingsSvc?.getActiveProfile === 'function' ? settingsSvc.getActiveProfile() : null
    if (isValidDir(profile?.projectFolder)) {
      profileDir = resolve(profile.projectFolder)
    } else if (isValidDir(profile?.excelFolder)) {
      profileDir = resolve(profile.excelFolder)
    }
  } catch {
    // ignore
  }

  let sessionCwd = ''
  try {
    sessionCwd = exec?.agent ? await ctx.workingDirectory.ensure(exec.agent, exec.signal) : ''
  } catch {
    sessionCwd = ''
  }

  if (sessionCwd && isValidDir(sessionCwd) && !isInternalRuntimeCwd(sessionCwd)) {
    return resolve(sessionCwd)
  }
  if (profileDir) {
    return profileDir
  }
  const fallback = join(resolveXiaHuaPaths().dataDir, 'workspace')
  mkdirSync(fallback, { recursive: true })
  return fallback
}

export function apply(ctx: any): void {
  ctx.tools.register({
    name: 'xiahua_flowchart',
    description:
      '管理与生成通用游戏策划流程图 / 状态机（.flow.json，存储于当前项目工作区 flowcharts/ 目录），支持 list / read / save。' +
      '执行 save 时只需传入语义化的 nodes（type 可选 terminal 开始/结束、action 行为/动作、state 状态/阶段、condition 条件分支、group 分组/注释）与 edges，' +
      '未传坐标或 autoLayout 为 true 时自动用 dagre 排版，并实时同步到虾滑外层「独立流程图工作台」（顶栏第 3 个流程图按钮，后台修改时会自动刷新画布并点亮小绿点提醒策划查看）。',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['list', 'read', 'save'],
          description: '操作类型：list 列出工作区 flowcharts/ 下的流程图；read 读取指定流程图；save 新建或更新流程图并自动排版。',
        },
        name: {
          type: 'string',
          description: '流程图文件名（read / save 必填，如 "boss-three-phase" 或 "boss-three-phase.flow.json"）。',
        },
        title: {
          type: 'string',
          description: '流程图标题（save 可选，默认与 name 一致）。',
        },
        direction: {
          type: 'string',
          enum: ['TB', 'LR'],
          description: '自动排版方向：TB 自上而下（默认），LR 从左到右。',
        },
        autoLayout: {
          type: 'boolean',
          description: '是否使用 dagre 自动计算无重叠节点坐标（save 默认为 true）。',
        },
        nodes: {
          type: 'array',
          description: '流程图节点数组（save 必填）。',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string', description: '节点唯一 ID（如 start, p1, check_hp）。' },
              type: {
                type: 'string',
                enum: ['terminal', 'action', 'state', 'condition', 'group'],
                description: '节点类型：terminal(开始/结束)、action(行为/动作)、state(状态/阶段)、condition(条件分支)、group(分组/注释)。',
              },
              label: { type: 'string', description: '节点主标题（简短清晰）。' },
              description: { type: 'string', description: '可选的节点说明、触发条件或数值规则。' },
              position: {
                type: 'object',
                properties: {
                  x: { type: 'number' },
                  y: { type: 'number' },
                },
              },
            },
            required: ['id', 'label'],
          },
        },
        edges: {
          type: 'array',
          description: '节点连线数组（save 可选）。',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              source: { type: 'string', description: '起始节点 ID' },
              target: { type: 'string', description: '目标节点 ID' },
              label: { type: 'string', description: '连线条件/转换说明（如 "HP <= 70%"）' },
            },
            required: ['source', 'target'],
          },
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
    async execute(args: any, exec: any) {
      const svc = typeof ctx.get === 'function' ? ctx.get('xiahuaFlowchart') : ctx.xiahuaFlowchart
      if (!svc) {
        return JSON.stringify({ ok: false, error: 'xiahuaFlowchart 宿主服务未挂载' })
      }
      const cwd = await resolveEffectiveFlowWorkspace(ctx, exec)
      const action = String(args?.action || '').trim()

      if (action === 'list') {
        const res = svc.list(cwd)
        return JSON.stringify({ ok: true, cwd, dir: res.dir, count: res.files.length, files: res.files })
      }

      if (action === 'read') {
        if (!args?.name) return JSON.stringify({ ok: false, error: 'read 操作必须提供 name 参数' })
        const res = svc.read(cwd, args.name)
        return JSON.stringify({ ok: true, cwd, file: res.file, filePath: res.filePath, doc: res.doc })
      }

      if (action === 'save') {
        if (!args?.name) return JSON.stringify({ ok: false, error: 'save 操作必须提供 name 参数' })
        if (!Array.isArray(args?.nodes) || args.nodes.length === 0) {
          return JSON.stringify({ ok: false, error: 'save 操作必须提供至少一个节点（nodes）' })
        }
        const autoLayout = args.autoLayout !== false
        const res = svc.save(
          cwd,
          args.name,
          {
            title: args.title || args.name,
            direction: args.direction || 'TB',
            nodes: args.nodes,
            edges: Array.isArray(args.edges) ? args.edges : [],
          },
          { autoLayout, source: 'ai', openInSidebar: false },
        )
        return JSON.stringify({
          ok: true,
          cwd,
          file: res.file,
          filePath: res.filePath,
          title: res.doc.title,
          direction: res.doc.direction,
          nodeCount: res.doc.nodes.length,
          edgeCount: res.doc.edges.length,
          autoLayoutApplied: autoLayout,
          message: `已保存流程图至 ${res.filePath}，独立「流程图」页面已实时同步刷新（顶栏流程图图标已点亮绿点提醒，可提示策划点击顶栏流程图按钮查看）。`,
        })
      }

      return JSON.stringify({ ok: false, error: `不支持的操作：${action}` })
    },
  })
}
