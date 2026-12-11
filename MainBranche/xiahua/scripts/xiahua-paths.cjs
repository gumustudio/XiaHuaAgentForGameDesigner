'use strict';

/**
 * 虾滑 V2 统一用户数据目录解析与平滑迁移模块（单一事实源）。
 *
 * 规范布局（Windows 默认 C:\Users\<用户名>\AppData\Roaming\XiaHua\）：
 *   <XIAHUA_DATA_DIR>/
 *   ├── dsh-home/                   # DSH_HOME（profiles、已装插件、连接器、会话、定时任务、凭据）
 *   ├── compile-cache/              # NODE_COMPILE_CACHE（Node V8 字节码编译缓存）
 *   ├── xiahua-settings.json        # 虾滑项目环境与策划表格设置
 *   ├── skills/                     # 用户自定义 Skill 目录（只读内置 Skill 保留在应用安装目录 xiahua/skills/）
 *   ├── xiahua-skills-state.json    # Skill 启停与触发方式状态
 *   ├── memory/                     # 虾滑原生长期记忆与 AutoDream 游标
 *   ├── knowledge/                  # 预留知识库文档目录
 *   │   └── cache/                  # 预留知识库检索索引缓存
 *   ├── tables-cache/               # 表格工作台缓存（完全不污染游戏工程目录）
 *   │   ├── xiahua-recent-tables.json
 *   │   ├── xiahua-open-tables-lock.json
 *   │   ├── indexes/                # 跨表毫秒级索引缓存
 *   │   └── backups/                # 改表前自动快照与撤回历史
 *   ├── xiahua-update-state.json    # GitHub Release 自动更新状态
 *   └── updates/                    # 已下载的安装包缓存
 *
 * 测试隔离：
 *   设置环境变量 XIAHUA_USER_DATA_DIR 或 XIAHUA_DATA_DIR 可将全部数据定向到独立临时目录；
 *   设置环境变量 XIAHUA_LEGACY_DATA_DIR 可定向老版虾滑只读检测目录（默认为 %APPDATA%\xiahua-excel-lite）。
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const APP_DATA_DIRNAME = 'XiaHua';
const LEGACY_APP_DATA_DIRNAME = 'xiahua-excel-lite';
const MIGRATION_MARKER_FILENAME = '.migrated-from-repo-dsh-home.json';

function cleanString(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function resolveDefaultAppDataRoot() {
  if (process.platform === 'win32') {
    const appData = cleanString(process.env.APPDATA);
    if (appData) return path.resolve(appData);
    return path.join(os.homedir(), 'AppData', 'Roaming');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support');
  }
  const xdgConfig = cleanString(process.env.XDG_CONFIG_HOME);
  if (xdgConfig) return path.resolve(xdgConfig);
  return path.join(os.homedir(), '.config');
}

function resolveDefaultXiaHuaDataDir() {
  return path.join(resolveDefaultAppDataRoot(), APP_DATA_DIRNAME);
}

function resolveXiaHuaDataDir(options = {}) {
  const fromOption = cleanString(options.dataDir);
  if (fromOption) return path.resolve(fromOption);

  const fromDataEnv = cleanString(process.env.XIAHUA_DATA_DIR);
  if (fromDataEnv) return path.resolve(fromDataEnv);

  const fromUserDataEnv = cleanString(process.env.XIAHUA_USER_DATA_DIR);
  if (fromUserDataEnv) return path.resolve(fromUserDataEnv);

  return resolveDefaultXiaHuaDataDir();
}

function normalizePathForCompare(p) {
  const resolved = path.resolve(String(p || ''));
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isIsolatedUserDataOverride(options = {}) {
  if (options.isolated === true) return true;
  const resolvedDataDir = resolveXiaHuaDataDir(options);
  const defaultDataDir = resolveDefaultXiaHuaDataDir();
  return normalizePathForCompare(resolvedDataDir) !== normalizePathForCompare(defaultDataDir);
}

function resolveLegacyAppDataDir(options = {}) {
  const fromOption = cleanString(options.legacyDir);
  if (fromOption) return path.resolve(fromOption);

  const fromEnv = cleanString(process.env.XIAHUA_LEGACY_DATA_DIR);
  if (fromEnv) return path.resolve(fromEnv);

  return path.join(resolveDefaultAppDataRoot(), LEGACY_APP_DATA_DIRNAME);
}

function resolveXiaHuaPaths(options = {}) {
  const dataDir = resolveXiaHuaDataDir(options);
  const explicitDshHome = cleanString(options.dshHome) || cleanString(process.env.DSH_HOME);
  const dshHome = explicitDshHome ? path.resolve(explicitDshHome) : path.join(dataDir, 'dsh-home');
  const tablesCacheDir = path.join(dataDir, 'tables-cache');
  const knowledgeDir = path.join(dataDir, 'knowledge');

  return Object.freeze({
    dataDir,
    dshHome,
    compileCacheDir: path.join(dataDir, 'compile-cache'),
    settingsFile: path.join(dataDir, 'xiahua-settings.json'),
    userSkillsDir: path.join(dataDir, 'skills'),
    skillsStateFile: path.join(dataDir, 'xiahua-skills-state.json'),
    memoryDir: path.join(dataDir, 'memory'),
    knowledgeDir,
    knowledgeCacheDir: path.join(knowledgeDir, 'cache'),
    tablesCacheDir,
    recentTablesFile: path.join(tablesCacheDir, 'xiahua-recent-tables.json'),
    tableIndexesDir: path.join(tablesCacheDir, 'indexes'),
    tableLockFile: path.join(tablesCacheDir, 'xiahua-open-tables-lock.json'),
    tableBackupsDir: path.join(tablesCacheDir, 'backups'),
    updateStateFile: path.join(dataDir, 'xiahua-update-state.json'),
    updatesDir: path.join(dataDir, 'updates'),
    migrationMarkerFile: path.join(dataDir, MIGRATION_MARKER_FILENAME),
    legacyAppDataDir: resolveLegacyAppDataDir(options),
  });
}

function ensureXiaHuaDataDirs(pathsInput) {
  const paths = pathsInput || resolveXiaHuaPaths();
  const dirs = [
    paths.dataDir,
    paths.dshHome,
    paths.compileCacheDir,
    paths.userSkillsDir,
    paths.memoryDir,
    paths.knowledgeDir,
    paths.knowledgeCacheDir,
    paths.tablesCacheDir,
    paths.tableIndexesDir,
    paths.tableBackupsDir,
    paths.updatesDir,
  ];
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
  return paths;
}

function existsOrLink(targetPath) {
  try {
    fs.lstatSync(targetPath);
    return true;
  } catch {
    return false;
  }
}

function copyFileIfMissing(srcFile, dstFile) {
  if (!fs.existsSync(srcFile)) return false;
  if (existsOrLink(dstFile)) return false;
  fs.mkdirSync(path.dirname(dstFile), { recursive: true });
  fs.copyFileSync(srcFile, dstFile);
  return true;
}

function copyDirMergeMissing(srcDir, dstDir, stats) {
  if (!fs.existsSync(srcDir)) return false;
  let copiedAny = false;
  fs.mkdirSync(dstDir, { recursive: true });

  let entries;
  try {
    entries = fs.readdirSync(srcDir);
  } catch {
    return false;
  }

  for (const entryName of entries) {
    const srcItem = path.join(srcDir, entryName);
    const dstItem = path.join(dstDir, entryName);

    let st;
    try {
      st = fs.lstatSync(srcItem);
    } catch {
      continue;
    }

    if (st.isSymbolicLink()) {
      if (existsOrLink(dstItem)) continue;
      try {
        const rawTarget = fs.readlinkSync(srcItem);
        const resolvedTarget = path.resolve(path.dirname(srcItem), rawTarget);
        if (!fs.existsSync(resolvedTarget)) continue;
        const targetIsDir = fs.statSync(resolvedTarget).isDirectory();
        fs.mkdirSync(path.dirname(dstItem), { recursive: true });
        if (process.platform === 'win32' && targetIsDir) {
          fs.symlinkSync(resolvedTarget, dstItem, 'junction');
        } else {
          fs.symlinkSync(rawTarget, dstItem, targetIsDir ? 'dir' : 'file');
        }
        copiedAny = true;
        if (stats) stats.links += 1;
      } catch {
        // 忽略权限受限的符号链接，交由 ensureWebProfileSeeded 兜底重建
      }
      continue;
    }

    if (st.isDirectory()) {
      if (copyDirMergeMissing(srcItem, dstItem, stats)) {
        copiedAny = true;
      }
      continue;
    }

    if (st.isFile()) {
      if (existsOrLink(dstItem)) continue;
      try {
        fs.mkdirSync(path.dirname(dstItem), { recursive: true });
        fs.copyFileSync(srcItem, dstItem);
        copiedAny = true;
        if (stats) stats.files += 1;
      } catch {
        // 跳过瞬态占用文件
      }
    }
  }
  return copiedAny;
}

function rewriteTableHistoryBackupPaths(oldBackupsDir, newBackupsDir) {
  const historyPath = path.join(newBackupsDir, 'history.json');
  if (!fs.existsSync(historyPath)) return;
  try {
    const raw = JSON.parse(fs.readFileSync(historyPath, 'utf8'));
    if (!Array.isArray(raw)) return;
    const oldPrefixNorm = normalizePathForCompare(oldBackupsDir);
    let changed = false;
    const next = raw.map((rec) => {
      if (!rec || typeof rec.backupPath !== 'string' || !rec.backupPath.trim()) return rec;
      const curNorm = normalizePathForCompare(rec.backupPath);
      if (curNorm.startsWith(oldPrefixNorm)) {
        const rel = path.relative(oldBackupsDir, rec.backupPath);
        if (rel && !rel.startsWith('..')) {
          changed = true;
          return { ...rec, backupPath: path.join(newBackupsDir, rel) };
        }
      }
      return rec;
    });
    if (changed) {
      const tmp = `${historyPath}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
      fs.renameSync(tmp, historyPath);
    }
  } catch {
    // 忽略历史文件重写异常
  }
}

function writeJsonAtomic(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, filePath);
}

/**
 * 首次从开发期源码目录 `MainBranche/.dsh-home` 平滑迁移到标准化 `%APPDATA%\XiaHua\` 目录：
 * - 幂等：通过 `.migrated-from-repo-dsh-home.json` 标记，只执行一次；
 * - 无损：采用只增不覆盖复制，绝不删除源目录，绝不覆盖目标目录已有新数据；
 * - 测试隔离：当环境变量指向自定义隔离 `XIAHUA_USER_DATA_DIR` / `XIAHUA_DATA_DIR` 时默认跳过（除非显式 `force: true`）。
 */
function migrateRepoDshHomeIfNeeded(mainRoot, pathsInput, options = {}) {
  const paths = ensureXiaHuaDataDirs(pathsInput || resolveXiaHuaPaths(options));
  const force = Boolean(options.force);

  if (!force && isIsolatedUserDataOverride(options)) {
    return { migrated: false, reason: 'isolated-override', migratedItems: [] };
  }

  if (!force && fs.existsSync(paths.migrationMarkerFile)) {
    return { migrated: false, reason: 'already-migrated', migratedItems: [] };
  }

  const repoDshHome = path.resolve(options.repoDshHome || path.join(mainRoot, '.dsh-home'));
  if (!fs.existsSync(repoDshHome)) {
    return { migrated: false, reason: 'no-repo-dsh-home', migratedItems: [] };
  }

  if (normalizePathForCompare(repoDshHome) === normalizePathForCompare(paths.dshHome)) {
    return { migrated: false, reason: 'same-dir', migratedItems: [] };
  }

  const migratedItems = [];
  const stats = { files: 0, links: 0 };

  // 1. DSH 运行时核心目录与凭据 -> <XIAHUA_DATA_DIR>/dsh-home/
  const dshCoreFiles = [
    '.credentials.yaml',
    '.anonymous-user-id',
    'xiahua-profile-seed.json',
  ];
  for (const name of dshCoreFiles) {
    if (copyFileIfMissing(path.join(repoDshHome, name), path.join(paths.dshHome, name))) {
      migratedItems.push(`dsh-home/${name}`);
      stats.files += 1;
    }
  }
  const dshCoreDirs = ['profiles', 'sessions', 'storages'];
  for (const name of dshCoreDirs) {
    const src = path.join(repoDshHome, name);
    if (fs.existsSync(src) && copyDirMergeMissing(src, path.join(paths.dshHome, name), stats)) {
      migratedItems.push(`dsh-home/${name}/`);
    }
  }

  // 2. 虾滑设置 -> <XIAHUA_DATA_DIR>/xiahua-settings.json
  if (copyFileIfMissing(path.join(repoDshHome, 'xiahua-settings.json'), paths.settingsFile)) {
    migratedItems.push('xiahua-settings.json');
    stats.files += 1;
  }

  // 3. 虾滑用户 Skill -> <XIAHUA_DATA_DIR>/skills/ & xiahua-skills-state.json
  const oldSkillsDir = path.join(repoDshHome, 'xiahua-skills');
  if (fs.existsSync(oldSkillsDir) && copyDirMergeMissing(oldSkillsDir, paths.userSkillsDir, stats)) {
    migratedItems.push('skills/');
  }
  if (copyFileIfMissing(path.join(repoDshHome, 'xiahua-skills-state.json'), paths.skillsStateFile)) {
    migratedItems.push('xiahua-skills-state.json');
    stats.files += 1;
  }

  // 4. 虾滑原生长期记忆 -> <XIAHUA_DATA_DIR>/memory/
  const oldMemoryDir = path.join(repoDshHome, 'xiahua-memory');
  if (fs.existsSync(oldMemoryDir) && copyDirMergeMissing(oldMemoryDir, paths.memoryDir, stats)) {
    migratedItems.push('memory/');
  }

  // 5. 表格工作台缓存 -> <XIAHUA_DATA_DIR>/tables-cache/
  if (copyFileIfMissing(path.join(repoDshHome, 'xiahua-recent-tables.json'), paths.recentTablesFile)) {
    migratedItems.push('tables-cache/xiahua-recent-tables.json');
    stats.files += 1;
  }
  const oldIndexesDir = path.join(repoDshHome, 'table-indexes');
  if (fs.existsSync(oldIndexesDir) && copyDirMergeMissing(oldIndexesDir, paths.tableIndexesDir, stats)) {
    migratedItems.push('tables-cache/indexes/');
  }
  const oldAiBackupsDir = path.join(repoDshHome, 'table-backups');
  if (fs.existsSync(oldAiBackupsDir) && copyDirMergeMissing(oldAiBackupsDir, paths.tableBackupsDir, stats)) {
    rewriteTableHistoryBackupPaths(oldAiBackupsDir, paths.tableBackupsDir);
    migratedItems.push('tables-cache/backups/(table-backups)');
  }
  const oldEditorBackupsDir = path.join(repoDshHome, 'xiahua-table-backups');
  if (fs.existsSync(oldEditorBackupsDir) && copyDirMergeMissing(oldEditorBackupsDir, paths.tableBackupsDir, stats)) {
    migratedItems.push('tables-cache/backups/(xiahua-table-backups)');
  }

  // 6. 自动更新状态与安装包缓存 -> <XIAHUA_DATA_DIR>/
  if (copyFileIfMissing(path.join(repoDshHome, 'xiahua-update-state.json'), paths.updateStateFile)) {
    migratedItems.push('xiahua-update-state.json');
    stats.files += 1;
  }
  const oldUpdatesDir = path.join(repoDshHome, 'updates');
  if (fs.existsSync(oldUpdatesDir) && copyDirMergeMissing(oldUpdatesDir, paths.updatesDir, stats)) {
    migratedItems.push('updates/');
  }

  writeJsonAtomic(paths.migrationMarkerFile, {
    version: 1,
    migratedAt: new Date().toISOString(),
    source: repoDshHome,
    target: paths.dataDir,
    copiedFiles: stats.files,
    copiedLinks: stats.links,
    migratedItems,
  });

  return {
    migrated: true,
    reason: 'ok',
    source: repoDshHome,
    target: paths.dataDir,
    copiedFiles: stats.files,
    copiedLinks: stats.links,
    migratedItems,
  };
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  const mainRoot = path.resolve(__dirname, '..', '..');
  const paths = resolveXiaHuaPaths();
  if (argv.includes('--ensure')) {
    ensureXiaHuaDataDirs(paths);
  }
  if (argv.includes('--migrate')) {
    const res = migrateRepoDshHomeIfNeeded(mainRoot, paths);
    if (argv.includes('--json')) {
      console.log(JSON.stringify({ paths, migration: res }, null, 2));
      process.exit(0);
    }
  }
  if (argv.includes('--json')) {
    console.log(JSON.stringify(paths, null, 2));
  } else {
    console.log(paths.dataDir);
  }
}

module.exports = {
  APP_DATA_DIRNAME,
  LEGACY_APP_DATA_DIRNAME,
  resolveDefaultAppDataRoot,
  resolveDefaultXiaHuaDataDir,
  resolveXiaHuaDataDir,
  resolveLegacyAppDataDir,
  isIsolatedUserDataOverride,
  resolveXiaHuaPaths,
  ensureXiaHuaDataDirs,
  migrateRepoDshHomeIfNeeded,
};
