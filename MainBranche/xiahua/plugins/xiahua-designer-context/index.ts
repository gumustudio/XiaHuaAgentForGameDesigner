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

import { resolveXiaHuaPaths } from '../../scripts/xiahua-paths.ts'
import { readRecentHumanTableEdits } from '../../scripts/table-concurrency.ts'

export const name = 'xiahua-designer-context'
export const inject = ['systemPrompt']

interface ActiveProfileLike {
  id?: string
  name?: string
  excelFolder?: string
  projectFolder?: string
  engineType?: string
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

  // 联动 xiahua-game-engines 注入当前项目游戏引擎、版本、目录约定与 MCP 实时连接状态（缺失时优雅降级）
  const enginesSvc = typeof ctx.get === 'function' ? ctx.get('xiahuaGameEngines') : ctx.xiahuaGameEngines
  if (enginesSvc && typeof enginesSvc.resolveProfileEngine === 'function') {
    try {
      const engInfo = enginesSvc.resolveProfileEngine(profile)
      if (engInfo && engInfo.effectiveEngine && engInfo.effectiveEngine !== 'none' && engInfo.mcp) {
        const mcp = engInfo.mcp
        const det = engInfo.detection
        const verPart = det && det.detectedEngine === engInfo.effectiveEngine && det.version
          ? ` ${det.version}`
          : ''
        const sourcePart = engInfo.source === 'auto' && det?.markerFile
          ? `（自动识别自 ${det.markerFile}）`
          : '（用户手动指定）'
        lines.push(`- 游戏引擎：${mcp.shortName}${verPart}${sourcePart}`)
        lines.push(`- 引擎目录约定：${mcp.directoryConventions}`)
        const mcpStateDesc = mcp.connectionState === 'connected'
          ? `已连接（${mcp.connectionLabel}，按需加载 toolLoading=on-demand）`
          : mcp.enabled
            ? `已启用但当前未连通（${mcp.connectionLabel}：${mcp.connectionDetail}）`
            : '已预置但当前停用待命（如需直接操控引擎编辑器，可提示策划在「设置 → 游戏项目」一键启用并参照 3 步指引开启引擎侧 MCP）'
        lines.push(`- 引擎 MCP（${mcp.serverName}）：${mcpStateDesc}`)
        lines.push(`- 对应策划引擎技能：涉及引擎内资产/场景/蓝图/资源核对与批量调整时，优先按 \`/${mcp.recommendedSkill}\` 技能规范执行。`)
      } else if (engInfo && engInfo.engineTypeSetting === 'none') {
        lines.push('- 游戏引擎：当前环境未绑定游戏引擎')
      }
    } catch {
      // 引擎服务查询异常时不阻断主对话上下文构建
    }
  }

  if (selectedTables.length > 0) {
    const preview = selectedTables.slice(0, 20).join('、')
    const suffix = selectedTables.length > 20 ? ` 等共 ${selectedTables.length} 张表` : ''
    lines.push(`- 核心关注表格（快搜预热清单）：${preview}${suffix}`)
  }

  if (ignoredKeywords.length > 0) {
    lines.push(`- 读表默认忽略的 Sheet 关键词：${ignoredKeywords.join('、')}`)
  }

  // 动态注入策划近期在 Univer 表格工作台手动修改并保存的表格提醒，消除「人改完表但 AI 仍按上文旧数值计算」的盲区
  try {
    const tablesSvc = typeof ctx.get === 'function' ? ctx.get('xiahuaTables') : ctx.xiahuaTables
    const tablesCacheDir =
      typeof tablesSvc?.getTablesCacheDir === 'function'
        ? tablesSvc.getTablesCacheDir()
        : resolveXiaHuaPaths().tablesCacheDir
    const recentHumanEdits = readRecentHumanTableEdits(tablesCacheDir, {
      maxAgeMs: 45 * 60 * 1000,
      excelFolder: excelFolder || undefined,
    })
    if (recentHumanEdits.length > 0) {
      const summaries = recentHumanEdits.slice(0, 5).map((item) => {
        const timeStr = new Date(item.savedAt).toLocaleTimeString('zh-CN', {
          hour12: false,
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        })
        const refsPart = item.sampleRefs.length > 0 ? `，涉及 ${item.sampleRefs.slice(0, 4).join('、')}` : ''
        const countPart = item.changedCells > 0 ? ` 共 ${item.changedCells} 处单元格` : ''
        return `${item.fileName}（${timeStr} 保存${refsPart}${countPart}）`
      })
      lines.push(
        `- [表格工作台实时协同提醒] 策划近期已在 Univer 表格工作台手动修改并保存了：${summaries.join('；')}。注意：上文聊天历史中记录的该表旧数值可能已过期，后续涉及这些表格的数据引用、数值推导或调用 xiahua_table_edit 修改前，必须先调用 xiahua_table_query 读取最新磁盘数据！`,
      )
    }
  } catch {
    // 协同提醒读取异常时不阻断上下文构建
  }

  lines.push('- 使用约定：涉及配表查询或项目资源查找时，优先基于上述已绑定目录定位，不要凭猜测编造路径；涉及流程图/状态机设计时，使用 `xiahua_flowchart` 工具读写当前项目工作区 `flowcharts/` 目录下的 `.flow.json` 文件（外层「独立流程图工作台」页面会实时同步刷新并在顶栏点亮绿点提醒策划查看）；涉及网页浏览、互动点击、网页截图看图或网页表格提纯时，使用 `xiahua_browser_*` 工具操控外层「独立浏览器工作台」（顶栏第 4 个按钮 🌐）。')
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
