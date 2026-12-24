/**
 * 虾滑 V2 三层可视化文件夹知识库与渐进式披露核心存储（XiaHuaKnowledgeStore）。
 *
 * 三层统一聚合为一棵虚拟目录树：
 * 1. `INDEX.md`           -> `<XIAHUA_DATA_DIR>/knowledge/INDEX.md`（常驻第 0 层总入口，可编辑）
 * 2. `personal/<relPath>` -> `<XIAHUA_DATA_DIR>/knowledge/<relPath>`（个人知识库，可读写）
 * 3. `project/<relPath>`  -> `<activeProfile.knowledgeFolder>/<relPath>`（当前分支环境挂载目录，切换分支自动切换）
 * 4. `builtin/<relPath>`  -> `MainBranche/xiahua/knowledge/<relPath>`（内置预置知识库，严格只读）
 *
 * 零污染铁律：
 * - 所有启停状态 (`kb-state.json`) 与标题分块缓存 (`chunks-cache.json`) 仅写入 `<XIAHUA_DATA_DIR>/knowledge/cache/`，
 *   绝不向用户游戏工程目录写入任何缓存或状态文件。
 */
import {
  cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync,
  renameSync, rmdirSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { basename, dirname, extname, join, posix as posixPath, relative, resolve, sep } from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { ensureXiaHuaDataDirs, resolveXiaHuaPaths } from '../../scripts/xiahua-paths.ts'
import { KnowledgeChunkIndex, type SearchHit } from './chunker.ts'
import {
  enforceLayer0Budget,
  estimateTokens,
  extractDocMeta,
  extractMarkdownLinks,
  extractMarkdownSlice,
  LAYER0_MAX_BYTES,
  LAYER0_MAX_LINES,
  normalizeLineEndings,
  parseMarkdownOutline,
  type MarkdownLinkRef,
  type OutlineHeading,
} from './markdown-utils.ts'

export type KnowledgeScope = 'personal' | 'project' | 'builtin'

export interface KnowledgeStateFile {
  version: 1
  disabledFolders: string[]
  disabledDocs: string[]
  writableProjects: string[]
  updatedAt: string
}

export interface KnowledgeDocEntry {
  kind: 'file'
  vpath: string
  scope: KnowledgeScope
  relPath: string
  name: string
  ext: string
  absPath: string
  readonly: boolean
  enabled: boolean
  selfEnabled: boolean
  inheritedDisabled: boolean
  title: string
  summary: string
  lineCount: number
  charCount: number
  byteCount: number
  estimatedTokens: number
  mtimeMs: number
  size: number
  headingCount: number
  topHeadings: string[]
}

export interface KnowledgeFolderNode {
  kind: 'folder'
  vpath: string // e.g. 'personal/战斗系统'
  scope: KnowledgeScope
  relPath: string
  name: string
  readonly: boolean
  enabled: boolean
  selfEnabled: boolean
  inheritedDisabled: boolean
  docCount: number
  enabledDocCount: number
  folders: KnowledgeFolderNode[]
  files: KnowledgeDocEntry[]
}

export interface KnowledgeIndexMeta {
  vpath: 'INDEX.md'
  absPath: string
  content: string
  lineCount: number
  charCount: number
  byteCount: number
  estimatedTokens: number
  maxLines: number
  maxBytes: number
  overBudget: boolean
  mtimeMs: number
}

export interface KnowledgeSnapshot {
  ok: true
  personalDir: string
  builtinDir: string
  cacheDir: string
  stateFilePath: string
  activeProfile: {
    id: string
    name: string
    knowledgeFolder: string
    knowledgeExists: boolean
    projectReadonly: boolean
    mountId: string
  }
  indexDoc: KnowledgeIndexMeta
  scopes: {
    personal: KnowledgeFolderNode
    project: KnowledgeFolderNode
    builtin: KnowledgeFolderNode
  }
  stats: {
    totalDocs: number
    enabledDocs: number
    disabledDocs: number
    personalDocs: number
    projectDocs: number
    builtinDocs: number
  }
}

const DOC_EXT_RE = /\.(md|markdown|txt)$/i
const IGNORED_DIRS = new Set([
  'cache', '.git', '.svn', '.hg', '.vscode', '.idea', 'node_modules',
  '.obsidian', '.trash', '__pycache__', 'dist', 'build', '.dsh-home',
])
const MAX_SCAN_DEPTH = 10
const MAX_DOCS_PER_SCOPE = 600
const TREE_MARKER_START = '<!-- XIAHUA_KB_TREE_START -->'
const TREE_MARKER_END = '<!-- XIAHUA_KB_TREE_END -->'

const DEFAULT_INDEX_CONTENT = `# 虾滑知识库总入口（INDEX）

> 本文件是唯一常驻第 0 层上下文的知识总导览（建议保持在 **120 行 / 3.5KB** 以内）。
> 请在此维护核心目录索引与关键查阅路径；详细规范、数值公式与长篇策划案请放入子文件夹，AI 会在需要时按大纲精准下钻读取。

## 使用约定

- 遇到工作台用法、通用配表规范、数值公式或引擎 MCP 疑问，先对照下方目录定位分支文档，再通过 \`xiahua_kb_outline\` / \`xiahua_kb_read\` 精准读取对应章节。
- 涉及当前项目专属系统设计或临时补充规则时，优先查阅「个人知识库」与当前分支「项目挂载目录」中的最新文档。

${TREE_MARKER_START}
## 知识库目录导航

### 内置预置库（builtin）
- \`builtin/01-虾滑工作台指南/功能总览与改表协作.md\` — 虾滑工作区介绍、专用表格工具与三重防冲突改表规范
- \`builtin/01-虾滑工作台指南/技能记忆与扩展速查.md\` — 技能管理、AutoDream 长期记忆与知识库渐进披露机制
- \`builtin/02-通用游戏配表规范/配表结构与表头约定.md\` — 多行表头约定、主键 ID 分段与跨表引用规范
- \`builtin/02-通用游戏配表规范/数值公式与验表清单.md\` — 通用减伤/有效生命/暴击期望公式与提审验表清单
- \`builtin/03-游戏引擎MCP速查/四大引擎MCP策划速查.md\` — UE 5.8/5.9、Unity、Godot 4、Cocos Creator MCP 接入速查
${TREE_MARKER_END}
`

function resolveBuiltinKnowledgeDir(): string {
  const here = dirname(fileURLToPath(import.meta.url))
  return resolve(here, '..', '..', 'knowledge')
}

function cleanRelPath(raw: string): string {
  const unified = String(raw || '').trim().replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\/+|\/+$/g, '')
  if (!unified) return ''
  const segs = unified.split('/')
  for (const seg of segs) {
    if (!seg || seg === '.' || seg === '..' || /[\x00-\x1f<>:"|?*]/.test(seg)) {
      throw new Error(`非法路径段：「${seg || raw}」`)
    }
  }
  return segs.join('/')
}

function assertSafeChildPath(rootDir: string, targetPath: string): string {
  const absRoot = resolve(rootDir)
  const absTarget = resolve(targetPath)
  const prefix = absRoot.endsWith(sep) ? absRoot : `${absRoot}${sep}`
  if (absTarget !== absRoot && !absTarget.startsWith(prefix)) {
    throw new Error('拒绝访问知识库根目录之外的路径')
  }
  return absTarget
}

function dirExists(dirPath: string): boolean {
  if (!dirPath) return false
  try {
    return existsSync(dirPath) && statSync(dirPath).isDirectory()
  } catch {
    return false
  }
}

export interface ProjectProfileResolver {
  getActiveProfile: () => {
    id: string
    name: string
    knowledgeFolder?: string
  } | null
}

export class XiaHuaKnowledgeStore {
  readonly personalDir: string
  readonly builtinDir: string
  readonly cacheDir: string
  readonly stateFilePath: string
  readonly indexFilePath: string
  private readonly chunkIndex: KnowledgeChunkIndex
  private readonly profileResolver: ProjectProfileResolver
  private state: KnowledgeStateFile

  constructor(profileResolver: ProjectProfileResolver) {
    const paths = ensureXiaHuaDataDirs(resolveXiaHuaPaths())
    this.personalDir = paths.knowledgeDir
    this.builtinDir = resolveBuiltinKnowledgeDir()
    this.cacheDir = paths.knowledgeCacheDir
    this.stateFilePath = join(this.cacheDir, 'kb-state.json')
    this.indexFilePath = join(this.personalDir, 'INDEX.md')
    this.profileResolver = profileResolver
    this.chunkIndex = new KnowledgeChunkIndex(join(this.cacheDir, 'chunks-cache.json'))

    this.ensureInitialized()
    this.state = this.loadState()
  }

  private ensureInitialized(): void {
    if (!existsSync(this.personalDir)) mkdirSync(this.personalDir, { recursive: true })
    if (!existsSync(this.cacheDir)) mkdirSync(this.cacheDir, { recursive: true })
    if (!existsSync(this.indexFilePath)) {
      writeFileSync(this.indexFilePath, DEFAULT_INDEX_CONTENT, 'utf8')
    }
  }

  private loadState(): KnowledgeStateFile {
    try {
      if (existsSync(this.stateFilePath)) {
        const parsed = JSON.parse(readFileSync(this.stateFilePath, 'utf8'))
        if (parsed && typeof parsed === 'object') {
          return {
            version: 1,
            disabledFolders: Array.isArray(parsed.disabledFolders)
              ? [...new Set(parsed.disabledFolders.map((s: unknown) => String(s || '').trim()).filter(Boolean))]
              : [],
            disabledDocs: Array.isArray(parsed.disabledDocs)
              ? [...new Set(parsed.disabledDocs.map((s: unknown) => String(s || '').trim()).filter(Boolean))]
              : [],
            writableProjects: Array.isArray(parsed.writableProjects) ? parsed.writableProjects : [],
            updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
          }
        }
      }
    } catch {
      // fall back to clean state
    }
    return {
      version: 1,
      disabledFolders: [],
      disabledDocs: [],
      writableProjects: [],
      updatedAt: new Date().toISOString(),
    }
  }

  private saveState(): void {
    if (!existsSync(this.cacheDir)) mkdirSync(this.cacheDir, { recursive: true })
    this.state.updatedAt = new Date().toISOString()
    const tmp = `${this.stateFilePath}.${process.pid}.tmp`
    writeFileSync(tmp, `${JSON.stringify(this.state, null, 2)}\n`, 'utf8')
    renameSync(tmp, this.stateFilePath)
  }

  private getActiveProjectInfo() {
    const prof = this.profileResolver.getActiveProfile()
    const knowledgeFolder = typeof prof?.knowledgeFolder === 'string' ? prof.knowledgeFolder.trim() : ''
    // 旧版写权限是全局开关，不能继承到所有分支。按项目与挂载路径分别授权。
    const mountId = createHash('sha256').update(JSON.stringify([prof?.id, knowledgeFolder])).digest('hex')
    return {
      mountId,
      id: prof?.id || 'default',
      name: prof?.name || '默认环境',
      knowledgeFolder,
      knowledgeExists: dirExists(knowledgeFolder),
      projectReadonly: !this.state.writableProjects.includes(mountId),
    }
  }

  private getScopeRoot(scope: KnowledgeScope): { rootDir: string; exists: boolean; readonly: boolean } {
    if (scope === 'personal') {
      return { rootDir: this.personalDir, exists: dirExists(this.personalDir), readonly: false }
    }
    if (scope === 'builtin') {
      return { rootDir: this.builtinDir, exists: dirExists(this.builtinDir), readonly: true }
    }
    const proj = this.getActiveProjectInfo()
    return {
      rootDir: proj.knowledgeFolder,
      exists: proj.knowledgeExists,
      readonly: proj.projectReadonly,
    }
  }

  private readIndexDoc(): KnowledgeIndexMeta {
    this.ensureInitialized()
    const raw = normalizeLineEndings(readFileSync(this.indexFilePath, 'utf8'))
    const st = statSync(this.indexFilePath)
    const lines = raw ? raw.split('\n').length : 0
    const bytes = Buffer.byteLength(raw, 'utf8')
    return {
      vpath: 'INDEX.md',
      absPath: this.indexFilePath,
      content: raw,
      lineCount: lines,
      charCount: raw.length,
      byteCount: bytes,
      estimatedTokens: estimateTokens(raw),
      maxLines: LAYER0_MAX_LINES,
      maxBytes: LAYER0_MAX_BYTES,
      overBudget: lines > LAYER0_MAX_LINES || bytes > LAYER0_MAX_BYTES,
      mtimeMs: st.mtimeMs,
    }
  }

  private scanScopeTree(scope: KnowledgeScope): { root: KnowledgeFolderNode; allDocs: KnowledgeDocEntry[] } {
    const { rootDir, exists, readonly } = this.getScopeRoot(scope)
    const disabledFolders = new Set(this.state.disabledFolders)
    const disabledDocs = new Set(this.state.disabledDocs)
    const allDocs: KnowledgeDocEntry[] = []

    const rootSelfEnabled = !disabledFolders.has(scope)
    const scopeLabels: Record<KnowledgeScope, string> = {
      personal: '个人知识库',
      project: '项目挂载目录',
      builtin: '内置预置库',
    }

    const walk = (absDir: string, relDir: string, depth: number, parentDisabled: boolean): KnowledgeFolderNode => {
      const folderVpath = relDir ? `${scope}/${relDir}` : scope
      const selfEnabled = !disabledFolders.has(folderVpath)
      const inheritedDisabled = parentDisabled
      const effectiveEnabled = selfEnabled && !inheritedDisabled

      const node: KnowledgeFolderNode = {
        kind: 'folder',
        vpath: folderVpath,
        scope,
        relPath: relDir,
        name: relDir ? basename(relDir) : scopeLabels[scope],
        readonly,
        enabled: effectiveEnabled,
        selfEnabled,
        inheritedDisabled,
        docCount: 0,
        enabledDocCount: 0,
        folders: [],
        files: [],
      }

      if (!exists || depth > MAX_SCAN_DEPTH || allDocs.length >= MAX_DOCS_PER_SCOPE) {
        return node
      }

      let entries: any[] = []
      try {
        entries = readdirSync(absDir, { withFileTypes: true })
      } catch {
        return node
      }

      const dirs: any[] = []
      const files: any[] = []
      for (const ent of entries) {
        if (ent.name.startsWith('.')) continue
        if (ent.isDirectory()) {
          if (scope === 'personal' && !relDir && ent.name === 'cache') continue
          if (IGNORED_DIRS.has(ent.name)) continue
          dirs.push(ent)
        } else if (ent.isFile()) {
          if (scope === 'personal' && !relDir && ent.name.toLowerCase() === 'index.md') continue
          if (!DOC_EXT_RE.test(ent.name)) continue
          files.push(ent)
        }
      }

      dirs.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }))
      files.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }))

      for (const d of dirs) {
        const nextRel = relDir ? `${relDir}/${d.name}` : d.name
        const child = walk(join(absDir, d.name), nextRel, depth + 1, !effectiveEnabled)
        node.folders.push(child)
        node.docCount += child.docCount
        node.enabledDocCount += child.enabledDocCount
      }

      for (const f of files) {
        if (allDocs.length >= MAX_DOCS_PER_SCOPE) break
        const nextRel = relDir ? `${relDir}/${f.name}` : f.name
        const fileVpath = `${scope}/${nextRel}`
        const absPath = join(absDir, f.name)
        try {
          const st = statSync(absPath)
          if (st.size > 4 * 1024 * 1024) continue // skip >4MB non-doc text blobs
          const raw = readFileSync(absPath, 'utf8')
          const meta = extractDocMeta(raw, f.name)
          const headings = parseMarkdownOutline(raw, 3)
          const fileSelfEnabled = !disabledDocs.has(fileVpath)
          const fileInheritedDisabled = !effectiveEnabled
          const fileEnabled = fileSelfEnabled && !fileInheritedDisabled

          const doc: KnowledgeDocEntry = {
            kind: 'file',
            vpath: fileVpath,
            scope,
            relPath: nextRel,
            name: f.name,
            ext: extname(f.name).replace(/^\./, '').toUpperCase() || 'MD',
            absPath,
            readonly,
            enabled: fileEnabled,
            selfEnabled: fileSelfEnabled,
            inheritedDisabled: fileInheritedDisabled,
            title: meta.title,
            summary: meta.summary,
            lineCount: meta.lineCount,
            charCount: meta.charCount,
            byteCount: meta.byteCount,
            estimatedTokens: meta.estimatedTokens,
            mtimeMs: st.mtimeMs,
            size: st.size,
            headingCount: headings.length,
            topHeadings: headings.slice(0, 6).map((h) => h.title),
          }
          node.files.push(doc)
          allDocs.push(doc)
          node.docCount += 1
          if (fileEnabled) node.enabledDocCount += 1
        } catch {
          // skip unreadable file
        }
      }

      return node
    }

    const root = exists
      ? walk(rootDir, '', 0, false)
      : {
          kind: 'folder' as const,
          vpath: scope,
          scope,
          relPath: '',
          name: scopeLabels[scope],
          readonly,
          enabled: rootSelfEnabled,
          selfEnabled: rootSelfEnabled,
          inheritedDisabled: false,
          docCount: 0,
          enabledDocCount: 0,
          folders: [],
          files: [],
        }

    return { root, allDocs }
  }

  /** 获取完整知识库快照（供前端双栏工作台与管理工具使用） */
  getSnapshot(): KnowledgeSnapshot {
    const personal = this.scanScopeTree('personal')
    const project = this.scanScopeTree('project')
    const builtin = this.scanScopeTree('builtin')
    const indexDoc = this.readIndexDoc()
    const activeProfile = this.getActiveProjectInfo()

    const allDocs = [...personal.allDocs, ...project.allDocs, ...builtin.allDocs]
    const enabledDocs = allDocs.filter((d) => d.enabled).length

    return {
      ok: true,
      personalDir: this.personalDir,
      builtinDir: this.builtinDir,
      cacheDir: this.cacheDir,
      stateFilePath: this.stateFilePath,
      activeProfile,
      indexDoc,
      scopes: {
        personal: personal.root,
        project: project.root,
        builtin: builtin.root,
      },
      stats: {
        totalDocs: allDocs.length,
        enabledDocs,
        disabledDocs: allDocs.length - enabledDocs,
        personalDocs: personal.allDocs.length,
        projectDocs: project.allDocs.length,
        builtinDocs: builtin.allDocs.length,
      },
    }
  }

  private getAllDocsFlat(): KnowledgeDocEntry[] {
    const personal = this.scanScopeTree('personal').allDocs
    const project = this.scanScopeTree('project').allDocs
    const builtin = this.scanScopeTree('builtin').allDocs
    return [...personal, ...project, ...builtin]
  }

  /** 解析任意虚拟路径到真实文件（支持 INDEX.md、canonical vpath、以及唯一后缀快捷匹配） */
  resolveDocument(rawPath: string, requireEnabled = false): {
    vpath: string
    scope: KnowledgeScope | 'index'
    absPath: string
    readonly: boolean
    enabled: boolean
    title: string
  } {
    const cleaned = String(rawPath || '').trim().replace(/\\/g, '/').replace(/^\/+/, '')
    if (!cleaned) throw new Error('请指定知识库文档路径')

    if (cleaned.toLowerCase() === 'index.md' || cleaned.toLowerCase() === 'personal/index.md') {
      return {
        vpath: 'INDEX.md',
        scope: 'index',
        absPath: this.indexFilePath,
        readonly: false,
        enabled: true,
        title: '虾滑知识库总入口（INDEX）',
      }
    }

    const docs = this.getAllDocsFlat()
    const lower = cleaned.toLowerCase()

    let found = docs.find((d) => d.vpath.toLowerCase() === lower)
    if (!found) {
      const suffixMatches = docs.filter((d) =>
        d.relPath.toLowerCase() === lower
        || d.vpath.toLowerCase().endsWith(`/${lower}`)
        || d.name.toLowerCase() === lower,
      )
      if (suffixMatches.length === 1) {
        found = suffixMatches[0]
      } else if (suffixMatches.length > 1) {
        const list = suffixMatches.map((d) => `- ${d.vpath}`).join('\n')
        throw new Error(`路径「${cleaned}」匹配到多篇文档，请使用完整路径：\n${list}`)
      }
    }

    if (!found) {
      throw new Error(`未找到知识库文档：「${cleaned}」。可先调用 xiahua_kb_tree 查看全部可用路径。`)
    }
    if (requireEnabled && !found.enabled) {
      throw new Error(`文档「${found.vpath}」当前处于停用状态，未对 AI 开放读取。`)
    }

    return {
      vpath: found.vpath,
      scope: found.scope,
      absPath: found.absPath,
      readonly: found.readonly,
      enabled: found.enabled,
      title: found.title,
    }
  }

  // ─── 第 0 / 1 / 2 层渐进式披露核心接口 ──────────────────────────────────

  /**
   * 第 0 层上下文：仅注入总入口 INDEX.md + 未在 INDEX.md 中显式提及的已启用顶层目录/文档极简路径清单。
   * 严禁注入任何分支文档正文，硬预算严格控制在 ≤ 120 行且 ≤ 3.5KB UTF-8。
   */
  buildLayer0PromptContext(): string {
    const snap = this.getSnapshot()
    const indexText = snap.indexDoc.content.trim()
    const indexLower = indexText.toLowerCase()

    // 找出未在 INDEX.md 中显式提及的已启用顶层目录或文档，仅放路径+标题清单（0 正文）
    const uncoveredLines: string[] = []
    const collectUncovered = (root: KnowledgeFolderNode, scopeLabel: string) => {
      if (!root.enabled) return
      for (const folder of root.folders) {
        if (!folder.enabled || folder.enabledDocCount === 0) continue
        const mentioned = indexLower.includes(folder.vpath.toLowerCase())
          || indexLower.includes(`/${folder.name.toLowerCase()}/`)
        if (!mentioned) {
          uncoveredLines.push(`- [${scopeLabel}] \`${folder.vpath}/\`（${folder.enabledDocCount} 篇已启用文档）`)
        }
      }
      for (const file of root.files) {
        if (!file.enabled) continue
        const mentioned = indexLower.includes(file.vpath.toLowerCase())
          || indexLower.includes(file.name.toLowerCase())
        if (!mentioned) {
          uncoveredLines.push(`- [${scopeLabel}] \`${file.vpath}\` — ${file.title}`)
        }
      }
    }

    collectUncovered(snap.scopes.personal, '个人')
    if (snap.activeProfile.knowledgeExists) {
      collectUncovered(snap.scopes.project, `项目:${snap.activeProfile.name}`)
    }
    collectUncovered(snap.scopes.builtin, '内置')

    const parts: string[] = [
      '## 虾滑知识库总入口（第 0 层渐进式披露）',
      '规则：以下仅提供总入口导览与未覆盖目录清单（不含分支正文）。遇到业务规范、数值公式、系统设计或引擎操作问题时，先对照下方目录定位分支文档，再依次调用 `xiahua_kb_outline`（看章节骨架）→ `xiahua_kb_read`（精准读指定章节），或用 `xiahua_kb_tree` / `xiahua_kb_search` 检索定位，严禁凭空猜测。',
      '',
      indexText,
    ]

    if (uncoveredLines.length > 0) {
      parts.push('', '### 其余已启用知识目录/文档（未在 INDEX.md 列出）', ...uncoveredLines.slice(0, 24))
    }

    const budgeted = enforceLayer0Budget(parts.join('\n'), LAYER0_MAX_LINES, LAYER0_MAX_BYTES)
    return budgeted.text
  }

  /** 第 1 层：查看已启用文件夹树、每篇文档一句话摘要与字数/章节概览 */
  getEnabledTree(options: { scope?: string; folder?: string } = {}) {
    const snap = this.getSnapshot()
    const scopeFilter = String(options.scope || 'all').trim().toLowerCase()
    const folderFilter = String(options.folder || '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').toLowerCase()

    const pruneNode = (node: KnowledgeFolderNode): any | null => {
      if (!node.enabled) return null
      const folders = node.folders.map(pruneNode).filter(Boolean)
      const files = node.files
        .filter((f) => f.enabled)
        .filter((f) => !folderFilter || f.vpath.toLowerCase().startsWith(folderFilter) || f.relPath.toLowerCase().startsWith(folderFilter))
        .map((f) => ({
          path: f.vpath,
          title: f.title,
          summary: f.summary,
          charCount: f.charCount,
          lineCount: f.lineCount,
          headingCount: f.headingCount,
          topHeadings: f.topHeadings,
        }))

      if (folderFilter && files.length === 0 && folders.length === 0 && !node.vpath.toLowerCase().startsWith(folderFilter)) {
        return null
      }
      return {
        path: node.vpath,
        name: node.name,
        enabledDocCount: files.length + folders.reduce((acc, c) => acc + c.enabledDocCount, 0),
        folders,
        files,
      }
    }

    const resultScopes: Record<string, any> = {}
    if (scopeFilter === 'all' || scopeFilter === 'personal') {
      resultScopes.personal = pruneNode(snap.scopes.personal)
    }
    if ((scopeFilter === 'all' || scopeFilter === 'project') && snap.activeProfile.knowledgeExists) {
      resultScopes.project = pruneNode(snap.scopes.project)
    }
    if (scopeFilter === 'all' || scopeFilter === 'builtin') {
      resultScopes.builtin = pruneNode(snap.scopes.builtin)
    }

    return {
      index: {
        path: 'INDEX.md',
        lineCount: snap.indexDoc.lineCount,
        byteCount: snap.indexDoc.byteCount,
        estimatedTokens: snap.indexDoc.estimatedTokens,
        overBudget: snap.indexDoc.overBudget,
      },
      activeProfile: snap.activeProfile.name,
      projectMounted: snap.activeProfile.knowledgeExists,
      totalEnabledDocs: snap.stats.enabledDocs,
      scopes: resultScopes,
    }
  }

  /** 第 1 层：获取单篇分支文档 H1~H4 章节骨架、行号范围、字数与文内相对链接 */
  getDocumentOutline(rawPath: string, requireEnabled = true): {
    path: string
    title: string
    readonly: boolean
    enabled: boolean
    lineCount: number
    charCount: number
    estimatedTokens: number
    headings: OutlineHeading[]
    linkedDocs: Array<MarkdownLinkRef & { exists: boolean }>
  } {
    const doc = this.resolveDocument(rawPath, requireEnabled)
    const content = normalizeLineEndings(readFileSync(doc.absPath, 'utf8'))
    const meta = extractDocMeta(content, basename(doc.absPath))
    const headings = parseMarkdownOutline(content, 4)
    const allDocs = this.getAllDocsFlat()
    const docSet = new Set(allDocs.filter((d) => !requireEnabled || d.enabled).map((d) => d.vpath.toLowerCase()))
    docSet.add('index.md')

    const linkedDocs = extractMarkdownLinks(content, doc.vpath).map((link) => ({
      ...link,
      exists: docSet.has(link.targetPath.toLowerCase()),
    }))

    return {
      path: doc.vpath,
      title: meta.title,
      readonly: doc.readonly,
      enabled: doc.enabled,
      lineCount: meta.lineCount,
      charCount: meta.charCount,
      estimatedTokens: meta.estimatedTokens,
      headings,
      linkedDocs,
    }
  }

  /** 第 2 层：精准读取分支文档指定章节、行号区间或全文（附带解析后的关联相对文档链接） */
  readDocument(
    rawPath: string,
    options: { heading?: string; startLine?: number; endLine?: number; maxChars?: number; requireEnabled?: boolean } = {},
  ) {
    const requireEnabled = options.requireEnabled !== false
    const doc = this.resolveDocument(rawPath, requireEnabled)
    const raw = normalizeLineEndings(readFileSync(doc.absPath, 'utf8'))
    const meta = extractDocMeta(raw, basename(doc.absPath))
    const sliced = extractMarkdownSlice(raw, options)

    const allDocs = this.getAllDocsFlat()
    const docSet = new Set(allDocs.filter((d) => !requireEnabled || d.enabled).map((d) => d.vpath.toLowerCase()))
    docSet.add('index.md')

    const linkedDocs = extractMarkdownLinks(sliced.content, doc.vpath).map((link) => ({
      ...link,
      exists: docSet.has(link.targetPath.toLowerCase()),
    }))

    return {
      path: doc.vpath,
      scope: doc.scope,
      title: meta.title,
      readonly: doc.readonly,
      enabled: doc.enabled,
      startLine: sliced.startLine,
      endLine: sliced.endLine,
      totalLines: sliced.totalLines,
      matchedHeading: sliced.matchedHeading,
      truncated: sliced.truncated,
      content: sliced.content,
      linkedDocs,
    }
  }

  /** 第 2 层兜底：基于标题分块（不腰斩代码块/表格）+ 关键词覆盖率打分的毫秒级检索 */
  searchDocuments(query: string, options: { scope?: string; limit?: number } = {}): {
    query: string
    ms: number
    totalIndexedChunks: number
    hits: SearchHit[]
  } {
    const started = Date.now()
    const scopeFilter = String(options.scope || 'all').trim().toLowerCase()
    const allEnabledDocs = this.getAllDocsFlat().filter((d) => d.enabled)
    const indexDoc = this.readIndexDoc()

    const indexInputs: Array<{
      vpath: string
      scope: 'personal' | 'project' | 'builtin' | 'index'
      docTitle: string
      mtimeMs: number
      size: number
      source: string
      readContent: () => string
    }> = [
      {
        vpath: 'INDEX.md',
        scope: 'index',
        docTitle: '总入口文档 (INDEX.md)',
        mtimeMs: indexDoc.mtimeMs,
        size: indexDoc.byteCount,
        source: this.indexFilePath,
        readContent: () => indexDoc.content,
      },
      ...allEnabledDocs.map((d) => ({
        vpath: d.vpath,
        scope: d.scope,
        docTitle: d.title,
        mtimeMs: d.mtimeMs,
        size: d.size,
        source: d.absPath,
        readContent: () => readFileSync(d.absPath, 'utf8'),
      })),
    ]

    const allChunks = this.chunkIndex.syncAndGetChunks(indexInputs)
    const scopedChunks = scopeFilter === 'all'
      ? allChunks
      : allChunks.filter((c) => c.scope === scopeFilter)

    const hits = this.chunkIndex.search(scopedChunks, query, options.limit)
    return {
      query,
      ms: Math.max(0, Date.now() - started),
      totalIndexedChunks: scopedChunks.length,
      hits,
    }
  }

  // ─── 可视化管理界面 CRUD、导入、启停开关与一键同步总入口 ─────────────────

  private parseWritableTarget(vpath: string): { scope: KnowledgeScope; relPath: string; rootDir: string; absPath: string } {
    const cleaned = String(vpath || '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
    if (!cleaned) throw new Error('路径不能为空')

    const slash = cleaned.indexOf('/')
    const scopeRaw = slash >= 0 ? cleaned.slice(0, slash) : cleaned
    const relRaw = slash >= 0 ? cleaned.slice(slash + 1) : ''

    if (scopeRaw !== 'personal' && scopeRaw !== 'project') {
      throw new Error(scopeRaw === 'builtin' ? '内置预置知识库为只读目录，不可修改或删除' : `不支持写入的目录作用域：${scopeRaw}`)
    }
    const info = this.getScopeRoot(scopeRaw)
    if (!info.exists || !info.rootDir) {
      throw new Error(scopeRaw === 'project' ? '当前项目分支尚未挂载有效的项目文档目录' : '个人知识库目录不可用')
    }
    if (info.readonly) {
      throw new Error('当前项目挂载目录已开启只读保护，请先关闭只读开关再修改')
    }

    const relPath = relRaw ? cleanRelPath(relRaw) : ''
    if (scopeRaw === 'personal' && /^(?:cache(?:\/|$)|index\.md$)/i.test(relPath)) {
      throw new Error('cache 和 INDEX.md 是个人知识库保留路径')
    }
    const absPath = assertSafeChildPath(info.rootDir, relPath ? join(info.rootDir, relPath) : info.rootDir)
    return { scope: scopeRaw, relPath, rootDir: info.rootDir, absPath }
  }

  assertMount(id: string): void {
    if (this.getActiveProjectInfo().mountId !== id) throw new Error('项目分支或挂载目录已变化，请刷新后重试')
  }

  private revision(file: string, project: boolean, bytes = readFileSync(file)): string {
    const mount = project ? this.getActiveProjectInfo().mountId : ''
    return createHash('sha256').update(JSON.stringify([mount, file])).update(bytes).digest('hex')
  }

  readDocumentForUi(vpath: string) {
    const doc = this.resolveDocument(vpath, false)
    const bytes = readFileSync(doc.absPath)
    const raw = normalizeLineEndings(bytes.toString('utf8'))
    const meta = extractDocMeta(raw, basename(doc.absPath))
    const headings = parseMarkdownOutline(raw, 3)
    const allDocs = this.getAllDocsFlat()
    const docSet = new Set(allDocs.map((d) => d.vpath.toLowerCase()))
    docSet.add('index.md')
    const linkedDocs = extractMarkdownLinks(raw, doc.vpath).map((link) => ({
      ...link,
      exists: docSet.has(link.targetPath.toLowerCase()),
    }))

    return {
      ok: true,
      vpath: doc.vpath,
      scope: doc.scope,
      title: meta.title,
      readonly: doc.readonly,
      enabled: doc.enabled,
      content: raw,
      revision: this.revision(doc.absPath, doc.scope === 'project', bytes),
      mountId: doc.scope === 'project' ? this.getActiveProjectInfo().mountId : '',
      lineCount: meta.lineCount,
      charCount: meta.charCount,
      byteCount: meta.byteCount,
      estimatedTokens: meta.estimatedTokens,
      isIndex: doc.vpath === 'INDEX.md',
      overBudget: doc.vpath === 'INDEX.md'
        ? (meta.lineCount > LAYER0_MAX_LINES || meta.byteCount > LAYER0_MAX_BYTES)
        : false,
      headings,
      linkedDocs,
    }
  }

  saveDocument(vpath: string, content: string, revision: string) {
    const isIndex = vpath.toLowerCase() === 'index.md'
    const target = isIndex
      ? { scope: 'index', absPath: this.indexFilePath, relPath: 'INDEX.md' }
      : this.parseWritableTarget(vpath)
    if (!target.relPath || !DOC_EXT_RE.test(target.relPath)) throw new Error('文档格式不受支持')
    const validate = () => {
      if (!revision || !existsSync(target.absPath) || revision !== this.revision(target.absPath, target.scope === 'project')) {
        throw new Error('文档或分支已变化，未覆盖磁盘文件。请保留草稿并重新读取。')
      }
    }
    validate()
    const tmp = target.absPath + '.' + process.pid + '.tmp'
    try {
      writeFileSync(tmp, normalizeLineEndings(String(content ?? '')), 'utf8')
      validate()
      renameSync(tmp, target.absPath)
    } finally {
      if (existsSync(tmp)) unlinkSync(tmp)
    }
    return this.readDocumentForUi(vpath)
  }

  createFolder(parentVpath: string, folderName: string) {
    const nameClean = cleanRelPath(folderName)
    if (!nameClean) throw new Error('文件夹名称不能为空')
    const parentClean = String(parentVpath || 'personal').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
    const targetVpath = `${parentClean}/${nameClean}`
    const target = this.parseWritableTarget(targetVpath)
    if (existsSync(target.absPath)) {
      throw new Error(`文件夹「${nameClean}」已存在`)
    }
    mkdirSync(target.absPath, { recursive: true })
    return { vpath: `${target.scope}/${target.relPath}` }
  }

  createDocument(parentVpath: string, rawFileName: string, initialContent?: string) {
    let fileName = String(rawFileName || '').trim()
    if (!fileName) throw new Error('文档名称不能为空')
    if (!DOC_EXT_RE.test(fileName)) fileName = `${fileName}.md`
    const relName = cleanRelPath(fileName)
    const parentClean = String(parentVpath || 'personal').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
    const targetVpath = `${parentClean}/${relName}`
    const target = this.parseWritableTarget(targetVpath)
    if (existsSync(target.absPath)) {
      throw new Error(`文档「${relName}」已存在`)
    }
    mkdirSync(dirname(target.absPath), { recursive: true })
    const title = basename(relName).replace(/\.(md|markdown|txt)$/i, '')
    const body = typeof initialContent === 'string'
      ? normalizeLineEndings(initialContent)
      : `# ${title}\n\n## 背景与目标\n\n在此补充本篇分支文档的规范、公式或设计要点。\n`
    writeFileSync(target.absPath, body, { encoding: 'utf8', flag: 'wx' })
    return this.readDocumentForUi(`${target.scope}/${target.relPath}`)
  }

  renameOrMove(fromVpath: string, toVpath: string) {
    if (fromVpath === 'INDEX.md' || toVpath === 'INDEX.md') {
      throw new Error('总入口文档 INDEX.md 不可重命名或移动')
    }
    const src = this.parseWritableTarget(fromVpath)
    if (!src.relPath || !existsSync(src.absPath)) {
      throw new Error(`源路径不存在：${fromVpath}`)
    }
    const isFile = statSync(src.absPath).isFile()
    let dstRaw = String(toVpath || '').trim()
    if (isFile && !DOC_EXT_RE.test(dstRaw)) {
      dstRaw = `${dstRaw}${extname(src.absPath) || '.md'}`
    }
    const dst = this.parseWritableTarget(dstRaw)
    if (!dst.relPath) throw new Error('目标路径不能为空')
    if (src.absPath === dst.absPath) {
      return { from: `${src.scope}/${src.relPath}`, to: `${dst.scope}/${dst.relPath}` }
    }
    if (existsSync(dst.absPath)) {
      throw new Error(`目标路径已存在：${dst.scope}/${dst.relPath}`)
    }
    if (!isFile && (dst.absPath + sep).startsWith(src.absPath + sep)) {
      throw new Error('不能将文件夹移动到其自身子目录中')
    }

    mkdirSync(dirname(dst.absPath), { recursive: true })
    try {
      renameSync(src.absPath, dst.absPath)
    } catch (err: any) {
      if (err?.code !== 'EXDEV' || !isFile) throw new Error('无法安全移动该目录或文件，请检查目标位置')
      // Cross-drive move fallback (e.g. personal <-> project)
      cpSync(src.absPath, dst.absPath, { force: false, errorOnExist: true })
      unlinkSync(src.absPath)
    }

    // 同步迁移启停状态键
    const oldPrefix = `${src.scope}/${src.relPath}`
    const newPrefix = `${dst.scope}/${dst.relPath}`
    const remap = (list: string[]) => list.map((item) => {
      if (item === oldPrefix) return newPrefix
      if (item.startsWith(`${oldPrefix}/`)) return `${newPrefix}${item.slice(oldPrefix.length)}`
      return item
    })
    this.state.disabledFolders = [...new Set(remap(this.state.disabledFolders))]
    this.state.disabledDocs = [...new Set(remap(this.state.disabledDocs))]
    this.saveState()

    return { from: oldPrefix, to: newPrefix, kind: isFile ? 'file' : 'folder' }
  }

  deleteEntry(vpath: string) {
    if (vpath === 'INDEX.md') {
      throw new Error('总入口文档 INDEX.md 不可删除')
    }
    if (vpath.startsWith('project/') && this.getActiveProjectInfo().projectReadonly) {
      return { deleted: '', error: '项目挂载目录只读' }
    }
    const target = this.parseWritableTarget(vpath)
    if (!target.relPath) {
      throw new Error('不能删除知识库根目录')
    }
    if (!existsSync(target.absPath)) {
      throw new Error(`路径不存在：${vpath}`)
    }
    // 防止误穿符号链接
    const lst = lstatSync(target.absPath)
    if (lst.isSymbolicLink()) {
      throw new Error('拒绝删除符号链接')
    }
    // 只删除用户在树中能看到的文档。先完整核对，再逐个移除，避免误删隐藏资产或刚出现的新文件。
    const visible = new Set(this.getAllDocsFlat().map(doc => doc.absPath))
    const files: string[] = []
    const dirs: string[] = []
    const collect = (file: string, depth: number): boolean => {
      const stat = lstatSync(file)
      if (stat.isSymbolicLink() || depth > MAX_SCAN_DEPTH + 1 || basename(file).startsWith('.')) return false
      if (stat.isFile()) {
        if (!visible.has(file)) return false
        files.push(file)
        return true
      }
      if (!stat.isDirectory() || IGNORED_DIRS.has(basename(file))) return false
      for (const item of readdirSync(file)) {
        if (!collect(join(file, item), depth + 1)) return false
      }
      dirs.push(file)
      return true
    }
    if (!collect(target.absPath, 0)) return { deleted: '', error: '存在未展示的文件或目录，已取消删除。请在资源管理器中核对。' }
    for (const file of files) unlinkSync(file)
    for (const dir of dirs) rmdirSync(dir)

    const fullPrefix = `${target.scope}/${target.relPath}`
    this.state.disabledFolders = this.state.disabledFolders.filter((p) => p !== fullPrefix && !p.startsWith(`${fullPrefix}/`))
    this.state.disabledDocs = this.state.disabledDocs.filter((p) => p !== fullPrefix && !p.startsWith(`${fullPrefix}/`))
    this.saveState()
    return { deleted: fullPrefix }
  }

  /** 文件夹级或单文档级启停开关（立即生效，仅写入 cache/kb-state.json） */
  setEnabled(vpath: string, kind: 'folder' | 'file', enabled: boolean) {
    const clean = String(vpath || '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
    if (!clean || clean === 'INDEX.md') {
      throw new Error('总入口文档 INDEX.md 始终启用')
    }
    const listKey = kind === 'folder' ? 'disabledFolders' : 'disabledDocs'
    const nextSet = new Set(this.state[listKey])
    if (enabled) nextSet.delete(clean)
    else nextSet.add(clean)
    this.state[listKey] = [...nextSet].sort()
    this.saveState()
    return { vpath: clean, kind, enabled }
  }

  setProjectReadonly(readonly: boolean) {
    const { mountId } = this.getActiveProjectInfo()
    const writable = new Set(this.state.writableProjects)
    if (readonly) writable.delete(mountId)
    else writable.add(mountId)
    this.state.writableProjects = [...writable]
    this.saveState()
    return { projectReadonly: readonly }
  }

  /** 批量导入浏览器端选取的 .md / .txt 文件（支持携带嵌套文件夹相对路径） */
  importUploadedFiles(
    targetFolderVpath: string,
    files: Array<{ relPath: string; content: string }>,
  ): { imported: string[]; skipped: string[] } {
    const baseClean = String(targetFolderVpath || 'personal').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
    const baseTarget = this.parseWritableTarget(baseClean)
    mkdirSync(baseTarget.absPath, { recursive: true })

    const imported: string[] = []
    const skipped: string[] = []

    for (const item of files) {
      const rawRel = String(item?.relPath || '').trim()
      if (!rawRel || !DOC_EXT_RE.test(rawRel)) {
        skipped.push(rawRel || '(empty)')
        continue
      }
      let safeRel = ''
      try {
        safeRel = cleanRelPath(rawRel)
      } catch {
        skipped.push(rawRel)
        continue
      }
      const fullVpath = baseTarget.relPath
        ? `${baseTarget.scope}/${baseTarget.relPath}/${safeRel}`
        : `${baseTarget.scope}/${safeRel}`
      if (fullVpath.toLowerCase() === 'personal/index.md') { skipped.push(rawRel); continue }
      const dst = this.parseWritableTarget(fullVpath)
      if (existsSync(dst.absPath)) { skipped.push(rawRel); continue }
      mkdirSync(dirname(dst.absPath), { recursive: true })
      writeFileSync(dst.absPath, normalizeLineEndings(String(item.content ?? '')), { encoding: 'utf8', flag: 'wx' })
      imported.push(`${dst.scope}/${dst.relPath}`)
    }
    return { imported, skipped }
  }

  /** 从本机磁盘目录导入全部 .md/.txt 文档到目标知识库文件夹 */
  importLocalDirectory(sourceDir: string, targetFolderVpath: string): { imported: string[]; skipped: number } {
    const absSrc = resolve(String(sourceDir || '').trim())
    if (!dirExists(absSrc)) {
      throw new Error(`源文件夹不存在：${absSrc}`)
    }
    const baseName = basename(absSrc)
    const baseClean = String(targetFolderVpath || 'personal').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
    const destRootVpath = `${baseClean}/${cleanRelPath(baseName)}`
    const dstRoot = this.parseWritableTarget(destRootVpath)
    mkdirSync(dstRoot.absPath, { recursive: true })

    const imported: string[] = []
    let skipped = 0

    const walkCopy = (curAbs: string, relDir: string, depth: number) => {
      if (depth > MAX_SCAN_DEPTH || imported.length >= 300) return
      let entries: any[] = []
      try { entries = readdirSync(curAbs, { withFileTypes: true }) } catch { return }
      for (const ent of entries) {
        if (ent.name.startsWith('.') || IGNORED_DIRS.has(ent.name)) continue
        const srcPath = join(curAbs, ent.name)
        const nextRel = relDir ? `${relDir}/${ent.name}` : ent.name
        if (ent.isDirectory()) {
          walkCopy(srcPath, nextRel, depth + 1)
        } else if (ent.isFile()) {
          if (!DOC_EXT_RE.test(ent.name)) {
            skipped += 1
            continue
          }
          try {
            const st = statSync(srcPath)
            if (st.size > 4 * 1024 * 1024) { skipped += 1; continue }
            const fullVpath = `${dstRoot.scope}/${dstRoot.relPath}/${cleanRelPath(nextRel)}`
            const dst = this.parseWritableTarget(fullVpath)
            mkdirSync(dirname(dst.absPath), { recursive: true })
            writeFileSync(dst.absPath, normalizeLineEndings(readFileSync(srcPath, 'utf8')), { encoding: 'utf8', flag: 'wx' })
            imported.push(`${dst.scope}/${dst.relPath}`)
          } catch {
            skipped += 1
          }
        }
      }
    }

    walkCopy(absSrc, '', 0)
    return { imported, skipped }
  }

  /**
   * 一键根据当前已启用文件夹树同步刷新 INDEX.md 总入口目录区块：
   * - 保留用户在 `XIAHUA_KB_TREE_START / END` 之外编写的自定义说明；
   * - 自动将目录摘要控制在预算之内（若文档过多自动聚合到文件夹粒度，避免超限）。
   */
  syncIndexFromTree() {
    const snap = this.getSnapshot()
    const current = snap.indexDoc.content
    const revision = this.revision(this.indexFilePath, false)

    const buildScopeBlock = (root: KnowledgeFolderNode, heading: string, compact: boolean): string[] => {
      if (!root.enabled || root.enabledDocCount === 0) return []
      const out: string[] = [`### ${heading}`]
      const emitFolder = (folder: KnowledgeFolderNode, depth: number) => {
        if (!folder.enabled || folder.enabledDocCount === 0) return
        if (compact && depth >= 1) {
          out.push(`- \`${folder.vpath}/\` — ${folder.name}（${folder.enabledDocCount} 篇文档，调用 \`xiahua_kb_tree\` 查看明细）`)
          return
        }
        for (const f of folder.files) {
          if (!f.enabled) continue
          const shortSummary = f.summary.length > 42 ? `${f.summary.slice(0, 40)}…` : f.summary
          out.push(`- \`${f.vpath}\` — ${f.title}：${shortSummary}`)
        }
        for (const sub of folder.folders) {
          emitFolder(sub, depth + 1)
        }
      }
      emitFolder(root, 0)
      return out
    }

    const renderBlock = (compact: boolean) => {
      const lines: string[] = [TREE_MARKER_START, '## 知识库目录导航', '']
      const blocks = [
        buildScopeBlock(snap.scopes.personal, '个人知识库（personal）', compact),
        snap.activeProfile.knowledgeExists
          ? buildScopeBlock(snap.scopes.project, `项目挂载目录 · ${snap.activeProfile.name}（project）`, compact)
          : [],
        buildScopeBlock(snap.scopes.builtin, '内置预置库（builtin）', compact),
      ].filter((b) => b.length > 0)

      if (blocks.length === 0) {
        lines.push('- （当前暂无已启用的分支文档，可在左侧知识库新建或导入 Markdown 文档）')
      } else {
        for (let i = 0; i < blocks.length; i += 1) {
          if (i > 0) lines.push('')
          lines.push(...blocks[i])
        }
      }
      lines.push(TREE_MARKER_END)
      return lines.join('\n')
    }

    const mergeIntoIndex = (treeBlock: string) => {
      const startIdx = current.indexOf(TREE_MARKER_START)
      const endIdx = current.indexOf(TREE_MARKER_END)
      if (startIdx >= 0 && endIdx > startIdx) {
        return `${current.slice(0, startIdx)}${treeBlock}${current.slice(endIdx + TREE_MARKER_END.length)}`
      }
      return `${current.trimEnd()}\n\n${treeBlock}\n`
    }

    let nextContent = mergeIntoIndex(renderBlock(false))
    if (
      nextContent.split('\n').length > LAYER0_MAX_LINES - 6
      || Buffer.byteLength(nextContent, 'utf8') > LAYER0_MAX_BYTES - 300
    ) {
      nextContent = mergeIntoIndex(renderBlock(true))
    }

    return this.saveDocument('INDEX.md', nextContent, revision)
  }

  resolveOsFolder(scope: string): string {
    if (scope === 'builtin') return this.builtinDir
    if (scope === 'project') {
      const proj = this.getActiveProjectInfo()
      if (proj.knowledgeExists) return proj.knowledgeFolder
    }
    return this.personalDir
  }
}
