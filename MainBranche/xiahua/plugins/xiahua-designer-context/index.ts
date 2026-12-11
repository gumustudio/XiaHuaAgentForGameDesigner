/**
 * 虾滑 V2 策划上下文注入插件（预设作用域内挂载）。
 *
 * 职责：
 * 1. 通过 DeepSeek Harness 原生 `ctx.systemPrompt.context()` 注册运行时环境快照；
 * 2. 每次组装模型请求时实时读取 Host 层 `ctx.xiahuaSettings` 的当前活跃 Profile，
 *    将项目环境名、核心目录（表格/项目根）、使用者名称与表格偏好动态送入首轮及后续上下文；
 * 3. 在用户于「设置 -> 游戏项目 / 策划表格」切换环境或保存路径后，下一轮对话自动生效，无需重启；
 * 4. 不硬编码任何具体项目路径；若 `xiahua-settings` 未挂载则优雅降级不阻断启动（满足热插拔要求）。
 */

export const name = 'xiahua-designer-context'
export const inject = ['systemPrompt']

interface ActiveProfileLike {
  id?: string
  name?: string
  excelFolder?: string
  projectFolder?: string
  quickSearchWarmup?: {
    enabled?: boolean
    selectedFiles?: string[]
  }
  simpleMode?: {
    userName?: string
    ignoredSheetKeywords?: string[]
  }
}

function cleanText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function buildProjectContext(ctx: any): string {
  const settingsSvc = typeof ctx.get === 'function' ? ctx.get('xiahuaSettings') : ctx.xiahuaSettings
  if (!settingsSvc || typeof settingsSvc.getActiveProfile !== 'function') {
    return ''
  }

  let profile: ActiveProfileLike | null = null
  try {
    profile = settingsSvc.getActiveProfile()
  } catch {
    return ''
  }
  if (!profile) return ''

  const profileName = cleanText(profile.name) || '默认环境'
  const excelFolder = cleanText(profile.excelFolder)
  const projectFolder = cleanText(profile.projectFolder)
  const userName = cleanText(profile.simpleMode?.userName)
  const ignoredKeywords = Array.isArray(profile.simpleMode?.ignoredSheetKeywords)
    ? profile.simpleMode.ignoredSheetKeywords.map(cleanText).filter(Boolean)
    : []
  const warmupEnabled = profile.quickSearchWarmup?.enabled !== false
  const selectedTables = warmupEnabled && Array.isArray(profile.quickSearchWarmup?.selectedFiles)
    ? profile.quickSearchWarmup.selectedFiles.map(cleanText).filter(Boolean)
    : []

  const lines: string[] = [
    '[虾滑当前游戏项目环境（来自「设置 → 游戏项目 / 策划表格」本地配置）]',
    `- 当前项目环境：${profileName}`,
  ]

  if (userName) {
    lines.push(`- 当前跟进策划（使用者名称）：${userName}`)
  }

  lines.push(
    excelFolder
      ? `- 策划表格文件夹（核心目录）：${excelFolder}`
      : '- 策划表格文件夹（核心目录）：尚未配置（如需自动定位策划表，可提醒用户在「设置 → 游戏项目」绑定）',
  )

  if (projectFolder) {
    lines.push(`- 项目根目录：${projectFolder}`)
  }

  if (selectedTables.length > 0) {
    const preview = selectedTables.slice(0, 20).join('、')
    const suffix = selectedTables.length > 20 ? ` 等共 ${selectedTables.length} 张表` : ''
    lines.push(`- 核心关注表格（快搜预热清单）：${preview}${suffix}`)
  }

  if (ignoredKeywords.length > 0) {
    lines.push(`- 读表默认忽略的 Sheet 关键词：${ignoredKeywords.join('、')}`)
  }

  lines.push('- 使用约定：涉及配表查询或项目资源查找时，优先基于上述已绑定目录定位，不要凭猜测编造路径；涉及流程图/状态机设计时，使用 `xiahua_flowchart` 工具读写工作区 `flowcharts/` 目录下的 `.flow.json` 文件；如需给策划直接展示网页，调用 `xiahua_open_browser` 在右侧内置浏览器中打开，如需后台自动浏览、点击或截图分析动态网页，使用 `mcp__playwright-mcp__*` 浏览器工具。')
  lines.push('- 图表与长期记忆能力：涉及将 Excel/CSV/JSON 表格生成交互式离线 ECharts 图表时，优先调用 `smart-charts` 技能（Windows 下若默认 `python` 缺少 `pandas/openpyxl` 或遇到 Python 3.14 `ast.Num` 报错，优先使用 `uv run --python 3.12 --with pandas --with numpy --with openpyxl --with xlrd python <cli.py>` 执行）；涉及项目配表规范、踩坑教训、策划偏好或用户叮嘱“记住 XXX”时，主动使用原生 `xiahua_memory_read` / `xiahua_memory_write` 工具读写用户数据目录 `<XIAHUA_DATA_DIR>/memory/` 下的分层记忆文件。')

  return lines.join('\n')
}

export function apply(ctx: any): void {
  ctx.systemPrompt.context({
    name: 'xiahua:project-context',
    // 排在 WORKING_DIRECTORY(100) 之后、SANDBOX_POLICY(110) 之前
    order: 105,
    interpolate: false,
    required: true,
    text: () => buildProjectContext(ctx),
  })
}
