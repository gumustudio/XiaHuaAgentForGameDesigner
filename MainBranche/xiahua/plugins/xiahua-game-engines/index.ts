/**
 * 虾滑 V2 四大游戏引擎原生 MCP 接入与自动识别宿主插件（`xiahua-game-engines`）。
 *
 * 职责：
 * 1. 首次启动通过 `ctx.configEditor.insert` + `ctx.pluginManager.setPluginEnabled(..., false)`
 *    向当前 profile patch（而非命令行 `--patch` 覆盖层）幂等播种 4 台引擎 MCP 服务器模板
 *    （unreal_engine / unity_engine / cocos_creator / godot_engine，全部默认 disabled: true 待命、
 *    显式 toolLoading: 'on-demand'、零 `!!js` 表达式），确保用户可在「插件 -> 连接器」自由开关与改端口/环境变量；
 * 2. 将一次性初始化标记记录在 `$DSH_HOME/xiahua-engines-state.json`，绝不覆盖用户后续手动修改或删除；
 * 3. 通过 `ctx.provide('xiahuaGameEngines', ...)` 暴露引擎自动识别、实时 MCP 连接状态查询、一键启停与连接探针；
 * 4. 注册受鉴权 `/xiahua/engines/*` HTTP 接口供「设置 -> 游戏项目」UI 卡片实时联动。
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { delimiter, join, resolve } from 'node:path'
import { resolveXiaHuaPaths } from '../../scripts/xiahua-paths.ts'
import {
  detectProjectEngine,
  ENGINE_PRESETS,
  normalizeEngineType,
  SUPPORTED_ENGINE_KEYS,
  type EngineDetectionResult,
  type EnginePresetDefinition,
  type EngineTypeSetting,
  type SupportedEngineKey,
} from './engine-catalog.ts'

export const name = 'xiahua-game-engines'

const SERVER_ROW_MODULE = '@deepseek-ai/dsh-mcp-manager/server'
const STATE_FILENAME = 'xiahua-engines-state.json'

interface EnginesSeedState {
  version: 1
  seededIds: string[]
  seededAt: string | null
}

export interface EngineMcpRuntimeStatus {
  engineKey: SupportedEngineKey
  displayName: string
  shortName: string
  recommendedSkill: string
  patchId: string
  serverName: string
  transport: 'streamable-http' | 'stdio'
  rowExists: boolean
  enabled: boolean
  connectionState: 'disabled' | 'connected' | 'connecting' | 'failed' | 'disconnected' | 'missing'
  connectionLabel: string
  connectionDetail: string
  endpoint: string
  toolLoading: string
  godotPath?: string
  toolCount?: number
  guideTitle: string
  guideSteps: EnginePresetDefinition['guideSteps']
  directoryConventions: string
}

export interface ResolvedProfileEngineInfo {
  engineTypeSetting: EngineTypeSetting
  effectiveEngine: SupportedEngineKey | 'none'
  source: 'auto' | 'manual' | 'none'
  detection: EngineDetectionResult
  mcp: EngineMcpRuntimeStatus | null
  allEngines: Record<SupportedEngineKey, EngineMcpRuntimeStatus>
}

function cleanString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function resolveStatePath(): string {
  const dshHome = cleanString(process.env.DSH_HOME) || resolveXiaHuaPaths().dshHome
  return join(dshHome, STATE_FILENAME)
}

function readSeedState(filePath: string): EnginesSeedState {
  try {
    if (existsSync(filePath)) {
      const parsed = JSON.parse(readFileSync(filePath, 'utf8'))
      return {
        version: 1,
        seededIds: Array.isArray(parsed?.seededIds)
          ? parsed.seededIds.map(cleanString).filter(Boolean)
          : [],
        seededAt: typeof parsed?.seededAt === 'string' ? parsed.seededAt : null,
      }
    }
  } catch {
    // ignore corrupted seed file and rebuild cleanly
  }
  return { version: 1, seededIds: [], seededAt: null }
}

function writeSeedStateAtomic(filePath: string, state: EnginesSeedState): void {
  mkdirSync(resolve(filePath, '..'), { recursive: true })
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`
  writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
  try {
    renameSync(tmp, filePath)
  } catch {
    writeFileSync(filePath, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
    try { rmSync(tmp, { force: true }) } catch { /* ignore */ }
  }
}

function hasBinOnPath(binName: string): boolean {
  const cleaned = binName.trim()
  if (!cleaned) return false
  const envPath = process.env.PATH || process.env.Path || ''
  const dirs = envPath.split(delimiter).filter(Boolean)
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : ['']
  return dirs.some((dir) => exts.some((ext) => existsSync(join(dir, cleaned + ext))))
}

function formatMcpManagerStatus(view: any): {
  state: EngineMcpRuntimeStatus['connectionState']
  label: string
  detail: string
  toolCount?: number
} {
  if (!view || !view.status) {
    return { state: 'disconnected', label: '等待连接', detail: '连接器已开启，等待 MCP 客户端初始化' }
  }
  const st = view.status
  switch (st.state) {
    case 'connected': {
      const count = typeof st.toolCount === 'number' ? st.toolCount : undefined
      return {
        state: 'connected',
        label: count !== undefined ? `已连接 (${count} 个工具)` : '已连接',
        detail: count !== undefined ? `MCP 握手成功，共注册 ${count} 个按需工具（on-demand）` : 'MCP 握手成功',
        ...(count !== undefined ? { toolCount: count } : {}),
      }
    }
    case 'connecting': {
      const attempt = typeof st.attempt === 'number' ? st.attempt : 0
      return {
        state: 'connecting',
        label: attempt > 0 ? `连接中 (第 ${attempt + 1} 次)` : '连接中...',
        detail: '正在尝试与引擎 MCP 服务建立连接',
      }
    }
    case 'reconnecting': {
      const attempt = typeof st.attempt === 'number' ? st.attempt : 1
      const maxAttempts = typeof st.maxAttempts === 'number' ? st.maxAttempts : 0
      return {
        state: 'connecting',
        label: maxAttempts > 0 ? `重连中 (${attempt}/${maxAttempts})` : `重连中 (#${attempt})`,
        detail: st.lastError ? String(st.lastError) : '等待引擎侧 MCP 服务上线后自动重连',
      }
    }
    case 'failed': {
      const errMsg = st.lastError || st.result?.cleanupError || st.reason || '连接失败'
      return {
        state: 'failed',
        label: '连接失败',
        detail: String(errMsg),
      }
    }
    case 'disabled':
      return { state: 'disabled', label: '已停用（待命）', detail: '未开启时不会在后台重连报错' }
    default:
      return {
        state: 'disconnected',
        label: String(st.state || '未连接'),
        detail: st.message ? String(st.message) : '等待引擎侧 MCP 服务响应',
      }
  }
}

async function readJsonBody(req: any): Promise<any> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buf.length
    if (total > 1024 * 1024) throw new Error('Request payload too large')
    chunks.push(buf)
  }
  const text = Buffer.concat(chunks, total).toString('utf8').trim()
  return text ? JSON.parse(text) : {}
}

function sendJson(res: any, status: number, payload: unknown): void {
  const body = Buffer.from(JSON.stringify(payload), 'utf8')
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': String(body.length),
  })
  res.end(body)
}

async function probeHttpEndpointPreflight(url: string): Promise<{
  ok: boolean
  reachable: boolean
  message: string
  statusCode?: number
}> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 3500)
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'xiahua-preflight', version: '0.1.0' },
        },
      }),
      signal: controller.signal,
    })
    clearTimeout(timer)
    if (res.ok) {
      return {
        ok: true,
        reachable: true,
        statusCode: res.status,
        message: `引擎 MCP 端点已响应（HTTP ${res.status}），可点击「一键启用」正式接入对话工具。`,
      }
    }
    // 400/405/406 也说明端口已有 HTTP 服务监听，只是需要标准 MCP 会话头
    if (res.status >= 400 && res.status < 500) {
      return {
        ok: true,
        reachable: true,
        statusCode: res.status,
        message: `检测到端口 ${url} 已有服务响应（HTTP ${res.status}），请点「一键启用」后通过标准 MCP 协议握手验证。`,
      }
    }
    return {
      ok: false,
      reachable: true,
      statusCode: res.status,
      message: `端点返回 HTTP ${res.status}，请确认引擎侧 MCP 插件处于正常监听状态。`,
    }
  } catch (err: any) {
    clearTimeout(timer)
    const msg = err?.name === 'AbortError'
      ? `连接超时（3.5s）：${url} 无响应`
      : `无法连接到 ${url}（${err?.cause?.code || err?.message || '连接被拒绝'}）`
    return {
      ok: false,
      reachable: false,
      message: `${msg}。请按下方 3 步指引先在引擎编辑器内启动 MCP 服务。`,
    }
  }
}

export function apply(ctx: any): void {
  const statePath = resolveStatePath()
  let services: { configEditor: any; pluginManager: any; mcpManager: any } | null = null
  let seedingPromise: Promise<void> | null = null

  const findRowEntry = (patchId: string): { entry: any; config: Record<string, unknown> } | null => {
    if (!services?.configEditor || typeof services.configEditor.configuration !== 'function') return null
    try {
      const rows = services.configEditor.configuration()
      const hit = rows.find((r: any) => r?.entry?.options?.id === patchId)
      if (!hit) return null
      const rawCfg = hit.entry?.options?.config
      return {
        entry: hit.entry,
        config: rawCfg && typeof rawCfg === 'object' ? (rawCfg as Record<string, unknown>) : {},
      }
    } catch {
      return null
    }
  }

  const findPluginEntryId = async (patchId: string): Promise<string | null> => {
    if (!services?.pluginManager || typeof services.pluginManager.listPlugins !== 'function') return null
    const list = await services.pluginManager.listPlugins()
    const hit = Array.isArray(list) ? list.find((item: any) => item?.patchId === patchId) : null
    return hit?.entryId ? String(hit.entryId) : null
  }

  const insertAndSetEnabled = async (def: EnginePresetDefinition, enabled: boolean): Promise<void> => {
    if (!services) throw new Error('DSH configEditor / pluginManager 服务尚未就绪')
    const existing = findRowEntry(def.patchId)
    if (!existing) {
      await services.configEditor.insert({
        id: def.patchId,
        name: SERVER_ROW_MODULE,
        config: structuredClone(def.mcpConfig),
      })
    }
    const entryId = await findPluginEntryId(def.patchId)
    if (!entryId) {
      throw new Error(`未在插件清单中找到 ${def.patchId}`)
    }
    await services.pluginManager.setPluginEnabled(entryId, enabled)
  }

  const seedDefaultEngineServersOnce = async () => {
    if (!services) return
    const seedState = readSeedState(statePath)
    const pending = SUPPORTED_ENGINE_KEYS
      .map((key) => ENGINE_PRESETS[key])
      .filter((def) => !seedState.seededIds.includes(def.patchId))

    if (pending.length === 0) return

    let changed = false
    for (const def of pending) {
      try {
        const existing = findRowEntry(def.patchId)
        if (!existing) {
          // 首次播种到 profile patch：insert 后立即置为 disabled: true 待命
          await services.configEditor.insert({
            id: def.patchId,
            name: SERVER_ROW_MODULE,
            config: structuredClone(def.mcpConfig),
          })
          const entryId = await findPluginEntryId(def.patchId)
          if (entryId) {
            await services.pluginManager.setPluginEnabled(entryId, false)
          }
          ctx.logger?.info?.(`[xiahua-game-engines] 已预置引擎 MCP 模板（待命）：${def.patchId} (${def.serverName})`)
        }
        seedState.seededIds.push(def.patchId)
        seedState.seededAt = new Date().toISOString()
        changed = true
      } catch (err) {
        ctx.logger?.warn?.(`[xiahua-game-engines] 播种 ${def.patchId} 失败（不影响主流程）: ${String(err)}`)
      }
    }

    if (changed) {
      writeSeedStateAtomic(statePath, seedState)
    }
  }

  const getEngineMcpStatus = (engineKey: SupportedEngineKey): EngineMcpRuntimeStatus => {
    const def = ENGINE_PRESETS[engineKey]
    const row = findRowEntry(def.patchId)
    const cfg = row?.config || def.mcpConfig
    const transport = cfg.transport === 'stdio' ? 'stdio' : 'streamable-http'
    const serverName = cleanString(cfg.serverName) || def.serverName
    const toolLoading = cleanString(cfg.toolLoading) || 'on-demand'
    const envObj = cfg.env && typeof cfg.env === 'object' ? (cfg.env as Record<string, unknown>) : {}
    const godotPath = engineKey === 'godot' ? cleanString(envObj.GODOT_PATH) : undefined
    const endpoint = transport === 'stdio'
      ? `${cleanString(cfg.command) || 'npx'} ${Array.isArray(cfg.args) ? cfg.args.join(' ') : ''}`.trim()
      : cleanString(cfg.url) || def.defaultEndpointLabel

    if (!row) {
      return {
        engineKey,
        displayName: def.displayName,
        shortName: def.shortName,
        recommendedSkill: def.recommendedSkill,
        patchId: def.patchId,
        serverName,
        transport,
        rowExists: false,
        enabled: false,
        connectionState: 'missing',
        connectionLabel: '未配置（可一键恢复）',
        connectionDetail: '连接器中未找到该引擎模板，点击「一键启用」可自动重新播种并开启。',
        endpoint,
        toolLoading,
        ...(godotPath !== undefined ? { godotPath } : {}),
        guideTitle: def.guideTitle,
        guideSteps: def.guideSteps,
        directoryConventions: def.directoryConventions,
      }
    }

    const enabled = !row.entry.disabled
    if (!enabled) {
      return {
        engineKey,
        displayName: def.displayName,
        shortName: def.shortName,
        recommendedSkill: def.recommendedSkill,
        patchId: def.patchId,
        serverName,
        transport,
        rowExists: true,
        enabled: false,
        connectionState: 'disabled',
        connectionLabel: '已停用（待命）',
        connectionDetail: '默认待命不占资源；打开引擎 MCP 服务后点击「一键启用」即可接入。',
        endpoint,
        toolLoading,
        ...(godotPath !== undefined ? { godotPath } : {}),
        guideTitle: def.guideTitle,
        guideSteps: def.guideSteps,
        directoryConventions: def.directoryConventions,
      }
    }

    const views = services?.mcpManager && typeof services.mcpManager.list === 'function'
      ? services.mcpManager.list()
      : []
    const view = Array.isArray(views) ? views.find((v: any) => v?.name === serverName) : null
    const formatted = formatMcpManagerStatus(view)

    return {
      engineKey,
      displayName: def.displayName,
      shortName: def.shortName,
      recommendedSkill: def.recommendedSkill,
      patchId: def.patchId,
      serverName,
      transport,
      rowExists: true,
      enabled: true,
      connectionState: formatted.state,
      connectionLabel: formatted.label,
      connectionDetail: formatted.detail,
      endpoint,
      toolLoading,
      ...(godotPath !== undefined ? { godotPath } : {}),
      ...(formatted.toolCount !== undefined ? { toolCount: formatted.toolCount } : {}),
      guideTitle: def.guideTitle,
      guideSteps: def.guideSteps,
      directoryConventions: def.directoryConventions,
    }
  }

  const getAllEngineStatuses = (): Record<SupportedEngineKey, EngineMcpRuntimeStatus> => ({
    unreal: getEngineMcpStatus('unreal'),
    unity: getEngineMcpStatus('unity'),
    godot: getEngineMcpStatus('godot'),
    cocos: getEngineMcpStatus('cocos'),
  })

  const resolveProfileEngine = (profileLike: { projectFolder?: string; engineType?: unknown } | null): ResolvedProfileEngineInfo => {
    const engineTypeSetting = normalizeEngineType(profileLike?.engineType)
    const projectFolder = cleanString(profileLike?.projectFolder)
    const detection = detectProjectEngine(projectFolder)
    const allEngines = getAllEngineStatuses()

    let effectiveEngine: SupportedEngineKey | 'none' = 'none'
    let source: 'auto' | 'manual' | 'none' = 'none'

    if (engineTypeSetting === 'none') {
      effectiveEngine = 'none'
      source = 'none'
    } else if (engineTypeSetting === 'auto') {
      effectiveEngine = detection.detectedEngine
      source = detection.detectedEngine === 'none' ? 'none' : 'auto'
    } else {
      effectiveEngine = engineTypeSetting
      source = 'manual'
    }

    return {
      engineTypeSetting,
      effectiveEngine,
      source,
      detection,
      mcp: effectiveEngine === 'none' ? null : allEngines[effectiveEngine],
      allEngines,
    }
  }

  const setEngineMcpEnabled = async (engineKey: SupportedEngineKey, enabled: boolean) => {
    if (!services) {
      throw new Error('引擎 MCP 管理服务尚未就绪（缺少 configEditor / pluginManager）')
    }
    const def = ENGINE_PRESETS[engineKey]
    if (!def) throw new Error(`不支持的引擎标识: ${String(engineKey)}`)

    await insertAndSetEnabled(def, enabled)
    // 更新种子记录，避免重复初始化
    const seedState = readSeedState(statePath)
    if (!seedState.seededIds.includes(def.patchId)) {
      seedState.seededIds.push(def.patchId)
      seedState.seededAt = new Date().toISOString()
      writeSeedStateAtomic(statePath, seedState)
    }

    return {
      ok: true,
      engineKey,
      enabled,
      status: getEngineMcpStatus(engineKey),
    }
  }

  const probeEngineMcp = async (engineKey: SupportedEngineKey) => {
    const def = ENGINE_PRESETS[engineKey]
    if (!def) throw new Error(`不支持的引擎标识: ${String(engineKey)}`)

    const status = getEngineMcpStatus(engineKey)

    // 1. 已启用且已注册到 mcpManager：直接调用原生 mcpManager.probe 做完整 MCP 握手与工具计数
    if (status.enabled && services?.mcpManager && typeof services.mcpManager.probe === 'function') {
      try {
        const res = await services.mcpManager.probe(status.serverName)
        if (res?.ok === true) {
          const toolCount = Array.isArray(res.toolNames) ? res.toolNames.length : undefined
          const truncatedSuffix = res.truncated ? '+' : ''
          const serverTitle = res.serverInfo?.name
            ? `${res.serverInfo.name}${res.serverInfo.version ? ` v${res.serverInfo.version}` : ''}`
            : status.serverName
          const durationLabel = typeof res.durationMs === 'number' ? `，耗时 ${Math.round(res.durationMs)}ms` : ''
          return {
            ok: true,
            connected: true,
            mode: 'mcp-probe',
            toolCount,
            message: toolCount !== undefined
              ? `MCP 握手成功（${serverTitle}），已发现 ${toolCount}${truncatedSuffix} 个按需工具（on-demand）${durationLabel}。`
              : `MCP 握手成功（${serverTitle}）${durationLabel}。`,
            status: getEngineMcpStatus(engineKey),
          }
        }
        const errDetail = res?.message || res?.stage || 'MCP 握手未通过'
        return {
          ok: true,
          connected: false,
          mode: 'mcp-probe',
          message: `MCP 检测未连通（阶段：${String(res?.stage || 'connect')}）：${String(errDetail)}`,
          status: getEngineMcpStatus(engineKey),
        }
      } catch (err: any) {
        return {
          ok: true,
          connected: false,
          mode: 'mcp-probe',
          message: `MCP 检测失败：${err instanceof Error ? err.message : String(err)}`,
          status: getEngineMcpStatus(engineKey),
        }
      }
    }

    // 2. 当前停用待命：HTTP 引擎做轻量端口预检；Godot stdio 检查 npx 与 GODOT_PATH
    if (status.transport === 'streamable-http') {
      const pre = await probeHttpEndpointPreflight(status.endpoint)
      return {
        ok: true,
        connected: pre.reachable && pre.ok,
        mode: 'http-preflight',
        message: pre.message,
        status,
      }
    }

    // Godot stdio preflight
    const hasNpx = hasBinOnPath('npx')
    const godotPath = cleanString(status.godotPath)
    const godotExists = Boolean(godotPath && existsSync(godotPath))
    const issues: string[] = []
    if (!hasNpx) issues.push('未在 PATH 中检测到 npx（需安装 Node.js）')
    if (!godotPath) issues.push('尚未在「插件 → 连接器 → godot_engine」中填写 GODOT_PATH')
    else if (!godotExists) issues.push(`GODOT_PATH 指向的路径不存在：${godotPath}`)

    return {
      ok: true,
      connected: false,
      mode: 'stdio-preflight',
      message: issues.length === 0
        ? `前置环境就绪（npx 可用，GODOT_PATH 有效）。请点击「一键启用」启动 ${status.serverName} 后即可实时 MCP 握手。`
        : `待完善配置：${issues.join('；')}。`,
      status,
    }
  }

  const hostService = {
    presets: ENGINE_PRESETS,
    detectEngine: detectProjectEngine,
    getEngineMcpStatus,
    getAllEngineStatuses,
    resolveProfileEngine,
    setEngineMcpEnabled,
    probeEngineMcp,
  }

  ctx.provide('xiahuaGameEngines', hostService)

  // 注入 DSH 核心管理服务并在首次启动时幂等播种 4 台引擎 MCP（默认 disabled: true）
  ctx.inject(['configEditor', 'pluginManager', 'mcpManager'], (mgmtCtx: any) => {
    mgmtCtx.effect(() => {
      services = {
        configEditor: mgmtCtx.configEditor,
        pluginManager: mgmtCtx.pluginManager,
        mcpManager: mgmtCtx.mcpManager,
      }
      if (!seedingPromise) {
        // 延后一个微任务/短间隔，确保 profile 加载完成且不阻塞主服务就绪
        seedingPromise = Promise.resolve()
          .then(() => seedDefaultEngineServersOnce())
          .finally(() => { seedingPromise = null })
      }
      return () => {
        services = null
      }
    }, 'xiahua-game-engines: bind services & seed mcp templates')
  })

  // 注册受鉴权的 /xiahua/engines/* HTTP 接口供设置页卡片调用
  ctx.inject(['webServer'], (webCtx: any) => {
    webCtx.effect(() => {
      return webCtx.webServer.register({
        kind: 'prefix',
        path: '/xiahua/engines',
        auth: 'required',
        handler: async (req: any, res: any) => {
          try {
            const url = new URL(req.url || '/', 'http://127.0.0.1')
            const subPath = url.pathname.replace(/^\/xiahua\/engines\/?/, '').replace(/\/+$/, '')
            const method = String(req.method || 'GET').toUpperCase()

            if (method === 'GET' && subPath === 'status') {
              const settingsSvc = typeof ctx.get === 'function' ? ctx.get('xiahuaSettings') : ctx.xiahuaSettings
              const activeProfile = settingsSvc?.getActiveProfile ? settingsSvc.getActiveProfile() : null
              const folderParam = url.searchParams.get('projectFolder')
              const typeParam = url.searchParams.get('engineType')
              const profileInput = {
                projectFolder: folderParam !== null ? folderParam : (activeProfile?.projectFolder || ''),
                engineType: typeParam !== null ? typeParam : (activeProfile?.engineType || 'auto'),
              }
              sendJson(res, 200, {
                ok: true,
                engineInfo: resolveProfileEngine(profileInput),
              })
              return
            }

            if (method === 'POST' && subPath === 'toggle') {
              const body = await readJsonBody(req)
              const engineKey = cleanString(body?.engineKey).toLowerCase() as SupportedEngineKey
              if (!SUPPORTED_ENGINE_KEYS.includes(engineKey)) {
                sendJson(res, 400, { ok: false, error: `不支持的游戏引擎：${String(body?.engineKey || '')}` })
                return
              }
              const enabled = Boolean(body?.enabled)
              const result = await setEngineMcpEnabled(engineKey, enabled)
              sendJson(res, 200, result)
              return
            }

            if (method === 'POST' && subPath === 'probe') {
              const body = await readJsonBody(req)
              const engineKey = cleanString(body?.engineKey).toLowerCase() as SupportedEngineKey
              if (!SUPPORTED_ENGINE_KEYS.includes(engineKey)) {
                sendJson(res, 400, { ok: false, error: `不支持的游戏引擎：${String(body?.engineKey || '')}` })
                return
              }
              const result = await probeEngineMcp(engineKey)
              sendJson(res, 200, result)
              return
            }

            sendJson(res, 404, { ok: false, error: `Unknown engines endpoint: ${subPath}` })
          } catch (err: any) {
            sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) })
          }
        },
      })
    }, 'xiahua-game-engines: http api')
  })
}
