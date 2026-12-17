'use strict';

/**
 * 虾滑 V2 Web Profile 幂等首启引导脚本（不修改 deepseek-harness 上游源码）
 *
 * 职责：
 * 1. 确保 $DSH_HOME/profiles/web 目录与基础文件存在；
 * 2. 首次启动时把 8 个官方内置可选实验包写入 dsh.profile.bundles（通过 xiahua-profile-seed.json 记录已种子项，
 *    绝不覆盖用户后续在「插件 -> 已安装」中的手动启停操作）；
 * 3. 首次启动时向 $DSH_HOME/profiles/web/cordis.patch.yml 写入 plugin-market 默认社区市场索引源
 *    （jsdelivr 镜像优先 + dshmarket 备用，绝不覆盖用户后续在「发现」页的自定义修改）；
 * 4. 可选（--install-community）：通过官方 `dsh plugin --profile web` 预装 2 款高频社区插件
 *    （dsh-mermaid / github:hherosoul/dsh-smart-charts；长期记忆已由原生 xiahua-memory 插件接管），
 *    并自动处理 pnpm allowBuilds 与 DSH 预发布版本兼容审批（allow-version）。
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const {
  resolveXiaHuaPaths,
  ensureXiaHuaDataDirs,
  migrateRepoDshHomeIfNeeded,
} = require('./xiahua-paths.cjs');

const CORE_BUNDLES = [
  '@deepseek-ai/dsh-base',
  '@deepseek-ai/dsh-web-app',
];

const DEFAULT_OFFICIAL_BUNDLES = [
  '@deepseek-ai/dsh-experimental-plugin-market-bundle',
  '@deepseek-ai/dsh-client-ui-connectors',
  '@deepseek-ai/dsh-experimental-auto-review',
  '@deepseek-ai/dsh-client-ui-sidechat',
  '@deepseek-ai/dsh-experimental-session-search',
  '@deepseek-ai/dsh-experimental-session-titles-bundle',
  '@deepseek-ai/dsh-session-auto-resume',
];

// 部分实验包位于 monorepo packages/experimental 下但尚未列入 apps/cli 运行时依赖，
// 通过相对本地仓库的目录联接挂载到 profiles/web（不修改 deepseek-harness 上游源码）
const LOCAL_WORKSPACE_BUNDLE_PATHS = {
  '@deepseek-ai/dsh-client-ui-sidechat': ['packages', 'experimental', 'client-ui-sidechat'],
};

const DEFAULT_MARKET_INDEXES = [
  'https://cdn.jsdelivr.net/npm/dsh-plugin-catalog/index.json',
  'https://dshmarket.com/index.json',
];

const DEFAULT_COMMUNITY_PLUGINS = [
  {
    packageName: 'dsh-mermaid',
    installSpec: 'dsh-mermaid',
    label: 'Mermaid 交互图表渲染',
  },
  {
    packageName: 'dsh-smart-charts',
    installSpec: 'github:hherosoul/dsh-smart-charts',
    label: '智能数据可视化图表（ECharts）',
    allowBuilds: ['dsh-smart-charts'],
  },
];

// 已收敛为虾滑原生插件或已并入 DSH 核心内置（如 0.3.0+ 中 @deepseek-ai/dsh-cua-bundle 已并入 dsh-web-app/cua.patch.yml）、需自动从旧 profile 移除的包
const RETIRED_COMMUNITY_BUNDLES = [
  '@fooxe/dsh-memory',
  '@deepseek-ai/dsh-cua-bundle',
];

const DEFAULT_CORDIS_YML = `# Profile root — left empty; every plugin comes from the bundles listed
# in package.json under dsh.profile.bundles and from cordis.patch.yml.
[]
`;

const DEFAULT_CORDIS_PATCH_HEADER = `# Your patch layer for this dsh profile, applied after every bundle layer:
# a top-level YAML array of loader patch entries (id-targeted config
# overrides, disables, and insert lists; \`!!js\` expressions allowed).
`;

const DEFAULT_PNPM_WORKSPACE = `packages:
  - .

nodeLinker: hoisted
autoInstallPeers: false
`;

function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function writeTextAtomic(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, content, 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function loadSeedState(dshHome) {
  const seedFile = path.join(dshHome, 'xiahua-profile-seed.json');
  const raw = readJsonSafe(seedFile, {});
  return {
    file: seedFile,
    state: {
      version: 1,
      seededBundles: Array.isArray(raw.seededBundles) ? raw.seededBundles : [],
      seededMarketIndexes: Boolean(raw.seededMarketIndexes),
      seededCuaBuiltin: Boolean(raw.seededCuaBuiltin),
      seededCommunityPlugins: Array.isArray(raw.seededCommunityPlugins) ? raw.seededCommunityPlugins : [],
    },
  };
}

function ensurePnpmWorkspaceAllowBuilds(workspaceFile, buildKeys) {
  let content = fs.existsSync(workspaceFile)
    ? fs.readFileSync(workspaceFile, 'utf8')
    : DEFAULT_PNPM_WORKSPACE;

  const keysToAdd = (buildKeys || []).filter((key) => {
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return !new RegExp(`^\\s*['"]?${escaped}['"]?\\s*:\\s*true\\s*$`, 'm').test(content);
  });

  if (keysToAdd.length === 0) {
    if (!fs.existsSync(workspaceFile)) {
      writeTextAtomic(workspaceFile, content);
      return true;
    }
    return false;
  }

  const normalized = content.replace(/\r\n/g, '\n');
  const formattedLines = keysToAdd.map((k) => {
    const needsQuote = /[@:/*#{}[\],&!|>'"%@`]/.test(k);
    return `  ${needsQuote ? JSON.stringify(k) : k}: true`;
  });

  if (/^allowBuilds:\s*$/m.test(normalized)) {
    content = normalized.replace(/^allowBuilds:\s*$/m, `allowBuilds:\n${formattedLines.join('\n')}`);
  } else {
    const suffix = normalized.endsWith('\n') ? '' : '\n';
    content = `${normalized}${suffix}\nallowBuilds:\n${formattedLines.join('\n')}\n`;
  }
  writeTextAtomic(workspaceFile, content);
  return true;
}

function ensureMarketIndexesInPatch(patchFile) {
  let content = fs.existsSync(patchFile)
    ? fs.readFileSync(patchFile, 'utf8')
    : DEFAULT_CORDIS_PATCH_HEADER;

  const normalized = content.replace(/\r\n/g, '\n');
  // 若用户已手动配置过 plugin-market 行，则不覆盖其自定义设置
  if (/^-\s+id:\s*['"]?plugin-market['"]?\s*$/m.test(normalized)) {
    return false;
  }

  const trimmed = normalized.trim();
  const base = trimmed === '[]'
    ? DEFAULT_CORDIS_PATCH_HEADER
    : (normalized.endsWith('\n') ? normalized : `${normalized}\n`);

  const entry = [
    '- id: plugin-market',
    '  name: "@deepseek-ai/dsh-plugin-market"',
    '  config:',
    '    indexes:',
    ...DEFAULT_MARKET_INDEXES.map((url) => `      - ${url}`),
    '',
  ].join('\n');

  writeTextAtomic(patchFile, `${base}${entry}`);
  return true;
}

function ensureCuaBuiltinEnabledInPatch(patchFile) {
  let content = fs.existsSync(patchFile)
    ? fs.readFileSync(patchFile, 'utf8')
    : DEFAULT_CORDIS_PATCH_HEADER;

  const normalized = content.replace(/\r\n/g, '\n');
  if (/^-\s+id:\s*['"]?ui-cua['"]?\s*$/m.test(normalized)) {
    return false;
  }

  const trimmed = normalized.trim();
  const base = trimmed === '[]'
    ? DEFAULT_CORDIS_PATCH_HEADER
    : (normalized.endsWith('\n') ? normalized : `${normalized}\n`);

  const entry = [
    '- id: ui-cua',
    '  name: "@deepseek-ai/dsh-cua"',
    '  config:',
    '    enabled: true',
    '',
  ].join('\n');

  writeTextAtomic(patchFile, `${base}${entry}`);
  return true;
}

function readCurrentDshVersion(dshDir) {
  const candidates = [
    path.join(dshDir, 'package.json'),
    path.join(dshDir, 'node_modules', '@deepseek-ai', 'dsh-app-boot', 'package.json'),
    path.join(dshDir, 'node_modules', '@deepseek-ai', 'dsh-web-app', 'package.json'),
  ];
  for (const cand of candidates) {
    const pkg = readJsonSafe(cand, null);
    if (pkg && typeof pkg.version === 'string' && pkg.version.trim()) {
      return pkg.version.trim();
    }
  }
  return '';
}

/**
 * 当底层 DeepSeek Harness 升级版本（如 0.2.3 -> 0.3.0-rc.4）时，
 * 自动将已安装社区插件的 compatibility.json 豁免版本号同步续期到当前 DSH 版本，避免因 peerDependencies 版本滞后导致启动报错。
 */
function ensureCommunityCompatibilityExemptions(profileDir, dshDir) {
  const dshVersion = readCurrentDshVersion(dshDir);
  if (!dshVersion) return false;

  const compatFile = path.join(profileDir, 'compatibility.json');
  const current = readJsonSafe(compatFile, {});
  if (!current || typeof current !== 'object' || Array.isArray(current)) return false;

  let changed = false;
  const next = { ...current };

  // 1) 为已存在的豁免键追加当前 DSH 运行时版本
  for (const [pkgVerKey, versions] of Object.entries(next)) {
    if (Array.isArray(versions) && !versions.includes(dshVersion)) {
      next[pkgVerKey] = [...new Set([...versions, dshVersion])];
      changed = true;
    }
  }

  // 2) 检查预置社区插件在 profiles/web/node_modules 中的实际安装版本，确保加入当前 DSH 豁免
  for (const item of DEFAULT_COMMUNITY_PLUGINS) {
    const installedPkgFile = path.join(profileDir, 'node_modules', ...item.packageName.split('/'), 'package.json');
    const installedPkg = readJsonSafe(installedPkgFile, null);
    if (installedPkg && installedPkg.name && installedPkg.version) {
      const exactKey = `${installedPkg.name}@${installedPkg.version}`;
      const list = Array.isArray(next[exactKey]) ? next[exactKey] : [];
      if (!list.includes(dshVersion)) {
        next[exactKey] = [...list, dshVersion];
        changed = true;
      }
    }
  }

  if (changed) {
    writeJsonAtomic(compatFile, next);
  }
  return changed;
}

function ensureLocalWorkspaceBundleLinks(profileDir, pkg, dshDir) {
  if (!dshDir || !fs.existsSync(dshDir)) return false;
  let dirty = false;
  for (const [pkgName, relParts] of Object.entries(LOCAL_WORKSPACE_BUNDLE_PATHS)) {
    if (!pkg.dsh?.profile?.bundles?.includes(pkgName)) continue;
    const candidates = [
      path.join(dshDir, ...relParts),
      path.join(dshDir, 'node_modules', ...pkgName.split('/')),
    ];
    const targetDir = candidates.find((cand) => fs.existsSync(path.join(cand, 'package.json')));
    if (!targetDir) continue;

    const normalizedLink = `link:${targetDir.replace(/\\/g, '/')}`;
    if (pkg.dependencies[pkgName] !== normalizedLink) {
      pkg.dependencies[pkgName] = normalizedLink;
      dirty = true;
    }

    const linkLocation = path.join(profileDir, 'node_modules', ...pkgName.split('/'));
    let needsLink = true;
    let existingStat = null;
    try {
      existingStat = fs.lstatSync(linkLocation);
    } catch {
      existingStat = null;
    }
    if (existingStat) {
      let sameTarget = false;
      try {
        sameTarget = fs.realpathSync(linkLocation).toLowerCase() === fs.realpathSync(targetDir).toLowerCase();
      } catch {
        sameTarget = false;
      }
      if (sameTarget) {
        needsLink = false;
      } else if (existingStat.isSymbolicLink()) {
        // 严禁对 Windows 目录联接 (junction) 调用 fs.rmSync({ recursive: true })，以免穿透删除目标目录！
        try {
          fs.unlinkSync(linkLocation);
        } catch {
          try { fs.rmdirSync(linkLocation); } catch { /* ignore */ }
        }
      } else {
        try { fs.rmSync(linkLocation, { recursive: true, force: true }); } catch { /* ignore */ }
      }
    }
    if (needsLink) {
      try {
        fs.mkdirSync(path.dirname(linkLocation), { recursive: true });
        fs.symlinkSync(targetDir, linkLocation, process.platform === 'win32' ? 'junction' : 'dir');
      } catch {
        // 若权限受限则交由后续 dsh plugin add 兜底
      }
    }
  }
  return dirty;
}

/**
 * 同步、零网络开销的快速首启种子写入：
 * - 确保 profiles/web 结构完整；
 * - 首次写入 8 个官方内置可选实验包（含本地实验包链接）；
 * - 首次写入 plugin-market 社区市场索引源。
 */
function ensureWebProfileSeeded(dshHome, options = {}) {
  const silent = Boolean(options.silent);
  const mainRoot = path.resolve(__dirname, '..', '..');
  const dshDir = options.dshDir || path.join(mainRoot, 'deepseek-harness');
  const profileDir = path.join(dshHome, 'profiles', 'web');
  const pkgFile = path.join(profileDir, 'package.json');
  const cordisFile = path.join(profileDir, 'cordis.yml');
  const patchFile = path.join(profileDir, 'cordis.patch.yml');
  const workspaceFile = path.join(profileDir, 'pnpm-workspace.yaml');

  fs.mkdirSync(profileDir, { recursive: true });

  if (!fs.existsSync(cordisFile)) {
    writeTextAtomic(cordisFile, DEFAULT_CORDIS_YML);
  }
  if (!fs.existsSync(patchFile)) {
    writeTextAtomic(patchFile, DEFAULT_CORDIS_PATCH_HEADER);
  }
  if (!fs.existsSync(workspaceFile)) {
    writeTextAtomic(workspaceFile, DEFAULT_PNPM_WORKSPACE);
  }

  const { file: seedFile, state: seedState } = loadSeedState(dshHome);
  let seedDirty = false;
  let pkgDirty = false;

  const pkg = readJsonSafe(pkgFile, null) || {
    name: 'dsh-profile-web',
    private: true,
    dependencies: {},
    dsh: {
      profile: {
        bundles: [...CORE_BUNDLES],
      },
    },
  };

  if (!pkg.dependencies || typeof pkg.dependencies !== 'object') {
    pkg.dependencies = {};
    pkgDirty = true;
  }
  if (!pkg.dsh || typeof pkg.dsh !== 'object') {
    pkg.dsh = {};
    pkgDirty = true;
  }
  if (!pkg.dsh.profile || typeof pkg.dsh.profile !== 'object') {
    pkg.dsh.profile = {};
    pkgDirty = true;
  }
  if (!Array.isArray(pkg.dsh.profile.bundles)) {
    pkg.dsh.profile.bundles = [...CORE_BUNDLES];
    pkgDirty = true;
  }

  for (const core of CORE_BUNDLES) {
    if (!pkg.dsh.profile.bundles.includes(core)) {
      pkg.dsh.profile.bundles.unshift(core);
      pkgDirty = true;
    }
  }

  const addedBundles = [];
  for (const bundle of DEFAULT_OFFICIAL_BUNDLES) {
    if (seedState.seededBundles.includes(bundle)) continue;
    if (!pkg.dsh.profile.bundles.includes(bundle)) {
      pkg.dsh.profile.bundles.push(bundle);
      pkgDirty = true;
      addedBundles.push(bundle);
    }
    seedState.seededBundles.push(bundle);
    seedDirty = true;
  }

  if (ensureLocalWorkspaceBundleLinks(profileDir, pkg, dshDir)) {
    pkgDirty = true;
  }

  for (const retired of RETIRED_COMMUNITY_BUNDLES) {
    const idx = pkg.dsh.profile.bundles.indexOf(retired);
    if (idx >= 0) {
      pkg.dsh.profile.bundles.splice(idx, 1);
      pkgDirty = true;
    }
    if (pkg.dependencies && Object.prototype.hasOwnProperty.call(pkg.dependencies, retired)) {
      delete pkg.dependencies[retired];
      pkgDirty = true;
    }
    const seedBundleIdx = seedState.seededBundles.indexOf(retired);
    if (seedBundleIdx >= 0) {
      seedState.seededBundles.splice(seedBundleIdx, 1);
      seedDirty = true;
    }
    const seedIdx = seedState.seededCommunityPlugins.indexOf(retired);
    if (seedIdx >= 0) {
      seedState.seededCommunityPlugins.splice(seedIdx, 1);
      seedDirty = true;
    }
  }

  if (pkgDirty || !fs.existsSync(pkgFile)) {
    writeJsonAtomic(pkgFile, pkg);
  }

  let marketSeededNow = false;
  if (!seedState.seededMarketIndexes) {
    marketSeededNow = ensureMarketIndexesInPatch(patchFile);
    seedState.seededMarketIndexes = true;
    seedDirty = true;
  }

  if (!seedState.seededCuaBuiltin) {
    ensureCuaBuiltinEnabledInPatch(patchFile);
    seedState.seededCuaBuiltin = true;
    seedDirty = true;
  }

  ensureCommunityCompatibilityExemptions(profileDir, dshDir);

  if (seedDirty || !fs.existsSync(seedFile)) {
    writeJsonAtomic(seedFile, seedState);
  }

  const pendingCommunityPlugins = DEFAULT_COMMUNITY_PLUGINS.filter(
    (item) => !seedState.seededCommunityPlugins.includes(item.packageName)
  );

  if (!silent && (addedBundles.length > 0 || marketSeededNow)) {
    if (addedBundles.length > 0) {
      console.log(`[XiaHua Profile] 已默认启用 ${addedBundles.length} 个官方内置可选插件: ${addedBundles.join(', ')}`);
    }
    if (marketSeededNow) {
      console.log(`[XiaHua Profile] 已预置社区插件市场源: ${DEFAULT_MARKET_INDEXES.join(', ')}`);
    }
  }

  return {
    profileDir,
    addedBundles,
    marketSeededNow,
    pendingCommunityPlugins: pendingCommunityPlugins.map((p) => p.packageName),
  };
}

function buildDshEnv(dshHome, dshDir) {
  const pnpmBinDir = path.join(dshDir, 'node_modules', '.bin');
  const existingPath = process.env.PATH || process.env.Path || '';
  const pathSep = process.platform === 'win32' ? ';' : ':';
  const nextPath = existingPath.includes(pnpmBinDir)
    ? existingPath
    : `${pnpmBinDir}${pathSep}${existingPath}`;

  return {
    ...process.env,
    PATH: nextPath,
    Path: nextPath,
    DSH_HOME: dshHome,
  };
}

function runDshCli(dshDir, env, args) {
  const prebuiltEntry = path.join(dshDir, 'apps', 'cli', 'lib', 'bin.js');
  const nodeBin = process.platform === 'win32' ? 'node.exe' : 'node';
  const cliArgs = fs.existsSync(prebuiltEntry)
    ? [prebuiltEntry, ...args]
    : ['--import', 'tsx/esm', path.join(dshDir, 'apps', 'cli', 'src', 'bin.ts'), ...args];

  return spawnSync(nodeBin, cliArgs, {
    cwd: dshDir,
    env,
    encoding: 'utf8',
    windowsHide: true,
  });
}

function extractAllowBuildKeys(outputText) {
  const keys = new Set();
  const regex = /^\s*(?:-\s+)?([@a-zA-Z0-9._/-]+(?:@[^\s,;:]+)?)\s*$/gm;
  // 匹配 pnpm 报错中的 ignored build scripts 列表，如: "The following dependencies have build scripts ...: dsh-smart-charts, esbuild"
  const inlineMatch = outputText.match(/ignored build scripts[^:\n]*:\s*([^\n]+)/i);
  if (inlineMatch && inlineMatch[1]) {
    for (const part of inlineMatch[1].split(',')) {
      const cleaned = part.trim().replace(/^['"]|['"]$/g, '');
      if (cleaned) keys.add(cleaned);
    }
  }
  // 匹配 allowBuilds 建议行，如 "  dsh-smart-charts: true" 或 "  'pkg@1.0.0': true"
  const yamlMatch = outputText.matchAll(/^\s*['"]?([@a-zA-Z0-9._/+:-]+)['"]?\s*:\s*true\s*$/gm);
  for (const m of yamlMatch) {
    if (m[1]) keys.add(m[1]);
  }
  void regex;
  return [...keys];
}

function extractAllowVersionCommands(outputText) {
  const cmds = [];
  const matches = outputText.matchAll(
    /allow-version\s+(\S+)\s+--dsh-version\s+(\S+)\s+--accept-risk/g
  );
  for (const m of matches) {
    cmds.push({ packageVersion: m[1], runtimeVersion: m[2] });
  }
  return cmds;
}

/**
 * 通过官方 `dsh plugin --profile web` 安装预置社区插件（幂等、跳过用户后续卸载项）。
 * 若当前机器离线或网络异常，仅输出友好告警，不阻断主程序启动。
 */
function installCommunityPlugins(dshHome, dshDir, options = {}) {
  const force = Boolean(options.force);
  const silent = Boolean(options.silent);
  const log = (...a) => { if (!silent) console.log(...a); };
  const warn = (...a) => { if (!silent) console.warn(...a); };

  ensureWebProfileSeeded(dshHome, { silent });

  const profileDir = path.join(dshHome, 'profiles', 'web');
  const pkgFile = path.join(profileDir, 'package.json');
  const workspaceFile = path.join(profileDir, 'pnpm-workspace.yaml');
  const { file: seedFile, state: seedState } = loadSeedState(dshHome);

  const targets = DEFAULT_COMMUNITY_PLUGINS.filter(
    (item) => force || !seedState.seededCommunityPlugins.includes(item.packageName)
  );

  if (targets.length === 0) {
    log('[XiaHua Community] 预置社区插件已完成初始化，跳过重复安装。');
    return { installed: [], skipped: DEFAULT_COMMUNITY_PLUGINS.map((p) => p.packageName), failed: [] };
  }

  const env = buildDshEnv(dshHome, dshDir);
  const installed = [];
  const failed = [];

  for (const item of targets) {
    const pkg = readJsonSafe(pkgFile, {});
    const alreadyInDeps = Boolean(pkg.dependencies && pkg.dependencies[item.packageName]);
    const alreadyInBundles = Boolean(
      pkg.dsh && pkg.dsh.profile && Array.isArray(pkg.dsh.profile.bundles) &&
      pkg.dsh.profile.bundles.includes(item.packageName)
    );

    if (alreadyInDeps && alreadyInBundles && !force) {
      if (!seedState.seededCommunityPlugins.includes(item.packageName)) {
        seedState.seededCommunityPlugins.push(item.packageName);
        writeJsonAtomic(seedFile, seedState);
      }
      installed.push(item.packageName);
      continue;
    }

    if (Array.isArray(item.allowBuilds) && item.allowBuilds.length > 0) {
      ensurePnpmWorkspaceAllowBuilds(workspaceFile, item.allowBuilds);
    }

    log(`[XiaHua Community] 正在安装 ${item.label} (${item.installSpec})...`);
    let res = runDshCli(dshDir, env, ['plugin', '--profile', 'web', 'add', item.installSpec]);
    let combined = `${res.stdout || ''}\n${res.stderr || ''}`;

    // 自动处理：1) pnpm allowBuilds 构建审批；2) DSH 预发布版本号兼容门禁 allow-version
    if (res.status !== 0) {
      const extraBuildKeys = extractAllowBuildKeys(combined);
      const allowVersionReqs = extractAllowVersionCommands(combined);
      let shouldRetry = false;

      if (extraBuildKeys.length > 0) {
        log(`[XiaHua Community] 自动写入 allowBuilds: ${extraBuildKeys.join(', ')}`);
        ensurePnpmWorkspaceAllowBuilds(workspaceFile, extraBuildKeys);
        shouldRetry = true;
      }

      for (const req of allowVersionReqs) {
        log(`[XiaHua Community] 自动审批兼容版本: ${req.packageVersion} (DSH ${req.runtimeVersion})`);
        runDshCli(dshDir, env, [
          'plugin', '--profile', 'web', 'allow-version',
          req.packageVersion, '--dsh-version', req.runtimeVersion, '--accept-risk',
        ]);
        shouldRetry = true;
      }

      if (shouldRetry) {
        res = runDshCli(dshDir, env, ['plugin', '--profile', 'web', 'add', item.installSpec]);
        combined = `${res.stdout || ''}\n${res.stderr || ''}`;
      }
    }

    // 安装成功后，检查是否出现仅警告的 allow-version 提示（部分包会安装但标记需放行）
    const postAllowVersionReqs = extractAllowVersionCommands(combined);
    for (const req of postAllowVersionReqs) {
      log(`[XiaHua Community] 放行兼容门禁: ${req.packageVersion} (DSH ${req.runtimeVersion})`);
      runDshCli(dshDir, env, [
        'plugin', '--profile', 'web', 'allow-version',
        req.packageVersion, '--dsh-version', req.runtimeVersion, '--accept-risk',
      ]);
    }

    if (res.status === 0) {
      // 确保安装后的包处于 dsh.profile.bundles 启用状态
      const updatedPkg = readJsonSafe(pkgFile, {});
      if (updatedPkg.dsh && updatedPkg.dsh.profile && Array.isArray(updatedPkg.dsh.profile.bundles)) {
        if (!updatedPkg.dsh.profile.bundles.includes(item.packageName)) {
          updatedPkg.dsh.profile.bundles.push(item.packageName);
          writeJsonAtomic(pkgFile, updatedPkg);
        }
      }
      if (!seedState.seededCommunityPlugins.includes(item.packageName)) {
        seedState.seededCommunityPlugins.push(item.packageName);
        writeJsonAtomic(seedFile, seedState);
      }
      installed.push(item.packageName);
      log(`[XiaHua Community] 已就绪: ${item.packageName}`);
    } else {
      warn(`[XiaHua Community] 安装 ${item.installSpec} 失败（退出码 ${res.status}），不影响主程序启动。`);
      warn(combined.trim().slice(-800));
      failed.push({ packageName: item.packageName, spec: item.installSpec, exitCode: res.status });
    }
  }

  return { installed, skipped: [], failed };
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  const mainRoot = path.resolve(__dirname, '..', '..');
  const dshHomeIdx = argv.indexOf('--dsh-home');
  const paths = resolveXiaHuaPaths(
    dshHomeIdx >= 0 && argv[dshHomeIdx + 1]
      ? { dshHome: path.resolve(argv[dshHomeIdx + 1]) }
      : {}
  );
  ensureXiaHuaDataDirs(paths);
  if (dshHomeIdx < 0) {
    migrateRepoDshHomeIfNeeded(mainRoot, paths);
  }
  const dshHome = paths.dshHome;
  const dshDir = path.join(mainRoot, 'deepseek-harness');
  const doCommunity = argv.includes('--install-community');
  const force = argv.includes('--force');

  ensureWebProfileSeeded(dshHome);
  if (doCommunity) {
    const result = installCommunityPlugins(dshHome, dshDir, { force });
    if (result.failed.length > 0 && argv.includes('--strict')) {
      process.exit(1);
    }
  }
}

module.exports = {
  CORE_BUNDLES,
  DEFAULT_OFFICIAL_BUNDLES,
  DEFAULT_MARKET_INDEXES,
  DEFAULT_COMMUNITY_PLUGINS,
  ensureWebProfileSeeded,
  installCommunityPlugins,
};
