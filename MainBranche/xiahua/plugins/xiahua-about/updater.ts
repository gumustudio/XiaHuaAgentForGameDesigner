/**
 * 虾滑 V2 GitHub Releases 自动更新检查、定时轮询与安装包下载服务。
 *
 * 设计要点：
 * 1. 默认对接 `gumustudio/XiaHuaAgentForGameDesigner` 的 GitHub Releases API，当前未发版时优雅返回 `no-release` 预留就绪态；
 * 2. 支持语义化版本号与预发布标签比对（如 `2.0.0-m0.1` < `2.0.0` < `2.1.0`）；
 * 3. 状态与偏好原子持久化到 `$DSH_HOME/xiahua-update-state.json`（开关、检查周期 1/6/12/24h、是否含预发布、跳过版本、已下载安装包记录）；
 * 4. 流式下载安装包到 `$DSH_HOME/updates/<tag>/`（`.part` 临时文件写入 + SHA-256 校验 + 原子重命名），支持实时进度推送与取消；
 * 5. URL 域名与协议白名单校验（仅放行 GitHub 官方 Release 域名或测试镜像），安装器路径防穿越校验，不修改任何上游源码。
 */
import { pipeline } from 'node:stream/promises'
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import {
  openSync, readSync, closeSync, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs'
import { basename, dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ensureXiaHuaDataDirs, resolveXiaHuaPaths } from '../../scripts/xiahua-paths.ts'

export const DEFAULT_GITHUB_REPO = 'gumustudio/XiaHuaAgentForGameDesigner'
export const GITHUB_REPO_URL = `https://github.com/${DEFAULT_GITHUB_REPO}`
export const GITHUB_RELEASES_URL = `${GITHUB_REPO_URL}/releases`
export const GITHUB_LICENSE_URL = `${GITHUB_REPO_URL}/blob/main/LICENSE`
export const GITHUB_COMMERCIAL_ISSUE_URL = `${GITHUB_REPO_URL}/issues/new?template=commercial-license.md`

const ALLOWED_INTERVAL_HOURS = new Set([1, 6, 12, 24])
const CHECK_TIMEOUT_MS = 12_000
const DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000
const ALLOWED_INSTALLER_EXTS = new Set(['.exe', '.msi', '.msix', '.zip', '.dmg', '.appimage', '.deb', '.rpm', '.tar.gz'])
const ALLOWED_GITHUB_HOSTS = new Set([
  'github.com',
  'api.github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github-releases.githubusercontent.com',
])

export type UpdateCheckStatus =
  | 'idle'
  | 'no-release'
  | 'up-to-date'
  | 'has-update'
  | 'skipped'
  | 'error'

export type DownloadStatus =
  | 'idle'
  | 'downloading'
  | 'downloaded'
  | 'cancelled'
  | 'error'

export interface ReleaseAssetInfo {
  digest?: string
  name: string
  size: number
  downloadUrl: string
  contentType: string
}

export interface RemoteReleaseInfo {
  tagName: string
  version: string
  name: string
  publishedAt: string
  htmlUrl: string
  body: string
  prerelease: boolean
  recommendedAsset: ReleaseAssetInfo | null
  assets: ReleaseAssetInfo[]
}

export interface DownloadedInstallerInfo {
  version: string
  tagName: string
  fileName: string
  filePath: string
  size: number
  sha256: string
  verified?: boolean
  downloadedAt: string
}

export interface DownloadProgressState {
  status: DownloadStatus
  version: string
  fileName: string
  receivedBytes: number
  totalBytes: number
  percent: number
  speedBps: number
  error: string
}

export interface UpdatePersistedState {
  version: 1
  repo: string
  autoCheckEnabled: boolean
  checkIntervalHours: number
  includePrerelease: boolean
  skippedVersion: string
  lastCheckedAt: string
  lastCheckStatus: UpdateCheckStatus
  lastError: string
  latestRelease: RemoteReleaseInfo | null
  downloadedFile: DownloadedInstallerInfo | null
}

export interface AppRuntimeInfo {
  appName: string
  appVersion: string
  dshVersion: string
  electronVersion: string
  univerVersion: string
  exceljsVersion: string
  nodeVersion: string
  platform: string
  arch: string
  repo: string
  repoUrl: string
  releasesUrl: string
  licenseUrl: string
  commercialIssueUrl: string
  updatesDir: string
  statePath: string
  licenseTitle: string
  copyright: string
}

const DEFAULT_STATE: UpdatePersistedState = {
  version: 1,
  repo: DEFAULT_GITHUB_REPO,
  autoCheckEnabled: true,
  checkIntervalHours: 6,
  includePrerelease: false,
  skippedVersion: '',
  lastCheckedAt: '',
  lastCheckStatus: 'idle',
  lastError: '',
  latestRelease: null,
  downloadedFile: null,
}

function cleanString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

export function resolveDshHome(): string {
  return resolveXiaHuaPaths().dshHome
}

export function resolveDataDir(): string {
  return ensureXiaHuaDataDirs(resolveXiaHuaPaths()).dataDir
}

export function resolveMainRoot(): string {
  const here = dirname(fileURLToPath(import.meta.url))
  return resolve(here, '..', '..', '..')
}

function readPackageJsonField(pkgPath: string, extractor: (pkg: any) => string): string {
  try {
    if (!existsSync(pkgPath)) return ''
    const parsed = JSON.parse(readFileSync(pkgPath, 'utf8'))
    return cleanString(extractor(parsed))
  } catch {
    return ''
  }
}

function stripVersionPrefix(raw: string): string {
  return cleanString(raw).replace(/^[\^~>=<vV]+/, '')
}

export function collectAppRuntimeInfo(dataDir = resolveDataDir()): AppRuntimeInfo {
  const mainRoot = resolveMainRoot()
  const envAppRoot = cleanString(process.env.XIAHUA_APP_ROOT)
  const envDshDir = cleanString(process.env.XIAHUA_DSH_DIR)

  const desktopPkgCandidates = [
    envAppRoot ? join(envAppRoot, 'package.json') : '',
    join(mainRoot, 'xiahua-desktop', 'package.json'),
    join(mainRoot, 'app', 'package.json'),
  ].filter(Boolean)
  const desktopPkg = desktopPkgCandidates.find((p) => existsSync(p)) || join(mainRoot, 'xiahua-desktop', 'package.json')

  const dshPkgCandidates = [
    envDshDir ? join(envDshDir, 'package.json') : '',
    envDshDir ? join(envDshDir, 'apps', 'cli', 'package.json') : '',
    join(mainRoot, 'dsh-runtime', 'package.json'),
    join(mainRoot, 'deepseek-harness', 'apps', 'cli', 'package.json'),
    join(mainRoot, 'deepseek-harness', 'package.json'),
  ].filter(Boolean)

  const appVersion = stripVersionPrefix(process.env.XIAHUA_APP_VERSION)
    || readPackageJsonField(desktopPkg, (p) => p?.version)
    || '1.2.4'
  const electronVersion = stripVersionPrefix(process.env.XIAHUA_ELECTRON_VERSION)
    || stripVersionPrefix(
      readPackageJsonField(desktopPkg, (p) => p?.devDependencies?.electron || p?.dependencies?.electron),
    )
    || (process.versions?.electron || 'unknown')
  const univerVersion = stripVersionPrefix(process.env.XIAHUA_UNIVER_VERSION)
    || stripVersionPrefix(
      readPackageJsonField(desktopPkg, (p) => p?.dependencies?.['@univerjs/presets']),
    )
    || 'unknown'
  const exceljsVersion = stripVersionPrefix(process.env.XIAHUA_EXCELJS_VERSION)
    || stripVersionPrefix(
      readPackageJsonField(desktopPkg, (p) => p?.dependencies?.exceljs),
    )
    || 'unknown'
  let dshVersion = 'unknown'
  for (const cand of dshPkgCandidates) {
    const v = readPackageJsonField(cand, (p) => p?.version)
    if (v) {
      dshVersion = v
      break
    }
  }

  return {
    appName: '虾滑（XiaHua）',
    appVersion,
    dshVersion,
    electronVersion,
    univerVersion,
    exceljsVersion,
    nodeVersion: process.version.replace(/^v/i, ''),
    platform: process.platform,
    arch: process.arch,
    repo: DEFAULT_GITHUB_REPO,
    repoUrl: GITHUB_REPO_URL,
    releasesUrl: GITHUB_RELEASES_URL,
    licenseUrl: GITHUB_LICENSE_URL,
    commercialIssueUrl: GITHUB_COMMERCIAL_ISSUE_URL,
    updatesDir: join(dataDir, 'updates'),
    statePath: join(dataDir, 'xiahua-update-state.json'),
    licenseTitle: '非商用署名 + NO CLAUDE 半开源许可协议（双轨授权）',
    copyright: 'Copyright © 2026 gumustudio',
  }
}

interface ParsedSemver {
  major: number
  minor: number
  patch: number
  prerelease: Array<number | string>
}

export function parseSemver(raw: string): ParsedSemver {
  const cleaned = cleanString(raw).replace(/^[vV]/, '').split('+')[0] || '0.0.0'
  const dashIdx = cleaned.indexOf('-')
  const corePart = dashIdx >= 0 ? cleaned.slice(0, dashIdx) : cleaned
  const prePart = dashIdx >= 0 ? cleaned.slice(dashIdx + 1) : ''

  const nums = corePart.split('.').map((seg) => {
    const n = Number.parseInt(seg, 10)
    return Number.isFinite(n) && n >= 0 ? n : 0
  })

  const prerelease: Array<number | string> = prePart
    ? prePart.split('.').filter(Boolean).map((id) => (/^\d+$/.test(id) ? Number.parseInt(id, 10) : id.toLowerCase()))
    : []

  return {
    major: nums[0] || 0,
    minor: nums[1] || 0,
    patch: nums[2] || 0,
    prerelease,
  }
}

/**
 * 语义版本号比对（遵循 SemVer 2.0.0 规则）：
 * 返回正数表示 a > b，负数表示 a < b，0 表示相等。
 * 正式版高于同主次修订号的预发布版（如 `2.0.0` > `2.0.0-m0.1`）。
 */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a)
  const pb = parseSemver(b)
  if (pa.major !== pb.major) return pa.major - pb.major
  if (pa.minor !== pb.minor) return pa.minor - pb.minor
  if (pa.patch !== pb.patch) return pa.patch - pb.patch

  const aPre = pa.prerelease
  const bPre = pb.prerelease
  if (aPre.length === 0 && bPre.length === 0) return 0
  if (aPre.length === 0) return 1
  if (bPre.length === 0) return -1

  const len = Math.max(aPre.length, bPre.length)
  for (let i = 0; i < len; i++) {
    if (i >= aPre.length) return -1
    if (i >= bPre.length) return 1
    const av = aPre[i]
    const bv = bPre[i]
    if (av === bv) continue
    if (typeof av === 'number' && typeof bv === 'number') return av - bv
    if (typeof av === 'number') return -1
    if (typeof bv === 'number') return 1
    return av < bv ? -1 : 1
  }
  return 0
}

export function pickRecommendedAsset(assets: ReleaseAssetInfo[], platform = process.platform): ReleaseAssetInfo | null {
  if (!Array.isArray(assets) || assets.length === 0) return null

  const scoreAsset = (asset: ReleaseAssetInfo): number => {
    const lower = asset.name.toLowerCase()
    if (lower.endsWith('.sha256') || lower.endsWith('.sig') || lower.endsWith('.asc') || lower.endsWith('.blockmap') || lower.endsWith('.yml')) {
      return -100
    }
    if (platform === 'win32') {
      if (lower.endsWith('.exe') && /setup|install|xiahua/i.test(lower)) return 100
      if (lower.endsWith('.exe')) return 90
      if (lower.endsWith('.msi')) return 85
      if (lower.endsWith('.msix')) return 75
      if (lower.endsWith('.zip') && /win|x64|windows|xiahua/i.test(lower)) return 65
      if (lower.endsWith('.zip')) return 50
      return 10
    }
    if (platform === 'darwin') {
      if (lower.endsWith('.dmg')) return 100
      if (lower.endsWith('.pkg')) return 90
      if (lower.endsWith('.zip') && /mac|darwin|arm64|x64/i.test(lower)) return 70
      return 10
    }
    if (lower.endsWith('.appimage')) return 100
    if (lower.endsWith('.deb')) return 90
    if (lower.endsWith('.tar.gz')) return 70
    return 10
  }

  let best: ReleaseAssetInfo | null = null
  let bestScore = -1
  for (const asset of assets) {
    const score = scoreAsset(asset)
    if (score > bestScore) {
      bestScore = score
      best = asset
    }
  }
  return bestScore > 0 ? best : null
}

function getApiBaseOverride(): string {
  return cleanString(process.env.XIAHUA_UPDATE_API_BASE).replace(/\/+$/, '')
}

export function isAllowedDownloadUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl)
    const apiOverride = getApiBaseOverride()
    if (apiOverride) {
      const overrideOrigin = new URL(apiOverride).origin
      if (parsed.origin === overrideOrigin) return true
    }
    if (parsed.protocol !== 'https:') return false
    const host = parsed.hostname.toLowerCase()
    return ALLOWED_GITHUB_HOSTS.has(host) || host.endsWith('.githubusercontent.com')
  } catch {
    return false
  }
}

export function isAllowedExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'https:') return false
    const host = parsed.hostname.toLowerCase()
    return host === 'github.com' && parsed.pathname.toLowerCase().startsWith(`/${DEFAULT_GITHUB_REPO.toLowerCase()}`)
  } catch {
    return false
  }
}

function sanitizeSegment(raw: string, fallback: string): string {
  const base = basename(String(raw || '').replace(/\\/g, '/'))
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 120)
  return base || fallback
}

function hasAllowedInstallerExt(fileName: string): boolean {
  const lower = fileName.toLowerCase()
  if (lower.endsWith('.tar.gz')) return true
  return ALLOWED_INSTALLER_EXTS.has(extname(lower))
}

function atomicWriteJson(filePath: string, value: unknown): void {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`
  writeFileSync(tmpPath, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  try {
    renameSync(tmpPath, filePath)
  } catch {
    writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
    try { rmSync(tmpPath, { force: true }) } catch { /* ignore */ }
  }
}

function mapGitHubRelease(raw: any): RemoteReleaseInfo | null {
  if (!raw || typeof raw !== 'object') return null
  const tagName = cleanString(raw.tag_name)
  if (!tagName) return null
  const version = tagName.replace(/^[vV]/, '')
  const rawAssets = Array.isArray(raw.assets) ? raw.assets : []
  const assets: ReleaseAssetInfo[] = rawAssets
    .map((a: any) => ({
      name: cleanString(a?.name),
      size: Number(a?.size) || 0,
      downloadUrl: cleanString(a?.browser_download_url),
      digest: cleanString(a?.digest),
      contentType: cleanString(a?.content_type) || 'application/octet-stream',
    }))
    .filter((a: ReleaseAssetInfo) => Boolean(a.name) && isAllowedDownloadUrl(a.downloadUrl))

  return {
    tagName,
    version,
    name: cleanString(raw.name) || tagName,
    publishedAt: cleanString(raw.published_at || raw.created_at),
    htmlUrl: cleanString(raw.html_url) || `${GITHUB_RELEASES_URL}/tag/${encodeURIComponent(tagName)}`,
    body: typeof raw.body === 'string' ? raw.body.trim().slice(0, 8000) : '',
    prerelease: Boolean(raw.prerelease),
    recommendedAsset: pickRecommendedAsset(assets),
    assets,
  }
}

// 使用发布方的摘要核对完整性。旧版 API 缺少 digest 时读取同名校验文件。
async function expectedDigest(release: RemoteReleaseInfo, asset: ReleaseAssetInfo, signal: AbortSignal) {
  const supplied = /^sha256:([a-f0-9]{64})$/i.exec(asset.digest || '')
  if (supplied) return supplied[1].toLowerCase()
  const sidecar = release.assets.find(a => a.name === asset.name + '.sha256')
  if (sidecar && isAllowedDownloadUrl(sidecar.downloadUrl) && sidecar.size > 0 && sidecar.size <= 4096) {
    const res = await fetch(sidecar.downloadUrl, { signal })
    if (res.ok) {
      const [hash, name] = (await res.text()).trim().split(/\s+\*?/, 2)
      if (/^[a-f0-9]{64}$/i.test(hash) && (!name || name === asset.name)) return hash.toLowerCase()
    }
  }
  throw new Error('发布文件缺少可用的 SHA-256 校验值，请重新检查更新')
}

function hashInstaller(file: string): string {
  const fd = openSync(file, 'r')
  try {
    const hash = createHash('sha256')
    const chunk = Buffer.allocUnsafe(1024 * 1024)
    let count
    while ((count = readSync(fd, chunk, 0, chunk.length, null)) > 0) hash.update(chunk.subarray(0, count))
    return hash.digest('hex')
  } finally { closeSync(fd) }
}

function openExternalViaOs(target: string): void {
  if (process.platform === 'win32') {
    const child = spawn('cmd.exe', ['/c', 'start', '', target], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    })
    child.unref()
  } else if (process.platform === 'darwin') {
    const child = spawn('open', [target], { detached: true, stdio: 'ignore' })
    child.unref()
  } else {
    const child = spawn('xdg-open', [target], { detached: true, stdio: 'ignore' })
    child.unref()
  }
}

function revealFileInExplorer(filePath: string): void {
  if (process.platform === 'win32') {
    const child = spawn('explorer.exe', [`/select,${filePath}`], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    })
    child.unref()
  } else {
    openExternalViaOs(dirname(filePath))
  }
}

export class XiaHuaUpdaterService {
  readonly runtimeInfo: AppRuntimeInfo
  readonly dshHome: string
  readonly statePath: string
  readonly updatesDir: string

  private state: UpdatePersistedState
  private checking = false
  private downloadProgress: DownloadProgressState = {
    status: 'idle',
    version: '',
    fileName: '',
    receivedBytes: 0,
    totalBytes: 0,
    percent: 0,
    speedBps: 0,
    error: '',
  }
  private activeDownloadAbort: AbortController | null = null
  private readonly listeners = new Set<(snapshot: any) => void>()

  constructor(dataDir = resolveDataDir()) {
    this.dshHome = dataDir
    this.runtimeInfo = collectAppRuntimeInfo(dataDir)
    this.statePath = this.runtimeInfo.statePath
    this.updatesDir = this.runtimeInfo.updatesDir
    this.state = this.loadState()
    this.pruneStaleUpdates()
  }

  /**
   * 自动清理已安装完成的历史更新包目录（版本 <= 当前运行版本）及残留 .part 碎片，
   * 避免 AppData/XiaHua/updates 随版本迭代持续堆积数百 MB 废旧安装包。
   */
  pruneStaleUpdates(keepTag?: string): number {
    if (!existsSync(this.updatesDir)) return 0
    let removedCount = 0
    try {
      const currentVer = this.runtimeInfo.appVersion
      for (const ent of readdirSync(this.updatesDir, { withFileTypes: true })) {
        const full = join(this.updatesDir, ent.name)
        if (keepTag && ent.name === keepTag) continue
        if (ent.isFile() && /\.part-/i.test(ent.name)) {
          try { rmSync(full, { force: true }); removedCount++ } catch { /* ignore */ }
          continue
        }
        if (ent.isDirectory()) {
          const isInstalledOrOlder = compareSemver(ent.name, currentVer) <= 0
          const isSupersededByNewDownload = Boolean(keepTag && ent.name !== keepTag)
          if (isInstalledOrOlder || isSupersededByNewDownload) {
            try { rmSync(full, { recursive: true, force: true }); removedCount++ } catch { /* ignore */ }
          }
        }
      }
      if (
        this.state.downloadedFile
        && (
          !existsSync(this.state.downloadedFile.filePath)
          || compareSemver(this.state.downloadedFile.version, currentVer) <= 0
        )
      ) {
        this.state.downloadedFile = null
        this.saveState()
      }
    } catch {
      // ignore cleanup failures
    }
    return removedCount
  }

  private loadState(): UpdatePersistedState {
    try {
      if (!existsSync(this.statePath)) {
        return { ...DEFAULT_STATE }
      }
      const raw = JSON.parse(readFileSync(this.statePath, 'utf8'))
      const hours = Number(raw?.checkIntervalHours)
      const downloaded = raw?.downloadedFile && typeof raw.downloadedFile === 'object'
        && raw.downloadedFile.verified === true
        && typeof raw.downloadedFile.filePath === 'string' && existsSync(raw.downloadedFile.filePath)
        ? raw.downloadedFile
        : null

      return {
        version: 1,
        repo: DEFAULT_GITHUB_REPO,
        autoCheckEnabled: raw?.autoCheckEnabled !== false,
        checkIntervalHours: ALLOWED_INTERVAL_HOURS.has(hours) ? hours : 6,
        includePrerelease: Boolean(raw?.includePrerelease),
        skippedVersion: cleanString(raw?.skippedVersion),
        lastCheckedAt: cleanString(raw?.lastCheckedAt),
        lastCheckStatus: cleanString(raw?.lastCheckStatus) as UpdateCheckStatus || 'idle',
        lastError: cleanString(raw?.lastError),
        latestRelease: raw?.latestRelease && typeof raw.latestRelease === 'object' ? raw.latestRelease : null,
        downloadedFile: downloaded,
      }
    } catch {
      return { ...DEFAULT_STATE }
    }
  }

  private saveState(): void {
    atomicWriteJson(this.statePath, this.state)
  }

  subscribe(listener: (snapshot: any) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private emitChange(): void {
    const snap = this.getSnapshot()
    for (const fn of [...this.listeners]) {
      try { fn(snap) } catch { /* ignore listener errors */ }
    }
  }

  private refreshDownloadedFilePresence(): void {
    if (this.state.downloadedFile && !existsSync(this.state.downloadedFile.filePath)) {
      this.state.downloadedFile = null
      this.saveState()
    }
  }

  getSnapshot() {
    this.refreshDownloadedFilePresence()
    const latest = this.state.latestRelease
    const hasNewer = Boolean(latest && compareSemver(latest.version, this.runtimeInfo.appVersion) > 0)
    const isDownloadedForLatest = Boolean(
      latest
      && this.state.downloadedFile
      && this.state.downloadedFile.version === latest.version
      && existsSync(this.state.downloadedFile.filePath),
    )

    return {
      runtime: this.runtimeInfo,
      checking: this.checking,
      state: { ...this.state },
      hasNewer,
      isDownloadedForLatest,
      download: { ...this.downloadProgress },
    }
  }

  updatePreferences(patch: {
    autoCheckEnabled?: boolean
    checkIntervalHours?: number
    includePrerelease?: boolean
  }) {
    let changed = false
    if (typeof patch.autoCheckEnabled === 'boolean' && patch.autoCheckEnabled !== this.state.autoCheckEnabled) {
      this.state.autoCheckEnabled = patch.autoCheckEnabled
      changed = true
    }
    if (patch.checkIntervalHours !== undefined) {
      const h = Number(patch.checkIntervalHours)
      if (ALLOWED_INTERVAL_HOURS.has(h) && h !== this.state.checkIntervalHours) {
        this.state.checkIntervalHours = h
        changed = true
      }
    }
    if (typeof patch.includePrerelease === 'boolean' && patch.includePrerelease !== this.state.includePrerelease) {
      this.state.includePrerelease = patch.includePrerelease
      changed = true
    }
    if (changed) {
      this.saveState()
      this.emitChange()
    }
    return this.getSnapshot()
  }

  skipVersion(version: string) {
    this.state.skippedVersion = cleanString(version)
    if (
      this.state.latestRelease
      && this.state.skippedVersion
      && this.state.latestRelease.version === this.state.skippedVersion
      && this.state.lastCheckStatus === 'has-update'
    ) {
      this.state.lastCheckStatus = 'skipped'
    }
    this.saveState()
    this.emitChange()
    return this.getSnapshot()
  }

  clearSkippedVersion() {
    this.state.skippedVersion = ''
    if (
      this.state.latestRelease
      && compareSemver(this.state.latestRelease.version, this.runtimeInfo.appVersion) > 0
    ) {
      this.state.lastCheckStatus = 'has-update'
    }
    this.saveState()
    this.emitChange()
    return this.getSnapshot()
  }

  isDueForAutoCheck(nowMs = Date.now()): boolean {
    if (!this.state.autoCheckEnabled) return false
    if (!this.state.lastCheckedAt) return true
    const lastMs = Date.parse(this.state.lastCheckedAt)
    if (!Number.isFinite(lastMs)) return true
    return nowMs - lastMs >= this.state.checkIntervalHours * 60 * 60 * 1000
  }

  async checkForUpdates(options: { manual?: boolean } = {}) {
    const manual = Boolean(options.manual)
    if (this.checking) {
      return this.getSnapshot()
    }
    if (!manual && !this.isDueForAutoCheck()) {
      return this.getSnapshot()
    }

    this.checking = true
    this.emitChange()

    const apiBase = getApiBaseOverride() || 'https://api.github.com'
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': `XiaHuaForGameDesigner/${this.runtimeInfo.appVersion}`,
      'X-GitHub-Api-Version': '2022-11-28',
    }
    const ghToken = cleanString(process.env.GITHUB_TOKEN)
    if (ghToken && !getApiBaseOverride()) {
      headers.Authorization = `Bearer ${ghToken}`
    }

    try {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS)
      let release: RemoteReleaseInfo | null = null

      try {
        if (!this.state.includePrerelease) {
          const url = `${apiBase}/repos/${this.state.repo}/releases/latest`
          const res = await fetch(url, { headers, signal: controller.signal })
          if (res.status === 404) {
            release = null
          } else if (!res.ok) {
            throw new Error(formatGitHubHttpError(res.status, res.headers.get('x-ratelimit-remaining')))
          } else {
            const payload = await res.json()
            release = mapGitHubRelease(payload)
          }
        } else {
          const url = `${apiBase}/repos/${this.state.repo}/releases?per_page=10`
          const res = await fetch(url, { headers, signal: controller.signal })
          if (res.status === 404) {
            release = null
          } else if (!res.ok) {
            throw new Error(formatGitHubHttpError(res.status, res.headers.get('x-ratelimit-remaining')))
          } else {
            const list = await res.json()
            if (Array.isArray(list)) {
              const firstPublished = list.find((item: any) => item && !item.draft)
              release = firstPublished ? mapGitHubRelease(firstPublished) : null
            }
          }
        }
      } finally {
        clearTimeout(timer)
      }

      const checkedAt = new Date().toISOString()
      this.state.lastCheckedAt = checkedAt
      this.state.lastError = ''
      this.state.latestRelease = release

      if (!release) {
        this.state.lastCheckStatus = 'no-release'
      } else {
        const cmp = compareSemver(release.version, this.runtimeInfo.appVersion)
        if (cmp > 0) {
          this.state.lastCheckStatus =
            !manual && this.state.skippedVersion && this.state.skippedVersion === release.version
              ? 'skipped'
              : 'has-update'
        } else {
          this.state.lastCheckStatus = 'up-to-date'
        }
      }

      this.saveState()
    } catch (err: any) {
      this.state.lastCheckedAt = new Date().toISOString()
      this.state.lastCheckStatus = 'error'
      this.state.lastError = err?.name === 'AbortError'
        ? '连接 GitHub Releases 超时（请检查网络或代理设置后重试）'
        : (err?.message || String(err))
      this.saveState()
    } finally {
      this.checking = false
      this.emitChange()
    }

    return this.getSnapshot()
  }

  async downloadLatestInstaller(assetName?: string) {
    if (this.activeDownloadAbort) {
      return this.getSnapshot()
    }
    const release = this.state.latestRelease
    if (!release) {
      throw new Error('当前没有可下载的 Release 版本，请先检查更新')
    }

    const asset = assetName
      ? release.assets.find((a) => a.name === assetName)
      : (release.recommendedAsset || release.assets[0] || null)

    if (!asset) {
      throw new Error('该 Release 未附带当前平台的安装包资产，请前往 GitHub Release 页面手动查看')
    }
    if (!isAllowedDownloadUrl(asset.downloadUrl)) {
      throw new Error('拒绝下载非 GitHub 官方域名的安装包链接')
    }
    if (!hasAllowedInstallerExt(asset.name)) {
      throw new Error(`不支持的安装包文件类型：${asset.name}`)
    }

    const safeTag = sanitizeSegment(release.tagName, 'latest')
    const safeFile = sanitizeSegment(asset.name, 'xiahua-installer.exe')
    const targetDir = resolve(this.updatesDir, safeTag)
    const targetPath = resolve(targetDir, safeFile)
    const dirPrefix = this.updatesDir.endsWith(sep) ? this.updatesDir : `${this.updatesDir}${sep}`
    if (!targetPath.startsWith(dirPrefix)) {
      throw new Error('拒绝写入 updates 目录之外的路径')
    }

    mkdirSync(targetDir, { recursive: true })
    // 下载新版本前同步清理已过时的旧版本缓存目录，确保 updates/ 下至多保留当前待安装版本
    this.pruneStaleUpdates(safeTag)
    const partPath = `${targetPath}.part-${process.pid}-${Date.now()}`

    const abortController = new AbortController()
    this.activeDownloadAbort = abortController
    const timeout = setTimeout(() => abortController.abort(), DOWNLOAD_TIMEOUT_MS)

    this.downloadProgress = {
      status: 'downloading',
      version: release.version,
      fileName: safeFile,
      receivedBytes: 0,
      totalBytes: asset.size || 0,
      percent: 0,
      speedBps: 0,
      error: '',
    }
    this.emitChange()

    const startedAt = Date.now()
    let lastEmitAt = 0

    try {
      const expected = await expectedDigest(release, asset, abortController.signal)
      const res = await fetch(asset.downloadUrl, {
        headers: { 'User-Agent': `XiaHuaForGameDesigner/${this.runtimeInfo.appVersion}` },
        redirect: 'follow',
        signal: abortController.signal,
      })
      if (!res.ok || !res.body) {
        throw new Error(`下载安装包失败（HTTP ${res.status}）`)
      }

      const headerLen = Number(res.headers.get('content-length')) || 0
      const totalBytes = asset.size
      if (!Number.isSafeInteger(totalBytes) || totalBytes <= 0 || (headerLen && headerLen !== totalBytes)) {
        await res.body.cancel()
        throw new Error('安装包大小与发布信息不符')
      }
      this.downloadProgress.totalBytes = totalBytes

      const hash = createHash('sha256')
      let receivedBytes = 0
      const notify = (size: number) => {
        receivedBytes += size
        const now = Date.now()
        if (now - lastEmitAt >= 200) {
          lastEmitAt = now
          const elapsedSec = Math.max(0.1, (now - startedAt) / 1000)
          this.downloadProgress = {
            status: 'downloading',
            version: release.version,
            fileName: safeFile,
            receivedBytes,
            totalBytes,
            percent: totalBytes > 0 ? Math.min(99, Math.round((receivedBytes / totalBytes) * 100)) : 0,
            speedBps: Math.round(receivedBytes / elapsedSec),
            error: '',
          }
          this.emitChange()
        }
      }
      await pipeline(res.body, async function* (source) {
        for await (const chunk of source) {
          const buf = Buffer.from(chunk)
          if (receivedBytes + buf.length > totalBytes) throw new Error('安装包大小超出发布信息')
          hash.update(buf)
          notify(buf.length)
          yield buf
        }
      }, createWriteStream(partPath, { flags: 'wx' }), { signal: abortController.signal })
      const finalSha = hash.digest('hex')
      if (receivedBytes !== totalBytes || statSync(partPath).size !== totalBytes || finalSha !== expected) {
        throw new Error('下载不完整或 SHA-256 校验失败，请重新下载')
      }
      abortController.signal.throwIfAborted()
      renameSync(partPath, targetPath)
      const finalSize = statSync(targetPath).size
      this.state.downloadedFile = {
        version: release.version,
        tagName: release.tagName,
        fileName: safeFile,
        filePath: targetPath,
        size: finalSize,
        sha256: finalSha,
        verified: true,
        downloadedAt: new Date().toISOString(),
      }
      this.saveState()

      this.downloadProgress = {
        status: 'downloaded',
        version: release.version,
        fileName: safeFile,
        receivedBytes: finalSize,
        totalBytes: finalSize,
        percent: 100,
        speedBps: 0,
        error: '',
      }
      this.emitChange()
      return this.getSnapshot()
    } catch (err: any) {
      try { if (existsSync(partPath)) rmSync(partPath, { force: true }) } catch { /* ignore */ }
      const isCancelled = abortController.signal.aborted && err?.name === 'AbortError'
      this.downloadProgress = {
        status: isCancelled ? 'cancelled' : 'error',
        version: release.version,
        fileName: safeFile,
        receivedBytes: this.downloadProgress.receivedBytes,
        totalBytes: this.downloadProgress.totalBytes,
        percent: 0,
        speedBps: 0,
        error: isCancelled ? '已取消下载' : (err?.message || String(err)),
      }
      this.emitChange()
      if (!isCancelled) throw err
      return this.getSnapshot()
    } finally {
      clearTimeout(timeout)
      if (this.activeDownloadAbort === abortController) {
        this.activeDownloadAbort = null
      }
    }
  }

  cancelDownload() {
    if (this.activeDownloadAbort) {
      this.activeDownloadAbort.abort()
      return { ok: true, cancelled: true }
    }
    return { ok: true, cancelled: false }
  }

  launchDownloadedInstaller() {
    this.refreshDownloadedFilePresence()
    const info = this.state.downloadedFile
    if (!info || !existsSync(info.filePath)) {
      throw new Error('尚未找到已下载的安装包，请先重新下载')
    }
    const resolvedPath = resolve(info.filePath)
    const dirPrefix = this.updatesDir.endsWith(sep) ? this.updatesDir : `${this.updatesDir}${sep}`
    if (!resolvedPath.startsWith(dirPrefix)) {
      throw new Error('拒绝启动非更新目录内的文件')
    }
    if (!hasAllowedInstallerExt(info.fileName)) {
      throw new Error(`不允许直接启动的文件类型：${info.fileName}`)
    }

    if (!info.verified || statSync(resolvedPath).size !== info.size || hashInstaller(resolvedPath) !== info.sha256) {
      this.state.downloadedFile = null
      this.saveState()
      throw new Error('下载后的文件发生变化，校验失败，请重新下载')
    }
    const lower = info.fileName.toLowerCase()
    if (lower.endsWith('.zip') || lower.endsWith('.tar.gz')) {
      revealFileInExplorer(resolvedPath)
      return {
        ok: true,
        action: 'revealed',
        filePath: resolvedPath,
        message: '已为您在资源管理器中定位压缩包，请解压覆盖或按包内说明完成安装。',
      }
    }

    openExternalViaOs(resolvedPath)
    return {
      ok: true,
      action: 'launched',
      filePath: resolvedPath,
      message: '已启动安装包向导；安装时如提示文件占用，请先从系统托盘彻底退出虾滑后再继续。',
    }
  }

  openUpdatesFolder() {
    mkdirSync(this.updatesDir, { recursive: true })
    if (this.state.downloadedFile && existsSync(this.state.downloadedFile.filePath)) {
      revealFileInExplorer(this.state.downloadedFile.filePath)
      return { ok: true, path: this.state.downloadedFile.filePath }
    }
    openExternalViaOs(this.updatesDir)
    return { ok: true, path: this.updatesDir }
  }

  openRepoExternalUrl(rawUrl: string) {
    if (!isAllowedExternalUrl(rawUrl)) {
      throw new Error('仅允许打开本项目 GitHub 仓库相关链接')
    }
    openExternalViaOs(rawUrl)
    return { ok: true, url: rawUrl }
  }
}

function formatGitHubHttpError(status: number, rateRemaining: string | null): string {
  if (status === 403 && rateRemaining === '0') {
    return 'GitHub API 匿名请求已触发每小时限流，请稍后再试（或配置环境变量 GITHUB_TOKEN 提升额度）'
  }
  return `GitHub Releases 接口返回异常（HTTP ${status}）`
}
