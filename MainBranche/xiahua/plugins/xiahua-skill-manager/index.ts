/**
 * 虾滑 V2 原生技能管理插件 — Node 宿主半边。
 *
 * 职责：
 * 1. 双目录分层扫描：只读内置技能目录 `MainBranche/xiahua/skills/` + 可写用户技能目录 `$DSH_HOME/xiahua-skills/`；
 * 2. 独立状态持久化：在 `$DSH_HOME/xiahua-skills-state.json` 原子保存每个技能的 `enabled` 与 `modelInvocable`；
 * 3. 注册自定义 Skill Provider (`xiahua-skills`) 到 DeepSeek Harness `ctx.skills`，仅上报已启用且校验通过的技能；
 * 4. 零重启热生效：任何启停、触发方式切换、导入、新建、编辑、删除操作都会立刻调用 `control.invalidate()`
 *    并广播 `plugin-manager/changed`，使模型 `skill` 工具目录与聊天框 `/` 补全即时刷新；
 * 5. 注册受鉴权的 `/xiahua/skills/*` HTTP 管理接口供客户端左侧边栏「技能」页调用。
 */
import { spawn } from 'node:child_process'
import {
  cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync,
  renameSync, rmSync, writeFileSync,
} from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ensureXiaHuaDataDirs, resolveXiaHuaPaths } from '../../scripts/xiahua-paths.ts'
import {
  parseSkillMarkdown,
  shouldIgnoreEntryName,
  SKILL_NAME_RE,
  validateSkillDirectory,
  type SkillValidationResult,
} from './validator.ts'
import { extractZipBufferSafely, resolveExtractedSkillRoot } from './zip-importer.ts'

export const name = 'xiahua-skill-manager'
export const inject = ['skills']

const PROVIDER_NAME = 'xiahua-skills'
const MAX_UPLOAD_BODY_BYTES = 45 * 1024 * 1024 // ~30MB zip base64

type SkillOrigin = 'builtin' | 'user'
type SkillStatus = 'enabled' | 'disabled' | 'warning' | 'invalid'

interface SkillStateRecord {
  enabled: boolean
  modelInvocable: boolean
  updatedAt: string
}

interface SkillStateDocument {
  version: 1
  skills: Record<string, SkillStateRecord>
}

export interface ManagedSkillEntry {
  id: string
  name: string
  folderName: string
  description: string
  whenToUse: string
  version: string
  author: string
  tags: string[]
  origin: SkillOrigin
  readonly: boolean
  dirPath: string
  skillFilePath: string
  enabled: boolean
  modelInvocable: boolean
  status: SkillStatus
  valid: boolean
  issues: string[]
  warnings: string[]
  missingEnv: string[]
  missingBins: string[]
  osSupported: boolean
  fileCount: number
  files: string[]
  overriddenByUser?: boolean
}

function resolveBuiltinSkillsDir(): string {
  const here = dirname(fileURLToPath(import.meta.url))
  return resolve(here, '..', '..', 'skills')
}

function loadStateDocument(stateFilePath: string): SkillStateDocument {
  try {
    if (existsSync(stateFilePath)) {
      const parsed = JSON.parse(readFileSync(stateFilePath, 'utf8'))
      if (parsed && typeof parsed === 'object' && parsed.skills && typeof parsed.skills === 'object') {
        const cleaned: Record<string, SkillStateRecord> = {}
        for (const [key, val] of Object.entries(parsed.skills as Record<string, any>)) {
          if (!key || typeof val !== 'object' || val === null) continue
          cleaned[key] = {
            enabled: val.enabled !== false,
            modelInvocable: val.modelInvocable !== false,
            updatedAt: typeof val.updatedAt === 'string' ? val.updatedAt : new Date().toISOString(),
          }
        }
        return { version: 1, skills: cleaned }
      }
    }
  } catch {
    // Corrupted local state falls back to clean defaults
  }
  return { version: 1, skills: {} }
}

function saveStateDocument(stateFilePath: string, doc: SkillStateDocument): void {
  const dir = dirname(stateFilePath)
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  const tmpPath = `${stateFilePath}.${process.pid}.tmp`
  writeFileSync(tmpPath, `${JSON.stringify(doc, null, 2)}\n`, 'utf8')
  renameSync(tmpPath, stateFilePath)
}

function buildEntryFromDir(
  dirPath: string,
  folderName: string,
  origin: SkillOrigin,
  stateDoc: SkillStateDocument,
): ManagedSkillEntry {
  const validation: SkillValidationResult = validateSkillDirectory(dirPath)
  const manifest = validation.manifest
  const skillName = manifest?.name || folderName
  const id = `${origin}:${folderName}`
  const stateKey = manifest?.name || id
  const persisted = stateDoc.skills[stateKey] ?? stateDoc.skills[id]

  const defaultModelInvocable = manifest ? !manifest.disableModelInvocation : true
  const enabled = persisted ? persisted.enabled : true
  const modelInvocable = persisted ? persisted.modelInvocable : defaultModelInvocable

  let status: SkillStatus = 'enabled'
  if (!validation.valid) {
    status = 'invalid'
  } else if (!enabled) {
    status = 'disabled'
  } else if (validation.warnings.length > 0) {
    status = 'warning'
  }

  return {
    id,
    name: skillName,
    folderName,
    description: manifest?.description || '',
    whenToUse: manifest?.whenToUse || '',
    version: manifest?.version || '',
    author: manifest?.author || '',
    tags: manifest?.tags || [],
    origin,
    readonly: origin === 'builtin',
    dirPath,
    skillFilePath: join(dirPath, 'SKILL.md'),
    enabled,
    modelInvocable,
    status,
    valid: validation.valid,
    issues: validation.issues,
    warnings: validation.warnings,
    missingEnv: validation.missingEnv,
    missingBins: validation.missingBins,
    osSupported: validation.osSupported,
    fileCount: validation.files.length,
    files: validation.files,
  }
}

function scanSingleRoot(rootDir: string, origin: SkillOrigin, stateDoc: SkillStateDocument): ManagedSkillEntry[] {
  if (!existsSync(rootDir)) return []
  const list: ManagedSkillEntry[] = []
  let entries: any[] = []
  try {
    entries = readdirSync(rootDir, { withFileTypes: true })
  } catch {
    return []
  }

  for (const dirent of entries) {
    if (!dirent.isDirectory()) continue
    if (shouldIgnoreEntryName(dirent.name) || dirent.name.startsWith('.')) continue
    const skillDir = join(rootDir, dirent.name)
    list.push(buildEntryFromDir(skillDir, dirent.name, origin, stateDoc))
  }
  return list
}

function openDirectoryInOS(targetDir: string): void {
  if (!existsSync(targetDir)) {
    mkdirSync(targetDir, { recursive: true })
  }
  if (process.platform === 'win32') {
    const child = spawn('explorer.exe', [targetDir], { detached: true, stdio: 'ignore', windowsHide: true })
    child.unref()
    return
  }
  const cmd = process.platform === 'darwin' ? 'open' : 'xdg-open'
  const child = spawn(cmd, [targetDir], { detached: true, stdio: 'ignore' })
  child.unref()
}

async function readJsonBody(req: any, maxBytes = 2 * 1024 * 1024): Promise<any> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buf.length
    if (total > maxBytes) {
      throw new Error(`请求体积超过上限（${(maxBytes / 1024 / 1024).toFixed(0)} MB）`)
    }
    chunks.push(buf)
  }
  const text = Buffer.concat(chunks, total).toString('utf8').trim()
  if (!text) return {}
  return JSON.parse(text)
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

function buildDefaultSkillTemplate(skillName: string, description: string, modelInvocable: boolean): string {
  const lines = [
    '---',
    `name: ${skillName}`,
    `description: ${description}`,
  ]
  if (!modelInvocable) {
    lines.push('disable-model-invocation: true')
  }
  lines.push(
    '---',
    '',
    `# ${skillName}`,
    '',
    '## 适用场景',
    `- ${description}`,
    '',
    '## 执行步骤',
    '1. 先确认目标数据与上下文，再执行具体检查或修改。',
    '2. 输出简洁直接的中文结论，所有数值必须来自工具实际返回。',
    '',
  )
  return lines.join('\n')
}

export function apply(ctx: any): void {
  const xiahuaPaths = ensureXiaHuaDataDirs(resolveXiaHuaPaths())
  const dataDir = xiahuaPaths.dataDir
  const builtinSkillsDir = resolveBuiltinSkillsDir()
  const userSkillsDir = xiahuaPaths.userSkillsDir
  const stateFilePath = xiahuaPaths.skillsStateFile

  if (!existsSync(userSkillsDir)) {
    mkdirSync(userSkillsDir, { recursive: true })
  }

  let stateDoc: SkillStateDocument = loadStateDocument(stateFilePath)
  if (!existsSync(stateFilePath)) {
    try { saveStateDocument(stateFilePath, stateDoc) } catch { /* ignore */ }
  }

  let providerControl: { invalidate: () => void } | null = null

  const scanAllSkills = (): ManagedSkillEntry[] => {
    const userSkills = scanSingleRoot(userSkillsDir, 'user', stateDoc)
    const builtinSkills = scanSingleRoot(builtinSkillsDir, 'builtin', stateDoc)

    const activeUserNames = new Set(
      userSkills.filter((s) => s.valid && s.enabled).map((s) => s.name),
    )
    for (const b of builtinSkills) {
      if (b.valid && activeUserNames.has(b.name)) {
        b.overriddenByUser = true
      }
    }

    const merged = [...userSkills, ...builtinSkills]
    merged.sort((a, b) => {
      if (a.origin !== b.origin) return a.origin === 'user' ? -1 : 1
      return a.name.localeCompare(b.name, 'zh-CN')
    })
    return merged
  }

  const persistState = (next: SkillStateDocument): void => {
    saveStateDocument(stateFilePath, next)
    stateDoc = next
  }

  const notifySkillsChanged = (): void => {
    try {
      providerControl?.invalidate()
    } catch {
      // ignore if provider already disposed
    }
    try {
      // 触发 DSH 原生广播，使浏览器 ui-skill 立即清空 '/' 补全缓存，零重启生效
      ctx.emit('plugin-manager/changed', { reason: 'toggle' })
    } catch {
      // ignore
    }
  }

  const findSkillById = (id: string): ManagedSkillEntry | undefined => {
    const all = scanAllSkills()
    return all.find((item) => item.id === id) || all.find((item) => item.name === id)
  }

  const stateKeyOf = (entry: ManagedSkillEntry): string => {
    return entry.valid && entry.name ? entry.name : entry.id
  }

  const buildSnapshot = async () => {
    const skills = scanAllSkills()
    let nativeSkills: Array<{ name: string; description: string; provider: string }> = []
    try {
      const hostCatalog = await ctx.skills.list({})
      nativeSkills = (hostCatalog || [])
        .filter((s: any) => s.provider !== PROVIDER_NAME)
        .map((s: any) => ({
          name: s.name,
          description: s.description || '',
          provider: s.provider || 'system',
        }))
    } catch {
      // ignore
    }

    const summary = {
      total: skills.length,
      enabled: skills.filter((s) => s.status === 'enabled' || s.status === 'warning').length,
      disabled: skills.filter((s) => s.status === 'disabled').length,
      warning: skills.filter((s) => s.status === 'warning' || s.status === 'invalid').length,
      invalid: skills.filter((s) => s.status === 'invalid').length,
      builtin: skills.filter((s) => s.origin === 'builtin').length,
      user: skills.filter((s) => s.origin === 'user').length,
    }

    return {
      ok: true,
      builtinSkillsDir,
      userSkillsDir,
      stateFilePath,
      summary,
      skills,
      nativeSkills,
    }
  }

  // 1. 注册自定义 Skill Provider 到 DeepSeek Harness `ctx.skills`
  ctx.effect(() => ctx.skills.registerProvider((control: any) => {
    providerControl = control
    return {
      name: PROVIDER_NAME,
      async list(options: any) {
        if (options?.signal?.aborted) return []
        const all = scanAllSkills()
        const candidates: any[] = []
        for (const item of all) {
          // 仅暴露已启用且格式与安全校验通过的技能
          if (!item.valid || !item.enabled) continue
          candidates.push({
            name: item.name,
            description: item.description,
            ...(item.whenToUse ? { whenToUse: item.whenToUse } : {}),
            path: item.skillFilePath,
            invocation: {
              modelInvocable: item.modelInvocable,
              userInvocable: true,
            },
            source: item.origin === 'user' ? 'user-dsh' : 'custom',
            provider: PROVIDER_NAME,
            resourceBase: { kind: 'directory', path: item.dirPath },
            rank: item.origin === 'user' ? 280 : 320,
            locator: {
              id: item.id,
              name: item.name,
              dirPath: item.dirPath,
              skillFilePath: item.skillFilePath,
              origin: item.origin,
            },
            metadata: {
              origin: item.origin,
              version: item.version || undefined,
              tags: item.tags,
            },
          })
        }
        return candidates
      },
      async get(candidate: any, options: any) {
        if (options?.signal?.aborted) return undefined
        const locator = candidate?.locator
        if (!locator?.skillFilePath || !existsSync(locator.skillFilePath)) return undefined
        const liveEntry = findSkillById(locator.id)
        if (!liveEntry || !liveEntry.valid || !liveEntry.enabled) return undefined
        try {
          const raw = readFileSync(locator.skillFilePath, 'utf8')
          const parsed = parseSkillMarkdown(raw)
          return {
            name: liveEntry.name,
            description: liveEntry.description,
            ...(liveEntry.whenToUse ? { whenToUse: liveEntry.whenToUse } : {}),
            path: liveEntry.skillFilePath,
            invocation: {
              modelInvocable: liveEntry.modelInvocable,
              userInvocable: true,
            },
            source: liveEntry.origin === 'user' ? 'user-dsh' : 'custom',
            provider: PROVIDER_NAME,
            resourceBase: { kind: 'directory', path: liveEntry.dirPath },
            content: parsed.body,
            metadata: parsed.manifest.raw,
          }
        } catch {
          return undefined
        }
      },
    }
  }), 'xiahua-skill-manager: skill provider')

  // 2. 暴露宿主服务给其他虾滑插件读取与热刷新
  ctx.provide('xiahuaSkillManager', {
    builtinSkillsDir,
    userSkillsDir,
    stateFilePath,
    listSkills: scanAllSkills,
    invalidate: notifySkillsChanged,
    refresh: () => {
      stateDoc = loadStateDocument(stateFilePath)
      notifySkillsChanged()
    },
    markImported: (skillName: string, modelInvocable = true) => {
      if (!skillName) return
      persistState({
        version: 1,
        skills: {
          ...stateDoc.skills,
          [skillName]: {
            enabled: true,
            modelInvocable,
            updatedAt: new Date().toISOString(),
          },
        },
      })
      notifySkillsChanged()
    },
  })

  // 3. 注册受鉴权的 HTTP 管理接口 /xiahua/skills/*
  const handleApi = async (req: any, res: any) => {
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      const subPath = url.pathname.replace(/^\/xiahua\/skills\/?/, '').replace(/\/+$/, '')
      const method = String(req.method || 'GET').toUpperCase()

      if (method === 'GET' && subPath === '') {
        sendJson(res, 200, await buildSnapshot())
        return
      }

      if (method === 'GET' && subPath === 'detail') {
        const id = (url.searchParams.get('id') || '').trim()
        if (!id) {
          sendJson(res, 400, { ok: false, error: '缺少技能 id 参数' })
          return
        }
        const entry = findSkillById(id)
        if (!entry) {
          sendJson(res, 404, { ok: false, error: `未找到技能：${id}` })
          return
        }
        const rawContent = existsSync(entry.skillFilePath)
          ? readFileSync(entry.skillFilePath, 'utf8')
          : ''
        sendJson(res, 200, {
          ok: true,
          skill: entry,
          content: rawContent,
        })
        return
      }

      if (method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'Method Not Allowed' })
        return
      }

      const maxBytes = subPath === 'import-zip' ? MAX_UPLOAD_BODY_BYTES : 2 * 1024 * 1024
      const body = await readJsonBody(req, maxBytes)

      if (subPath === 'refresh') {
        stateDoc = loadStateDocument(stateFilePath)
        notifySkillsChanged()
        sendJson(res, 200, await buildSnapshot())
        return
      }

      if (subPath === 'toggle') {
        const id = String(body?.id || '').trim()
        const entry = findSkillById(id)
        if (!entry) {
          sendJson(res, 404, { ok: false, error: '目标技能不存在' })
          return
        }
        const nextEnabled = Boolean(body?.enabled)
        const key = stateKeyOf(entry)
        persistState({
          version: 1,
          skills: {
            ...stateDoc.skills,
            [key]: {
              enabled: nextEnabled,
              modelInvocable: entry.modelInvocable,
              updatedAt: new Date().toISOString(),
            },
          },
        })
        notifySkillsChanged()
        sendJson(res, 200, await buildSnapshot())
        return
      }

      if (subPath === 'invocation') {
        const id = String(body?.id || '').trim()
        const entry = findSkillById(id)
        if (!entry) {
          sendJson(res, 404, { ok: false, error: '目标技能不存在' })
          return
        }
        const nextModelInvocable = Boolean(body?.modelInvocable)
        const key = stateKeyOf(entry)
        persistState({
          version: 1,
          skills: {
            ...stateDoc.skills,
            [key]: {
              enabled: entry.enabled,
              modelInvocable: nextModelInvocable,
              updatedAt: new Date().toISOString(),
            },
          },
        })
        notifySkillsChanged()
        sendJson(res, 200, await buildSnapshot())
        return
      }

      if (subPath === 'create') {
        const skillName = String(body?.name || '').trim()
        const description = String(body?.description || '').trim()
        const modelInvocable = body?.modelInvocable !== false
        const customContent = typeof body?.content === 'string' && body.content.trim()
          ? body.content
          : ''

        if (!SKILL_NAME_RE.test(skillName)) {
          sendJson(res, 400, {
            ok: false,
            error: '技能标识仅允许小写英文字母、数字和连字符（例如：balance-check）',
          })
          return
        }
        if (!description && !customContent) {
          sendJson(res, 400, { ok: false, error: '请填写技能简介（description）' })
          return
        }

        const targetDir = join(userSkillsDir, skillName)
        if (existsSync(targetDir)) {
          sendJson(res, 409, { ok: false, error: `用户技能目录已存在同名技能「${skillName}」` })
          return
        }

        const finalContent = customContent || buildDefaultSkillTemplate(skillName, description, modelInvocable)
        mkdirSync(targetDir, { recursive: true })
        writeFileSync(join(targetDir, 'SKILL.md'), finalContent, 'utf8')

        const check = validateSkillDirectory(targetDir)
        if (!check.valid) {
          rmSync(targetDir, { recursive: true, force: true })
          sendJson(res, 400, { ok: false, error: `技能校验未通过：${check.issues.join('；')}` })
          return
        }

        persistState({
          version: 1,
          skills: {
            ...stateDoc.skills,
            [check.manifest?.name || skillName]: {
              enabled: true,
              modelInvocable,
              updatedAt: new Date().toISOString(),
            },
          },
        })
        notifySkillsChanged()
        sendJson(res, 200, {
          ...(await buildSnapshot()),
          createdId: `user:${skillName}`,
        })
        return
      }

      if (subPath === 'save') {
        const id = String(body?.id || '').trim()
        const nextContent = typeof body?.content === 'string' ? body.content : ''
        const entry = findSkillById(id)
        if (!entry) {
          sendJson(res, 404, { ok: false, error: '目标技能不存在' })
          return
        }
        if (entry.readonly) {
          sendJson(res, 403, { ok: false, error: '内置技能为只读保护，不可直接编辑；如需定制可新建用户技能' })
          return
        }
        if (!nextContent.trim()) {
          sendJson(res, 400, { ok: false, error: 'SKILL.md 内容不能为空' })
          return
        }

        const prevContent = existsSync(entry.skillFilePath)
          ? readFileSync(entry.skillFilePath, 'utf8')
          : ''

        // 原子写入并在写入后校验，若格式严重损坏则回滚并告知原因
        const tmpFile = `${entry.skillFilePath}.${process.pid}.tmp`
        writeFileSync(tmpFile, nextContent, 'utf8')
        renameSync(tmpFile, entry.skillFilePath)

        const check = validateSkillDirectory(entry.dirPath)
        if (!check.valid) {
          writeFileSync(entry.skillFilePath, prevContent, 'utf8')
          sendJson(res, 400, {
            ok: false,
            error: `保存被拦截，SKILL.md 校验未通过：${check.issues.join('；')}`,
          })
          return
        }

        const newName = check.manifest?.name || entry.name
        if (newName !== entry.name && stateDoc.skills[entry.name]) {
          const nextSkills = { ...stateDoc.skills }
          nextSkills[newName] = { ...nextSkills[entry.name], updatedAt: new Date().toISOString() }
          delete nextSkills[entry.name]
          persistState({ version: 1, skills: nextSkills })
        }

        notifySkillsChanged()
        sendJson(res, 200, {
          ...(await buildSnapshot()),
          savedId: entry.id,
        })
        return
      }

      if (subPath === 'import-zip') {
        const dataBase64 = typeof body?.dataBase64 === 'string' ? body.dataBase64 : ''
        const overwrite = body?.overwrite === true
        if (!dataBase64) {
          sendJson(res, 400, { ok: false, error: '未收到有效的 ZIP 文件数据' })
          return
        }

        let zipBuffer: Buffer
        try {
          zipBuffer = Buffer.from(dataBase64, 'base64')
        } catch {
          sendJson(res, 400, { ok: false, error: 'ZIP Base64 编码无效' })
          return
        }

        const tempDir = mkdtempSync(join(dataDir, 'xiahua-skill-import-'))
        try {
          extractZipBufferSafely(zipBuffer, tempDir)
          const skillRoot = resolveExtractedSkillRoot(tempDir)
          const check = validateSkillDirectory(skillRoot)
          if (!check.valid || !check.manifest?.name) {
            sendJson(res, 400, {
              ok: false,
              error: `技能包安全/格式校验失败：${check.issues.join('；')}`,
              issues: check.issues,
            })
            return
          }

          const skillName = check.manifest.name
          const targetDir = join(userSkillsDir, skillName)
          if (existsSync(targetDir)) {
            if (!overwrite) {
              sendJson(res, 409, {
                ok: false,
                code: 'ALREADY_EXISTS',
                skillName,
                error: `已存在同名用户技能「${skillName}」，确认覆盖后再导入`,
              })
              return
            }
            rmSync(targetDir, { recursive: true, force: true })
          }

          cpSync(skillRoot, targetDir, {
            recursive: true,
            filter: (src) => !shouldIgnoreEntryName(src.split(/[\\/]/).pop() || ''),
          })

          const modelInvocable = !check.manifest.disableModelInvocation
          persistState({
            version: 1,
            skills: {
              ...stateDoc.skills,
              [skillName]: {
                enabled: true,
                modelInvocable,
                updatedAt: new Date().toISOString(),
              },
            },
          })

          notifySkillsChanged()
          sendJson(res, 200, {
            ...(await buildSnapshot()),
            importedId: `user:${skillName}`,
            importedName: skillName,
            warnings: check.warnings,
          })
          return
        } finally {
          try { rmSync(tempDir, { recursive: true, force: true }) } catch { /* ignore */ }
        }
      }

      if (subPath === 'delete') {
        const id = String(body?.id || '').trim()
        const entry = findSkillById(id)
        if (!entry) {
          sendJson(res, 404, { ok: false, error: '目标技能不存在' })
          return
        }
        if (entry.readonly) {
          sendJson(res, 403, { ok: false, error: '内置技能不可删除，可通过开关停用' })
          return
        }

        const resolvedUserRoot = resolve(userSkillsDir)
        const userRootPrefix = resolvedUserRoot.endsWith(sep) ? resolvedUserRoot : `${resolvedUserRoot}${sep}`
        const resolvedTarget = resolve(entry.dirPath)
        if (!resolvedTarget.startsWith(userRootPrefix)) {
          sendJson(res, 403, { ok: false, error: '拒绝删除用户技能目录之外的路径' })
          return
        }

        rmSync(resolvedTarget, { recursive: true, force: true })
        const nextSkills = { ...stateDoc.skills }
        delete nextSkills[stateKeyOf(entry)]
        delete nextSkills[entry.id]
        persistState({ version: 1, skills: nextSkills })

        notifySkillsChanged()
        sendJson(res, 200, await buildSnapshot())
        return
      }

      if (subPath === 'open-dir') {
        const scope = String(body?.scope || 'user')
        let targetDir = userSkillsDir
        if (scope === 'builtin') {
          targetDir = builtinSkillsDir
        } else if (scope === 'skill' && body?.id) {
          const entry = findSkillById(String(body.id))
          if (entry) targetDir = entry.dirPath
        }
        openDirectoryInOS(targetDir)
        sendJson(res, 200, { ok: true, openedPath: targetDir })
        return
      }

      sendJson(res, 404, { ok: false, error: `未知技能管理接口：${subPath}` })
    } catch (err: any) {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  }

  ctx.inject(['webServer'], (webCtx: any) => {
    webCtx.effect(
      () => webCtx.webServer.register({
        kind: 'prefix',
        path: '/xiahua/skills',
        auth: 'required',
        handler: handleApi,
      }),
      'xiahua-skill-manager: http api',
    )
  })
}
