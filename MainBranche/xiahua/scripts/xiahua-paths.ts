/**
 * TypeScript ESM 薄封装，直接复用 `xiahua-paths.cjs` 统一路径解析与首启迁移逻辑。
 */
import pathsCjs from './xiahua-paths.cjs'

export interface XiaHuaPaths {
  readonly dataDir: string
  readonly dshHome: string
  readonly compileCacheDir: string
  readonly settingsFile: string
  readonly userSkillsDir: string
  readonly skillsStateFile: string
  readonly memoryDir: string
  readonly knowledgeDir: string
  readonly knowledgeCacheDir: string
  readonly tablesCacheDir: string
  readonly recentTablesFile: string
  readonly tableIndexesDir: string
  readonly tableLockFile: string
  readonly tableBackupsDir: string
  readonly updateStateFile: string
  readonly updatesDir: string
  readonly migrationMarkerFile: string
  readonly legacyAppDataDir: string
}

export interface ResolvePathsOptions {
  dataDir?: string
  dshHome?: string
  legacyDir?: string
  isolated?: boolean
}

export const APP_DATA_DIRNAME: string = pathsCjs.APP_DATA_DIRNAME
export const LEGACY_APP_DATA_DIRNAME: string = pathsCjs.LEGACY_APP_DATA_DIRNAME

export function resolveXiaHuaDataDir(options?: ResolvePathsOptions): string {
  return pathsCjs.resolveXiaHuaDataDir(options)
}

export function resolveLegacyAppDataDir(options?: ResolvePathsOptions): string {
  return pathsCjs.resolveLegacyAppDataDir(options)
}

export function resolveXiaHuaPaths(options?: ResolvePathsOptions): XiaHuaPaths {
  return pathsCjs.resolveXiaHuaPaths(options)
}

export function ensureXiaHuaDataDirs(paths?: XiaHuaPaths): XiaHuaPaths {
  return pathsCjs.ensureXiaHuaDataDirs(paths)
}
