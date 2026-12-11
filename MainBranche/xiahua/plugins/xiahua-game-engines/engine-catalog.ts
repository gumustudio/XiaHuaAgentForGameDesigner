/**
 * 虾滑 V2 四大游戏引擎目录元数据、MCP 预置模板与项目根目录自动探测器。
 *
 * 覆盖引擎：
 * - Unreal Engine 5.8/5.9（原生 Unreal MCP + All Toolsets，streamable-http 127.0.0.1:8000/mcp）
 * - Unity（MCP for Unity，streamable-http 127.0.0.1:8080/mcp）
 * - Cocos Creator 3.8+（funplay-cocos-mcp，streamable-http 127.0.0.1:8765/mcp）
 * - Godot 4（@coding-solo/godot-mcp，stdio npx + GODOT_PATH）
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

export type SupportedEngineKey = 'unreal' | 'unity' | 'godot' | 'cocos'
export type EngineTypeSetting = 'auto' | SupportedEngineKey | 'none'

export interface EngineGuideStep {
  title: string
  detail: string
  copyCommand?: string
}

export interface EnginePresetDefinition {
  key: SupportedEngineKey
  displayName: string
  shortName: string
  recommendedSkill: string
  patchId: string
  serverName: string
  transport: 'streamable-http' | 'stdio'
  mcpConfig: Record<string, unknown>
  defaultEndpointLabel: string
  directoryConventions: string
  guideTitle: string
  guideSteps: EngineGuideStep[]
}

export interface EngineDetectionResult {
  projectFolder: string
  folderExists: boolean
  detectedEngine: SupportedEngineKey | 'none'
  version: string
  markerFile: string
  matchedDir: string
  summary: string
  uprojectPlugins?: {
    hasModelContextProtocol: boolean
    hasAllToolsets: boolean
  }
}

export const SUPPORTED_ENGINE_KEYS: readonly SupportedEngineKey[] = ['unreal', 'unity', 'godot', 'cocos']
export const ENGINE_TYPE_VALUES: readonly EngineTypeSetting[] = ['auto', 'unreal', 'unity', 'godot', 'cocos', 'none']

export function normalizeEngineType(value: unknown): EngineTypeSetting {
  const s = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (s === 'unreal' || s === 'unity' || s === 'godot' || s === 'cocos' || s === 'none' || s === 'auto') {
    return s
  }
  return 'auto'
}

export const ENGINE_PRESETS: Record<SupportedEngineKey, EnginePresetDefinition> = {
  unreal: {
    key: 'unreal',
    displayName: 'Unreal Engine (5.8 / 5.9)',
    shortName: 'Unreal Engine',
    recommendedSkill: 'ue-designer',
    patchId: 'mcp-server-unreal-engine',
    serverName: 'unreal_engine',
    transport: 'streamable-http',
    // 严禁包含任何 !!js 表达式，确保「插件 -> 连接器」表单可直接编辑端口与开关；显式 on-demand 防止上千工具撑爆 Token
    mcpConfig: {
      serverName: 'unreal_engine',
      transport: 'streamable-http',
      url: 'http://127.0.0.1:8000/mcp',
      toolLoading: 'on-demand',
    },
    defaultEndpointLabel: 'http://127.0.0.1:8000/mcp',
    directoryConventions: 'Content/（蓝图、DataTable、CurveTable、ChooserTable、关卡）、Config/、Source/、*.uproject',
    guideTitle: 'UE 5.8 / 5.9 引擎端 3 步开启指引',
    guideSteps: [
      {
        title: '1. 在 UE 编辑器启用原生 MCP 插件',
        detail: '打开菜单「编辑 → 插件（Edit → Plugins）」，搜索并勾选「Model Context Protocol」与「All Toolsets」（或 MCPClientToolset），按提示重启编辑器。',
      },
      {
        title: '2. 在 UE 控制台启动 MCP 监听服务',
        detail: '在编辑器底部控制台（Cmd / Output Log）输入并执行以下命令启动本地 HTTP MCP 服务（默认端口 8000）：',
        copyCommand: 'ModelContextProtocol.StartServer',
      },
      {
        title: '3. 在虾滑中一键启用并检测连接',
        detail: '点击上方「一键启用」启动 unreal_engine 连接器（已预设 on-demand 按需加载防 Token 爆炸；如需改端口可前往「插件 → 连接器」编辑 URL），再点击「检测连接」确认连通。',
      },
    ],
  },
  unity: {
    key: 'unity',
    displayName: 'Unity',
    shortName: 'Unity',
    recommendedSkill: 'unity-designer',
    patchId: 'mcp-server-unity-engine',
    serverName: 'unity_engine',
    transport: 'streamable-http',
    mcpConfig: {
      serverName: 'unity_engine',
      transport: 'streamable-http',
      url: 'http://127.0.0.1:8080/mcp',
      toolLoading: 'on-demand',
    },
    defaultEndpointLabel: 'http://127.0.0.1:8080/mcp',
    directoryConventions: 'Assets/（Prefabs、ScriptableObjects、Scenes、Resources）、ProjectSettings/、Packages/',
    guideTitle: 'Unity 引擎端 3 步开启指引',
    guideSteps: [
      {
        title: '1. 安装 MCP for Unity 插件包',
        detail: '在 Unity 编辑器打开 Window → Package Manager，安装社区标准 MCP for Unity 插件并等待脚本编译完成。',
      },
      {
        title: '2. 启动 Unity 本地 MCP HTTP 服务',
        detail: '在 Unity 顶部 MCP 控制面板中选择 Streamable HTTP 传输模式并启动服务（默认监听 http://127.0.0.1:8080/mcp）。',
      },
      {
        title: '3. 在虾滑中一键启用并检测连接',
        detail: '点击上方「一键启用」开启 unity_engine 连接器（如需修改端口可前往「插件 → 连接器」编辑），再点「检测连接」验证握手。',
      },
    ],
  },
  cocos: {
    key: 'cocos',
    displayName: 'Cocos Creator (3.8+)',
    shortName: 'Cocos Creator',
    recommendedSkill: 'cocos-designer',
    patchId: 'mcp-server-cocos-creator',
    serverName: 'cocos_creator',
    transport: 'streamable-http',
    mcpConfig: {
      serverName: 'cocos_creator',
      transport: 'streamable-http',
      url: 'http://127.0.0.1:8765/mcp',
      toolLoading: 'on-demand',
    },
    defaultEndpointLabel: 'http://127.0.0.1:8765/mcp',
    directoryConventions: 'assets/（scenes、prefabs、scripts、resources）、settings/v2/、package.json',
    guideTitle: 'Cocos Creator 3.8+ 引擎端 3 步开启指引',
    guideSteps: [
      {
        title: '1. 安装 funplay-cocos-mcp 扩展',
        detail: '在 Cocos Creator 3.8+ 顶部菜单打开「扩展 → 扩展管理器」，导入并启用标准 funplay-cocos-mcp 插件。',
      },
      {
        title: '2. 在扩展面板启动 MCP 服务',
        detail: '打开扩展控制面板启动内置 HTTP MCP 服务（默认监听 http://127.0.0.1:8765/mcp）。',
      },
      {
        title: '3. 在虾滑中一键启用并检测连接',
        detail: '点击上方「一键启用」启动 cocos_creator 连接器（端口不一致时可在「插件 → 连接器」修改 URL），再点击「检测连接」确认连通。',
      },
    ],
  },
  godot: {
    key: 'godot',
    displayName: 'Godot 4',
    shortName: 'Godot 4',
    recommendedSkill: 'godot-designer',
    patchId: 'mcp-server-godot-engine',
    serverName: 'godot_engine',
    transport: 'stdio',
    mcpConfig: {
      serverName: 'godot_engine',
      transport: 'stdio',
      command: 'npx',
      args: ['-y', '@coding-solo/godot-mcp'],
      env: {
        GODOT_PATH: '',
      },
      toolLoading: 'on-demand',
    },
    defaultEndpointLabel: 'npx -y @coding-solo/godot-mcp (stdio)',
    directoryConventions: 'project.godot、scenes/（.tscn）、resources/（.tres）、scripts/（.gd）',
    guideTitle: 'Godot 4 引擎端 3 步开启指引',
    guideSteps: [
      {
        title: '1. 确认本机已安装 Node.js 与 Godot 4',
        detail: 'godot_engine 通过 stdio 方式自动运行 npx -y @coding-solo/godot-mcp，请确认终端可执行 npx 并已准备好 Godot 4 可执行程序。',
      },
      {
        title: '2. 在连接器中填写 GODOT_PATH 环境变量',
        detail: '前往左侧「插件 → 连接器」点开 godot_engine，在环境变量 GODOT_PATH 中填入本机 Godot 4 可执行文件路径（如 C:\\Tools\\Godot_v4.4\\Godot_v4.4-stable_win64.exe）并保存。',
      },
      {
        title: '3. 在虾滑中一键启用并检测连接',
        detail: '点击上方「一键启用」启动 godot_engine 连接器，再点「检测连接」验证 MCP 工具列表拉取正常。',
      },
    ],
  },
}

const SCAN_SKIP_DIRS = new Set([
  '.git', '.hg', '.svn', '.vs', '.vscode', '.idea', '.dsh-home',
  'node_modules', 'Library', 'Temp', 'Logs', 'Obj', 'Build', 'Builds',
  'Saved', 'Intermediate', 'DerivedDataCache', 'Binaries', 'DDC',
  'dist', 'out', 'coverage', '__pycache__', '.godot',
])

function isDir(p: string): boolean {
  if (!p) return false
  try {
    return existsSync(p) && statSync(p).isDirectory()
  } catch {
    return false
  }
}

function isFile(p: string): boolean {
  if (!p) return false
  try {
    return existsSync(p) && statSync(p).isFile()
  } catch {
    return false
  }
}

function relLabel(rootDir: string, targetFile: string): string {
  const rel = relative(rootDir, targetFile).replace(/\\/g, '/')
  return rel || targetFile
}

function parseUproject(filePath: string): {
  version: string
  hasModelContextProtocol: boolean
  hasAllToolsets: boolean
} {
  try {
    const raw = JSON.parse(readFileSync(filePath, 'utf8'))
    const assoc = typeof raw?.EngineAssociation === 'string' ? raw.EngineAssociation.trim() : ''
    let version = ''
    if (assoc) {
      version = /^\{[0-9a-fA-F-]+\}$/.test(assoc) ? '源码定制版' : assoc
    }
    const plugins = Array.isArray(raw?.Plugins) ? raw.Plugins : []
    const hasModelContextProtocol = plugins.some(
      (p: any) => String(p?.Name || '').toLowerCase() === 'modelcontextprotocol' && p?.Enabled !== false,
    )
    const hasAllToolsets = plugins.some((p: any) => {
      const n = String(p?.Name || '').toLowerCase()
      return (n === 'alltoolsets' || n === 'mcpclienttoolset' || n.includes('mcptoolset')) && p?.Enabled !== false
    })
    return { version, hasModelContextProtocol, hasAllToolsets }
  } catch {
    return { version: '', hasModelContextProtocol: false, hasAllToolsets: false }
  }
}

function parseUnityVersion(filePath: string): string {
  try {
    const content = readFileSync(filePath, 'utf8')
    const match = /^\s*m_EditorVersion:\s*([^\r\n]+)/m.exec(content)
    return match ? match[1].trim() : ''
  } catch {
    return ''
  }
}

function parseGodotVersion(filePath: string): string {
  try {
    const content = readFileSync(filePath, 'utf8')
    const featMatch = /config\/features\s*=\s*PackedStringArray\(([^)]+)\)/m.exec(content)
    if (featMatch) {
      const verMatch = /"(\d+\.\d+(?:\.\d+)?)"/.exec(featMatch[1])
      if (verMatch) return verMatch[1]
    }
    if (/^\s*config_version\s*=\s*5\b/m.test(content)) {
      return '4.x'
    }
    return ''
  } catch {
    return ''
  }
}

function detectInSingleDir(rootDir: string, candidateDir: string): EngineDetectionResult | null {
  let entries: any[]
  try {
    entries = readdirSync(candidateDir, { withFileTypes: true })
  } catch {
    return null
  }

  // 1. Unreal Engine: *.uproject
  const uprojectEntry = entries.find(
    (e) => e.isFile() && String(e.name || '').toLowerCase().endsWith('.uproject'),
  )
  if (uprojectEntry) {
    const uprojectPath = join(candidateDir, String(uprojectEntry.name))
    const parsed = parseUproject(uprojectPath)
    const verLabel = parsed.version ? ` ${parsed.version}` : ''
    return {
      projectFolder: rootDir,
      folderExists: true,
      detectedEngine: 'unreal',
      version: parsed.version,
      markerFile: relLabel(rootDir, uprojectPath),
      matchedDir: candidateDir,
      summary: `Unreal Engine${verLabel}（检测到 ${relLabel(rootDir, uprojectPath)}）`,
      uprojectPlugins: {
        hasModelContextProtocol: parsed.hasModelContextProtocol,
        hasAllToolsets: parsed.hasAllToolsets,
      },
    }
  }

  // 2. Unity: ProjectSettings/ProjectVersion.txt
  const unityVersionPath = join(candidateDir, 'ProjectSettings', 'ProjectVersion.txt')
  if (isFile(unityVersionPath)) {
    const version = parseUnityVersion(unityVersionPath)
    const verLabel = version ? ` ${version}` : ''
    return {
      projectFolder: rootDir,
      folderExists: true,
      detectedEngine: 'unity',
      version,
      markerFile: relLabel(rootDir, unityVersionPath),
      matchedDir: candidateDir,
      summary: `Unity${verLabel}（检测到 ${relLabel(rootDir, unityVersionPath)}）`,
    }
  }

  // 3. Godot 4: project.godot
  const godotFile = join(candidateDir, 'project.godot')
  if (isFile(godotFile)) {
    const version = parseGodotVersion(godotFile) || '4'
    return {
      projectFolder: rootDir,
      folderExists: true,
      detectedEngine: 'godot',
      version,
      markerFile: relLabel(rootDir, godotFile),
      matchedDir: candidateDir,
      summary: `Godot ${version}（检测到 ${relLabel(rootDir, godotFile)}）`,
    }
  }

  // 4. Cocos Creator: package.json（含 creator 字段）或 settings/v2 + assets
  const pkgPath = join(candidateDir, 'package.json')
  if (isFile(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
      if (pkg && typeof pkg.creator === 'object' && pkg.creator !== null) {
        const version = typeof pkg.creator.version === 'string' ? pkg.creator.version.trim() : ''
        const verLabel = version ? ` ${version}` : ''
        return {
          projectFolder: rootDir,
          folderExists: true,
          detectedEngine: 'cocos',
          version,
          markerFile: relLabel(rootDir, pkgPath),
          matchedDir: candidateDir,
          summary: `Cocos Creator${verLabel}（检测到 ${relLabel(rootDir, pkgPath)} creator 字段）`,
        }
      }
    } catch {
      // ignore malformed package.json
    }
  }

  const cocosSettingsV2 = join(candidateDir, 'settings', 'v2')
  const cocosAssets = join(candidateDir, 'assets')
  if (isDir(cocosSettingsV2) && isDir(cocosAssets)) {
    return {
      projectFolder: rootDir,
      folderExists: true,
      detectedEngine: 'cocos',
      version: '3.x',
      markerFile: relLabel(rootDir, cocosSettingsV2),
      matchedDir: candidateDir,
      summary: `Cocos Creator 3.x（检测到 ${relLabel(rootDir, cocosSettingsV2)} 与 assets）`,
    }
  }

  return null
}

/**
 * 扫描项目根目录特征识别游戏引擎与版本号：
 * 优先扫描根目录本身（深度 0），未命中时顺延扫描直接子目录（深度 1），兼容 monorepo（如根目录含 DesignerTables + 引擎子工程）。
 */
export function detectProjectEngine(projectFolder: string): EngineDetectionResult {
  const cleaned = typeof projectFolder === 'string' ? projectFolder.trim() : ''
  if (!cleaned || !isDir(cleaned)) {
    return {
      projectFolder: cleaned,
      folderExists: false,
      detectedEngine: 'none',
      version: '',
      markerFile: '',
      matchedDir: '',
      summary: cleaned ? '项目根目录不存在，无法自动识别引擎' : '尚未配置项目根目录',
    }
  }

  const absRoot = resolve(cleaned)
  const direct = detectInSingleDir(absRoot, absRoot)
  if (direct) return direct

  // 深度 1 兜底扫描（兼容项目根目录包含工程子目录的情况）
  try {
    const children = readdirSync(absRoot, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith('.') && !SCAN_SKIP_DIRS.has(e.name))
      .sort((a, b) => a.name.localeCompare(b.name))
    for (const child of children) {
      const hit = detectInSingleDir(absRoot, join(absRoot, child.name))
      if (hit) return hit
    }
  } catch {
    // ignore permission errors on subdirs
  }

  return {
    projectFolder: absRoot,
    folderExists: true,
    detectedEngine: 'none',
    version: '',
    markerFile: '',
    matchedDir: absRoot,
    summary: '未在项目根目录检测到 UE / Unity / Godot / Cocos 工程特征文件',
  }
}
