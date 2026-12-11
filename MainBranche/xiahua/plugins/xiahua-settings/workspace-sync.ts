/**
 * 虾滑 V2 分支环境（Profile）<-> DeepSeek Harness 工作区（Workspace）宿主侧对账与保护模块。
 *
 * 职责：
 * 1. 注入 `workspaceRegistry` 与 `workspaceController`，按 `xiahua-settings` 中的分支环境列表实时对账：
 *    - 优先取有效 `projectFolder`，否则回退取有效 `excelFolder`；
 *    - 自动创建/复用对应 Workspace，并将左侧显示标题强制同步为 `profile.name`；
 *    - 按设置页环境顺序调用 `workspaceRegistry.insertBefore` 将全部受管分支工作区置顶；
 *    - 一旦存在至少 1 个有效受管分支工作区，自动移除启动残留的内部 `MainBranche/deepseek-harness` 默认工作区注册（保留历史会话）；
 *    - 当用户在设置页删除环境或清空目录时，内部安全解除该工作区绑定。
 * 2. 后端硬拦截：拦截非 `xiahua-settings` 内部发起的 `workspaceRegistry.delete`、`workspaceController.delete`
 *    与 `workspaceController.rename`，防止受管分支工作区被误删或名称脱节。
 */
import { existsSync, realpathSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export interface ManagedProfileLike {
  id: string
  name: string
  excelFolder: string
  projectFolder: string
}

export interface ManagedSettingsLike {
  activeProfileId: string
  profiles: ManagedProfileLike[]
  workspaceMap?: Record<string, string>
}

export interface ManagedWorkspacesSnapshot {
  profileToWorkspace: Record<string, string>
  workspaceToProfile: Record<string, string>
  managedWorkspaceIds: string[]
}

export interface BranchWorkspaceSyncOptions {
  getSettings: () => ManagedSettingsLike
  persistWorkspaceMap: (workspaceMap: Record<string, string>) => void
  onChanged?: (snapshot: ManagedWorkspacesSnapshot) => void
}

const DELETE_REFUSAL_MESSAGE = '该分支工作区由「设置 -> 游戏项目」受管，不可直接删除'
const RENAME_REFUSAL_MESSAGE = '该分支工作区由「设置 -> 游戏项目」受管，请在「设置 -> 游戏项目」中修改环境名称'

function dirExists(dirPath: string): boolean {
  if (!dirPath) return false
  try {
    return existsSync(dirPath) && statSync(dirPath).isDirectory()
  } catch {
    return false
  }
}

function canonicalPathKey(rawPath: string): string {
  const cleaned = String(rawPath || '').trim()
  if (!cleaned) return ''
  let resolved = resolve(cleaned)
  try {
    resolved = realpathSync(resolved)
  } catch {
    // 目录不存在或权限受限时退回 resolve 路径
  }
  const normalized = resolved.replace(/\\/g, '/').replace(/\/+$/, '')
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized
}

function resolveInternalDshKey(): string {
  const here = dirname(fileURLToPath(import.meta.url))
  const dshDir = resolve(here, '..', '..', '..', 'deepseek-harness')
  return canonicalPathKey(dshDir)
}

export function resolveProfileWorkspaceDir(profile: ManagedProfileLike): string {
  const projectFolder = String(profile?.projectFolder || '').trim()
  if (dirExists(projectFolder)) return resolve(projectFolder)
  const excelFolder = String(profile?.excelFolder || '').trim()
  if (dirExists(excelFolder)) return resolve(excelFolder)
  return ''
}

function recordMapsEqual(a: Record<string, string>, b: Record<string, string>): boolean {
  const keysA = Object.keys(a)
  const keysB = Object.keys(b)
  if (keysA.length !== keysB.length) return false
  return keysA.every((k) => a[k] === b[k])
}

export function createBranchWorkspaceSync(ctx: any, options: BranchWorkspaceSyncOptions) {
  const internalDshKey = resolveInternalDshKey()

  // 当前已确认的受管映射（初始化时先载入上次持久化的 workspaceMap，避免启动空窗期误删）
  let profileToWorkspace: Record<string, string> = { ...(options.getSettings()?.workspaceMap || {}) }
  let workspaceToProfile: Record<string, string> = {}
  const rebuildReverse = (activeProfileId: string) => {
    const rev: Record<string, string> = {}
    for (const [pid, wid] of Object.entries(profileToWorkspace)) {
      if (!wid) continue
      if (!rev[wid] || pid === activeProfileId) {
        rev[wid] = pid
      }
    }
    workspaceToProfile = rev
  }
  rebuildReverse(options.getSettings()?.activeProfileId || '')

  let registryRef: any = null
  let rawRegistryDelete: ((id: string) => Promise<boolean>) | null = null
  const allowedInternalDeleteIds = new Set<string>()
  let reconcileTail: Promise<ManagedWorkspacesSnapshot> = Promise.resolve({
    profileToWorkspace: { ...profileToWorkspace },
    workspaceToProfile: { ...workspaceToProfile },
    managedWorkspaceIds: Object.keys(workspaceToProfile),
  })

  const getManagedWorkspaces = (): ManagedWorkspacesSnapshot => ({
    profileToWorkspace: { ...profileToWorkspace },
    workspaceToProfile: { ...workspaceToProfile },
    managedWorkspaceIds: Object.keys(workspaceToProfile),
  })

  const isManagedWorkspace = (workspaceId: unknown): boolean => {
    const id = String(workspaceId || '').trim()
    return Boolean(id && Object.prototype.hasOwnProperty.call(workspaceToProfile, id))
  }

  const internalDeleteWorkspace = async (registry: any, workspaceId: string): Promise<boolean> => {
    if (!registry || !workspaceId) return false
    allowedInternalDeleteIds.add(workspaceId)
    try {
      if (rawRegistryDelete) {
        return await rawRegistryDelete.call(registry, workspaceId)
      }
      return await registry.delete(workspaceId)
    } finally {
      allowedInternalDeleteIds.delete(workspaceId)
    }
  }

  const runReconcile = async (settings: ManagedSettingsLike): Promise<ManagedWorkspacesSnapshot> => {
    const registry = registryRef
    if (!registry || typeof registry.create !== 'function' || typeof registry.list !== 'function') {
      return getManagedWorkspaces()
    }

    const profiles = Array.isArray(settings?.profiles) ? settings.profiles : []
    const activeProfileId = String(settings?.activeProfileId || '')
    const prevPersistedMap = { ...(settings?.workspaceMap || {}), ...profileToWorkspace }
    const nextProfileToWs: Record<string, string> = {}
    const orderedManagedWsIds: string[] = []
    const titleOwnerByWsId = new Map<string, { profileId: string; title: string }>()

    // 1. 按环境列表自动创建/复用工作区，并同步标题
    for (const profile of profiles) {
      const targetDir = resolveProfileWorkspaceDir(profile)
      if (!targetDir) continue
      try {
        const ws = await registry.create(targetDir, profile.name)
        if (!ws || !ws.id) continue
        const wsId = String(ws.id)
        nextProfileToWs[profile.id] = wsId
        if (!orderedManagedWsIds.includes(wsId)) {
          orderedManagedWsIds.push(wsId)
        }
        const existingOwner = titleOwnerByWsId.get(wsId)
        if (!existingOwner || profile.id === activeProfileId) {
          titleOwnerByWsId.set(wsId, { profileId: profile.id, title: profile.name })
        }
      } catch (err) {
        ctx.logger?.warn?.(`[xiahua-settings] 同步分支工作区「${profile.name}」(${targetDir}) 失败: ${String(err)}`)
      }
    }

    for (const [wsId, owner] of titleOwnerByWsId.entries()) {
      try {
        const ws = typeof registry.get === 'function'
          ? registry.get(wsId)
          : registry.list().find((item: any) => String(item.id) === wsId)
        if (ws && ws.title !== owner.title && typeof ws.setTitle === 'function') {
          await ws.setTitle(owner.title)
        }
      } catch (err) {
        ctx.logger?.warn?.(`[xiahua-settings] 同步分支工作区标题「${owner.title}」失败: ${String(err)}`)
      }
    }

    const nextManagedSet = new Set(orderedManagedWsIds)

    // 2. 清理已被删除环境或清空目录所遗留的旧受管工作区（仅内部解除绑定，不删会话日志）
    const prevWsIds = new Set(Object.values(prevPersistedMap).filter(Boolean))
    for (const oldWsId of prevWsIds) {
      if (nextManagedSet.has(oldWsId)) continue
      try {
        const exists = typeof registry.get === 'function'
          ? Boolean(registry.get(oldWsId))
          : registry.list().some((item: any) => String(item.id) === oldWsId)
        if (exists) {
          await internalDeleteWorkspace(registry, oldWsId)
        }
      } catch (err) {
        ctx.logger?.warn?.(`[xiahua-settings] 解除旧分支工作区(${oldWsId}) 失败: ${String(err)}`)
      }
    }

    // 3. 更新内存受管集合，并按环境顺序将受管工作区置顶
    const mapChanged = !recordMapsEqual(profileToWorkspace, nextProfileToWs)
      || !recordMapsEqual(settings?.workspaceMap || {}, nextProfileToWs)

    profileToWorkspace = nextProfileToWs
    rebuildReverse(activeProfileId)

    if (typeof registry.insertBefore === 'function' && orderedManagedWsIds.length > 0) {
      for (let i = 0; i < orderedManagedWsIds.length; i++) {
        const wsId = orderedManagedWsIds[i]
        try {
          const currentIds = registry.list().map((item: any) => String(item.id))
          if (currentIds[i] === wsId) continue
          const anchor = currentIds[i]
          if (anchor && currentIds.includes(wsId)) {
            await registry.insertBefore(wsId, anchor)
          }
        } catch (err) {
          ctx.logger?.warn?.(`[xiahua-settings] 置顶分支工作区(${wsId}) 失败: ${String(err)}`)
        }
      }
    }

    // 4. 一旦存在至少 1 个有效受管分支工作区，清理残留的内部 MainBranche/deepseek-harness 默认工作区
    if (orderedManagedWsIds.length > 0 && internalDshKey) {
      try {
        const leftovers = registry.list().filter((item: any) => {
          const id = String(item?.id || '')
          if (!id || nextManagedSet.has(id)) return false
          return canonicalPathKey(item?.path || '') === internalDshKey
        })
        for (const leftover of leftovers) {
          await internalDeleteWorkspace(registry, String(leftover.id))
        }
      } catch (err) {
        ctx.logger?.warn?.(`[xiahua-settings] 清理内部 deepseek-harness 工作区失败: ${String(err)}`)
      }
    }

    if (mapChanged) {
      try {
        options.persistWorkspaceMap({ ...profileToWorkspace })
      } catch (err) {
        ctx.logger?.warn?.(`[xiahua-settings] 持久化 workspaceMap 失败: ${String(err)}`)
      }
    }

    const snap = getManagedWorkspaces()
    options.onChanged?.(snap)
    return snap
  }

  const reconcile = (settings?: ManagedSettingsLike): Promise<ManagedWorkspacesSnapshot> => {
    const run = () => runReconcile(settings || options.getSettings())
    reconcileTail = reconcileTail.then(run, run)
    return reconcileTail
  }

  // 注入 workspaceRegistry：挂接 delete 硬拦截并在就绪时首次对账
  ctx.inject(['workspaceRegistry'], (regCtx: any) => {
    regCtx.effect(() => {
      const registry = regCtx.workspaceRegistry
      registryRef = registry

      const origDelete = registry.delete
      rawRegistryDelete = origDelete

      const guardedDelete = function (this: any, id: string) {
        const targetId = String(id || '').trim()
        if (!allowedInternalDeleteIds.has(targetId) && isManagedWorkspace(targetId)) {
          return Promise.reject(new Error(DELETE_REFUSAL_MESSAGE))
        }
        return origDelete.call(this, id)
      }

      try {
        registry.delete = guardedDelete
      } catch (err) {
        regCtx.logger?.warn?.(`[xiahua-settings] 包装 workspaceRegistry.delete 失败: ${String(err)}`)
      }

      void reconcile(options.getSettings())

      return () => {
        try {
          if (registry.delete === guardedDelete) {
            registry.delete = origDelete
          }
        } catch { /* ignore */ }
        if (registryRef === registry) {
          registryRef = null
          rawRegistryDelete = null
        }
      }
    }, 'xiahua-settings: workspaceRegistry reconcile & guard')
  })

  // 注入 workspaceController：挂接 delete / rename RPC 硬拦截（同时覆盖控制器方法与内部 commands）
  ctx.inject(['workspaceController'], (ctrlCtx: any) => {
    ctrlCtx.effect(() => {
      const controller = ctrlCtx.workspaceController
      const commands = controller?.commands
      const restorers: Array<() => void> = []

      const patchMethod = (obj: any, methodName: 'delete' | 'rename', refusalMsg: string) => {
        if (!obj || typeof obj[methodName] !== 'function') return
        const orig = obj[methodName]
        const wrapped = function (this: any, request: any, ...rest: any[]) {
          const wid = String(request?.workspaceId || '').trim()
          if (!allowedInternalDeleteIds.has(wid) && isManagedWorkspace(wid)) {
            return Promise.reject(new Error(refusalMsg))
          }
          return orig.call(this, request, ...rest)
        }
        try {
          obj[methodName] = wrapped
          restorers.push(() => {
            try {
              if (obj[methodName] === wrapped) obj[methodName] = orig
            } catch { /* ignore */ }
          })
        } catch (err) {
          ctrlCtx.logger?.warn?.(`[xiahua-settings] 包装 workspaceController.${methodName} 失败: ${String(err)}`)
        }
      }

      patchMethod(controller, 'delete', DELETE_REFUSAL_MESSAGE)
      patchMethod(controller, 'rename', RENAME_REFUSAL_MESSAGE)
      if (commands && typeof commands === 'object') {
        patchMethod(commands, 'delete', DELETE_REFUSAL_MESSAGE)
        patchMethod(commands, 'rename', RENAME_REFUSAL_MESSAGE)
      }

      return () => {
        for (const restore of restorers.reverse()) restore()
      }
    }, 'xiahua-settings: workspaceController guard')
  })

  return {
    reconcile,
    getManagedWorkspaces,
    isManagedWorkspace,
  }
}
