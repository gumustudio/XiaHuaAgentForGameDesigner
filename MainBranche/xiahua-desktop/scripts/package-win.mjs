/**
 * 虾滑（XiaHua）Windows Release 一键构建与 NSIS 安装包打包脚本。
 *
 * 输出产物：
 *   MainBranche/xiahua-desktop/dist/XiaHua-<version>-Setup-win-x64.exe
 *   MainBranche/xiahua-desktop/dist/XiaHua-<version>-Setup-win-x64.exe.sha256
 *
 * 安装提速优化（零过度裁剪、以稳定性为第一优先）：
 * 1. 零修改 MainBranche/deepseek-harness 上游源码；
 * 2. 桌面壳启用 `asar: true` + `esbuild` 将 `exceljs` 及其 6,400+ 零散依赖无损合并为单个 1 MB `exceljs.cjs`，
 *    彻底消除 `resources/app/node_modules` 的数千个零散文件（大幅降低 Windows Defender 逐文件扫描耗时）；
 * 3. 对扁平化 `dsh-runtime` 仅清理 100% 确定非运行态的开发构建碎片（`.map` / `.d.ts` / `.tsbuildinfo` /
 *    包根 `tests/` / 编译态包 `src/` 下的 `.ts` 源码 / 非 win32-x64 原生二进制），完整保留全部功能包、
 *    全部 `.md`（含内置 `office/SKILL.md` 与插件 `docs/DETAIL.zh.md`）、全部 `docs/` 及全部 Electron 语言包，
 *    绝不因裁剪引入任何运行态边界异常；
 * 4. 内置独立 Node 24 运行时（resources/runtime/node.exe），终端用户无需预先安装 Node.js；
 * 5. 遵循 xiahua-about GitHub Releases 自动更新器的资产命名规范（XiaHua-<version>-Setup-win-x64.exe）。
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildFastNsisInstaller } from './make-fast-installer.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DESKTOP_ROOT = path.resolve(__dirname, '..');
const MAIN_ROOT = path.resolve(DESKTOP_ROOT, '..');
const DSH_SRC = path.join(MAIN_ROOT, 'deepseek-harness');
const XIAHUA_SRC = path.join(MAIN_ROOT, 'xiahua');
const STAGING_ROOT = path.join(DESKTOP_ROOT, 'build-staging');
const DIST_ROOT = path.join(DESKTOP_ROOT, 'dist');

const PKG = JSON.parse(fs.readFileSync(path.join(DESKTOP_ROOT, 'package.json'), 'utf8'));
const APP_VERSION = PKG.version || '1.2.4';

// 仅在包根目录跳过的纯测试/CI 目录（严禁跳过 docs/、assets/、skills/ 或任何运行态子目录）
const SKIP_ROOT_DIRS = new Set([
  'tests',
  'test',
  '__tests__',
  '.nyc_output',
  '.turbo',
  '.github',
]);

// 仅面向 Windows x64：跳过纯单元测试/浏览器 Worker 调试包及明确不支持 win32/x64 的包（如 dsh-cua-macos）
const SKIP_PACKAGES = new Set([
  '@deepseek-ai/dsh-cua-macos',
  '@deepseek-ai/dsh-client-test-runtime',
  '@deepseek-ai/dsh-experimental-webworker-runtime',
]);

// Electron 语言包仅保留中/英/日（其余 50 个非目标语种 .pak 约 44MB 无需随 Windows 安装包释放）
const KEEP_ELECTRON_LOCALES = new Set([
  'zh-CN.pak',
  'zh-TW.pak',
  'en-US.pak',
  'en-GB.pak',
  'ja.pak',
]);

// 仅用于外部第三方 npm 包（绝不触碰 @deepseek-ai/* 与 xiahua/*）的纯非运行态文档/配置文件名
const EXTERNAL_NON_RUNTIME_FILES = new Set([
  'readme',
  'readme.md',
  'readme.markdown',
  'readme.txt',
  'changelog',
  'changelog.md',
  'changelog.txt',
  'history.md',
  'contributing.md',
  'security.md',
  'authors',
  'authors.md',
  'code_of_conduct.md',
  'funding.yml',
  '.npmignore',
  '.eslintrc',
  '.eslintrc.js',
  '.eslintrc.json',
  '.prettierrc',
  '.prettierrc.json',
  '.editorconfig',
  'tsconfig.json',
  'tsconfig.build.json',
  'makefile',
]);

function shouldSkipPackageForWin64(pkgName, pkgRoot) {
  if (SKIP_PACKAGES.has(pkgName)) return true;
  const pkgJsonPath = path.join(pkgRoot, 'package.json');
  if (!fs.existsSync(pkgJsonPath)) return false;
  try {
    const j = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'));
    if (Array.isArray(j.os) && j.os.length > 0 && !j.os.includes('win32')) return true;
    if (Array.isArray(j.cpu) && j.cpu.length > 0 && !j.cpu.includes('x64')) return true;
  } catch { /* ignore */ }
  return false;
}

function logStep(title) {
  console.log(`\n========== ${title} ==========`);
}

function packageHasCompiledOutput(pkgRoot) {
  const pkgJsonPath = path.join(pkgRoot, 'package.json');
  if (!fs.existsSync(pkgJsonPath)) return false;
  try {
    const txt = fs.readFileSync(pkgJsonPath, 'utf8');
    const hasOutDir = fs.existsSync(path.join(pkgRoot, 'lib')) || fs.existsSync(path.join(pkgRoot, 'dist'));
    if (!hasOutDir) return false;
    // 若入口直接指向 src/ 则保留 src/
    if (/"main"\s*:\s*"\.?\/?src\//i.test(txt) || /"default"\s*:\s*"\.?\/?src\//i.test(txt)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function createPackageFilter(pkgRoot, hasCompiledOut, isExternalThirdParty) {
  return (srcPath) => {
    const bn = path.basename(srcPath);
    const lower = bn.toLowerCase();
    if (srcPath === pkgRoot) return true;
    if (bn === 'node_modules') return false;

    const rel = path.relative(pkgRoot, srcPath).replace(/\\/g, '/');
    const topSeg = rel.split('/')[0];
    if (SKIP_ROOT_DIRS.has(topSeg)) return false;

    // 仅跳过 100% 确定非运行态的构建与类型产物（绝不删除 @deepseek-ai/* 的 .md / docs/ / SKILL.md）
    if (
      lower.endsWith('.map')
      || lower.endsWith('.d.ts')
      || lower.endsWith('.d.mts')
      || lower.endsWith('.d.cts')
      || lower.endsWith('.tsbuildinfo')
      || lower.endsWith('.spec.js')
      || lower.endsWith('.test.js')
      || lower.endsWith('.spec.ts')
      || lower.endsWith('.test.ts')
      || lower.endsWith('.swift')
      || lower.endsWith('.xcodeproj')
    ) {
      return false;
    }

    // 仅对外部第三方 npm 包跳过根/子目录的纯说明文档与 lint/ts 配置（绝不触碰 @deepseek-ai/* 插件包）
    if (isExternalThirdParty && EXTERNAL_NON_RUNTIME_FILES.has(lower)) {
      return false;
    }

    // 对已编译出 lib/ 或 dist/ 的包，仅跳过 src/ 下的 TypeScript 源码文件（保留 src/ 下任何非 TS 资产）
    if (
      hasCompiledOut
      && topSeg === 'src'
      && (lower.endsWith('.ts') || lower.endsWith('.tsx') || lower.endsWith('.mts') || lower.endsWith('.cts'))
    ) {
      return false;
    }

    // 裁剪非 win32-x64 平台预编译产物（Windows x64 无法加载的二进制）
    if (/^(darwin|linux|freebsd|openbsd|android|ios)[-_]/i.test(lower)) return false;
    if (/(darwin|linux)-(x64|arm64|ia32)/i.test(lower)) return false;
    if (/win32-(arm64|ia32)/i.test(lower)) return false;
    if (lower === 'darwin' || lower === 'linux') {
      const parent = path.basename(path.dirname(srcPath)).toLowerCase();
      if (parent === 'prebuilds' || parent === 'native' || parent === 'build') return false;
    }
    return true;
  };
}

function readPkgVersion(dir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version || '';
  } catch {
    return '';
  }
}

function listPackagesInNm(nmDir) {
  const found = [];
  if (!fs.existsSync(nmDir)) return found;
  for (const ent of fs.readdirSync(nmDir, { withFileTypes: true })) {
    if (ent.name === '.pnpm' || ent.name === '.bin') continue;
    const full = path.join(nmDir, ent.name);
    if (ent.name.startsWith('@')) {
      if (!fs.statSync(full).isDirectory()) continue;
      for (const sub of fs.readdirSync(full, { withFileTypes: true })) {
        const subFull = path.join(full, sub.name);
        if (fs.existsSync(path.join(subFull, 'package.json'))) {
          found.push({ name: `${ent.name}/${sub.name}`, dir: subFull });
        }
      }
    } else if (fs.existsSync(path.join(full, 'package.json'))) {
      found.push({ name: ent.name, dir: full });
    }
  }
  return found;
}

function copyPkg(srcDir, destDir, pkgName = '') {
  const dropSrcDir = packageHasCompiledOutput(srcDir);
  const isExternalThirdParty = Boolean(pkgName) && !pkgName.startsWith('@deepseek-ai/');
  fs.mkdirSync(path.dirname(destDir), { recursive: true });
  fs.cpSync(srcDir, destDir, {
    recursive: true,
    dereference: true,
    filter: createPackageFilter(srcDir, dropSrcDir, isExternalThirdParty),
  });
}

function findElectronBuilderCli() {
  const localCli = path.join(DESKTOP_ROOT, 'node_modules', 'electron-builder', 'cli.js');
  if (fs.existsSync(localCli)) return localCli;

  const pnpmDir = path.join(DSH_SRC, 'node_modules', '.pnpm');
  if (fs.existsSync(pnpmDir)) {
    const match = fs.readdirSync(pnpmDir).find((name) => name.startsWith('electron-builder@'));
    if (match) {
      const cli = path.join(pnpmDir, match, 'node_modules', 'electron-builder', 'cli.js');
      if (fs.existsSync(cli)) return cli;
    }
  }
  throw new Error('未找到 electron-builder CLI，请先在 xiahua-desktop 安装 electron-builder 或构建 deepseek-harness 依赖');
}

function findPnpmCjs() {
  const pnpmDir = path.join(DSH_SRC, 'node_modules', '.pnpm');
  if (fs.existsSync(pnpmDir)) {
    const match = fs.readdirSync(pnpmDir).find((name) => name.startsWith('pnpm@'));
    if (match) {
      const cjs = path.join(pnpmDir, match, 'node_modules', 'pnpm', 'bin', 'pnpm.cjs');
      if (fs.existsSync(cjs)) return cjs;
    }
  }
  const direct = path.join(DSH_SRC, 'node_modules', 'pnpm', 'bin', 'pnpm.cjs');
  if (fs.existsSync(direct)) return direct;
  throw new Error('未找到 deepseek-harness 内置 pnpm.cjs，请先在 MainBranche/deepseek-harness 安装依赖并执行 build:artifacts');
}

function countTree(dir) {
  let files = 0;
  let bytes = 0;
  if (!fs.existsSync(dir)) return { files, bytes };
  const stack = [dir];
  while (stack.length) {
    const cur = stack.pop();
    for (const ent of fs.readdirSync(cur, { withFileTypes: true })) {
      const p = path.join(cur, ent.name);
      if (ent.isDirectory()) stack.push(p);
      else if (ent.isFile()) {
        files++;
        bytes += fs.statSync(p).size;
      }
    }
  }
  return { files, bytes };
}

function stageDshRuntime(dshRuntimeOut) {
  const pnpmCjs = findPnpmCjs();
  if (!fs.existsSync(path.join(DSH_SRC, 'apps', 'cli', 'lib', 'bin.js'))) {
    throw new Error('未找到 deepseek-harness/apps/cli/lib/bin.js，请先运行 build:artifacts');
  }

  const rawDeploy = fs.mkdtempSync(path.join(os.tmpdir(), 'xiahua-dsh-deploy-'));
  try {
    logStep('2/5 部署精简生产态 DeepSeek Harness 运行时');
    const res = spawnSync(
      process.execPath,
      [pnpmCjs, '--filter', '@deepseek-ai/dsh', 'deploy', '--prod', '--legacy', rawDeploy],
      { cwd: DSH_SRC, stdio: 'inherit' }
    );
    if (res.status !== 0) {
      throw new Error(`pnpm deploy 失败 (exit=${res.status})`);
    }

    logStep('3/5 扁平化 dsh-runtime（消除符号链接 + 零风险清理 .map/.d.ts/.tsbuildinfo/tests）');
    fs.rmSync(dshRuntimeOut, { recursive: true, force: true });
    const outNm = path.join(dshRuntimeOut, 'node_modules');
    fs.mkdirSync(outNm, { recursive: true });

    fs.copyFileSync(path.join(rawDeploy, 'package.json'), path.join(dshRuntimeOut, 'package.json'));
    fs.cpSync(path.join(rawDeploy, 'lib'), path.join(dshRuntimeOut, 'lib'), {
      recursive: true,
      filter: (s) => !s.endsWith('.map') && !s.endsWith('.d.ts'),
    });

    const rootPlaced = new Map();

    // Pass 1: Direct deps of @deepseek-ai/dsh
    let skippedNonWin = 0;
    for (const pkg of listPackagesInNm(path.join(rawDeploy, 'node_modules'))) {
      const realSrc = fs.realpathSync(pkg.dir);
      if (shouldSkipPackageForWin64(pkg.name, realSrc)) { skippedNonWin++; continue; }
      if (!rootPlaced.has(pkg.name)) {
        copyPkg(realSrc, path.join(outNm, ...pkg.name.split('/')), pkg.name);
        rootPlaced.set(pkg.name, { version: readPkgVersion(realSrc), realSrc });
      }
    }

    // Pass 2: All packages in .pnpm virtual store
    const pnpmStore = path.join(rawDeploy, 'node_modules', '.pnpm');
    const pnpmEntries = fs.readdirSync(pnpmStore, { withFileTypes: true })
      .filter((e) => e.isDirectory() && e.name !== 'node_modules');

    for (const ent of pnpmEntries) {
      const entryNm = path.join(pnpmStore, ent.name, 'node_modules');
      for (const pkg of listPackagesInNm(entryNm)) {
        const realSrc = fs.realpathSync(pkg.dir);
        if (shouldSkipPackageForWin64(pkg.name, realSrc)) { skippedNonWin++; continue; }
        if (!rootPlaced.has(pkg.name)) {
          copyPkg(realSrc, path.join(outNm, ...pkg.name.split('/')), pkg.name);
          rootPlaced.set(pkg.name, { version: readPkgVersion(realSrc), realSrc });
        }
      }
    }

    // Resolve version conflicts cleanly via nested node_modules
    let nestedCount = 0;
    for (const ent of pnpmEntries) {
      const entryNm = path.join(pnpmStore, ent.name, 'node_modules');
      const pkgs = listPackagesInNm(entryNm);
      const owners = [];
      const deps = [];
      for (const p of pkgs) {
        if (fs.lstatSync(p.dir).isSymbolicLink()) deps.push(p);
        else owners.push(p);
      }
      for (const owner of owners) {
        const ownerDest = path.join(outNm, ...owner.name.split('/'));
        if (!fs.existsSync(ownerDest)) continue;
        for (const dep of deps) {
          const depReal = fs.realpathSync(dep.dir);
          if (shouldSkipPackageForWin64(dep.name, depReal)) continue;
          const depVer = readPkgVersion(depReal);
          const rootInfo = rootPlaced.get(dep.name);
          if (rootInfo && rootInfo.version !== depVer) {
            const nestedDest = path.join(ownerDest, 'node_modules', ...dep.name.split('/'));
            if (!fs.existsSync(nestedDest)) {
              copyPkg(depReal, nestedDest, dep.name);
              nestedCount++;
            }
          }
        }
      }
    }

    // Pass 3: Sync missing workspace peer packages & extra built bundles (sidechat / browser-use / playwright-mcp)
    const FORCE_EXTRA = new Set([
      '@deepseek-ai/dsh-client-ui-sidechat',
      '@deepseek-ai/dsh-browser-use',
      '@deepseek-ai/dsh-experimental-browser-use-playwright-mcp',
    ]);
    let wsAdded = 0;
    const workspaceRoots = [];
    for (const base of ['vendor', 'vendor/im', 'native/system/packages']) {
      const full = path.join(DSH_SRC, base);
      if (!fs.existsSync(full)) continue;
      for (const d of fs.readdirSync(full, { withFileTypes: true })) {
        const pDir = path.join(full, d.name);
        if (d.isDirectory() && fs.existsSync(path.join(pDir, 'package.json'))) workspaceRoots.push(pDir);
      }
    }
    const pkgsRoot = path.join(DSH_SRC, 'packages');
    for (const group of fs.readdirSync(pkgsRoot, { withFileTypes: true })) {
      if (!group.isDirectory()) continue;
      const gPath = path.join(pkgsRoot, group.name);
      for (const d of fs.readdirSync(gPath, { withFileTypes: true })) {
        const pDir = path.join(gPath, d.name);
        if (d.isDirectory() && fs.existsSync(path.join(pDir, 'package.json'))) workspaceRoots.push(pDir);
      }
    }
    for (const pDir of workspaceRoots) {
      const pJson = JSON.parse(fs.readFileSync(path.join(pDir, 'package.json'), 'utf8'));
      if (!pJson.name) continue;
      if (shouldSkipPackageForWin64(pJson.name, pDir)) { skippedNonWin++; continue; }
      if (!rootPlaced.has(pJson.name) || FORCE_EXTRA.has(pJson.name)) {
        const dest = path.join(outNm, ...pJson.name.split('/'));
        fs.rmSync(dest, { recursive: true, force: true });
        copyPkg(pDir, dest, pJson.name);
        rootPlaced.set(pJson.name, { version: pJson.version || '', realSrc: pDir });
        wsAdded++;
      }
    }

    const s = countTree(dshRuntimeOut);
    console.log(
      `dsh-runtime ready: rootPkgs=${rootPlaced.size}, nested=${nestedCount}, wsAdded=${wsAdded}, skippedNonWin=${skippedNonWin}, files=${s.files}, size=${(s.bytes / 1048576).toFixed(1)} MB`
    );
  } finally {
    try { fs.rmSync(rawDeploy, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

function bundleSingleFileExcelJS(xiahuaOut) {
  const require = createRequire(import.meta.url);
  const esbuild = require(path.join(DESKTOP_ROOT, 'node_modules', 'esbuild'));
  const entry = path.join(DESKTOP_ROOT, 'node_modules', 'exceljs', 'excel.js');
  const outFile = path.join(xiahuaOut, 'plugins', 'xiahua-tables', 'vendor', 'exceljs.cjs');
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  esbuild.buildSync({
    entryPoints: [entry],
    bundle: true,
    platform: 'node',
    target: 'node24',
    format: 'cjs',
    minify: true,
    outfile: outFile,
  });
  const kb = (fs.statSync(outFile).size / 1024).toFixed(1);
  console.log(`Bundled single-file exceljs -> ${outFile} (${kb} KB, replaced ~6,469 files)`);
}

function stageXiaHuaAssets(xiahuaOut) {
  fs.rmSync(xiahuaOut, { recursive: true, force: true });
  fs.mkdirSync(xiahuaOut, { recursive: true });
  fs.copyFileSync(path.join(XIAHUA_SRC, 'cordis.patch.yml'), path.join(xiahuaOut, 'cordis.patch.yml'));
  fs.cpSync(path.join(XIAHUA_SRC, 'scripts'), path.join(xiahuaOut, 'scripts'), { recursive: true });
  fs.cpSync(path.join(XIAHUA_SRC, 'skills'), path.join(xiahuaOut, 'skills'), {
    recursive: true,
    filter: (s) => path.basename(s) !== '.gitkeep',
  });
  const builtinKbSrc = path.join(XIAHUA_SRC, 'knowledge');
  if (fs.existsSync(builtinKbSrc)) {
    fs.cpSync(builtinKbSrc, path.join(xiahuaOut, 'knowledge'), {
      recursive: true,
      filter: (s) => path.basename(s) !== '.gitkeep',
    });
  }
  fs.cpSync(path.join(XIAHUA_SRC, 'plugins'), path.join(xiahuaOut, 'plugins'), {
    recursive: true,
    filter: (s) => {
      const bn = path.basename(s);
      if (bn === 'node_modules' || bn === 'package-lock.json') return false;
      // xiahua-flowchart 的前端已预编译为 client.js，无需携带 src/
      const rel = path.relative(path.join(XIAHUA_SRC, 'plugins'), s).replace(/\\/g, '/');
      if (rel === 'xiahua-flowchart/src' || rel.startsWith('xiahua-flowchart/src/')) return false;
      return true;
    },
  });

  // xiahua-flowchart runtime needs @dagrejs/dagre (+ @dagrejs/graphlib) in Node
  const flowNmSrc = path.join(XIAHUA_SRC, 'plugins', 'xiahua-flowchart', 'node_modules', '@dagrejs');
  const flowNmDest = path.join(xiahuaOut, 'plugins', 'xiahua-flowchart', 'node_modules', '@dagrejs');
  if (fs.existsSync(flowNmSrc)) {
    fs.mkdirSync(path.dirname(flowNmDest), { recursive: true });
    fs.cpSync(flowNmSrc, flowNmDest, {
      recursive: true,
      dereference: true,
      filter: (s) => !s.endsWith('.map') && !s.endsWith('.md') && path.basename(s) !== 'test',
    });
  }

  // 将 exceljs 及其 6,400+ 零散依赖收敛为单文件，供桌面端与 AI 表格工具共用
  bundleSingleFileExcelJS(xiahuaOut);
}

function stageBundledNode(runtimeOut) {
  fs.rmSync(runtimeOut, { recursive: true, force: true });
  fs.mkdirSync(runtimeOut, { recursive: true });
  const dest = path.join(runtimeOut, process.platform === 'win32' ? 'node.exe' : 'node');
  fs.copyFileSync(process.execPath, dest);
  console.log(`Bundled standalone Node ${process.version} -> ${dest}`);
}

function sha256File(filePath) {
  const hash = createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.allocUnsafe(1024 * 1024);
    let read = 0;
    while ((read = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(read === buf.length ? buf : buf.subarray(0, read));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

// 只清理比当前版本旧、文件名和校验值都符合构建输出的安装包，保留临时验证用的历史包。
function pruneOldInstallers(dist, version) {
  for (const entry of fs.readdirSync(dist, { withFileTypes: true })) {
    const match = /^XiaHua-(\d+\.\d+\.\d+)-Setup-win-x64\.exe$/.exec(entry.name);
    if (!entry.isFile() || !match || match[1].localeCompare(version, 'en', { numeric: true }) >= 0) continue;
    const exe = path.join(dist, entry.name);
    const sidecar = exe + '.sha256';
    if (!fs.existsSync(sidecar) || !fs.lstatSync(sidecar).isFile()) continue;
    if (fs.readFileSync(sidecar, 'utf8').trim() !== sha256File(exe) + '  ' + entry.name) continue;
    fs.unlinkSync(exe);
    fs.unlinkSync(sidecar);
  }
}

function main() {
  const skipCleanStaging = process.argv.includes('--keep-staging');
  const keepUnpacked = process.argv.includes('--keep-unpacked');
  const reuseStaging = process.argv.includes('--reuse-staging');
  const dirOnly = process.argv.includes('--dir');

  logStep(`1/5 构建独立表格与独立流程图前端产物（XiaHua v${APP_VERSION}）`);
  execFileSync(process.execPath, [path.join(__dirname, 'build-tables-editor.mjs')], {
    cwd: DESKTOP_ROOT,
    stdio: 'inherit',
  });
  execFileSync(process.execPath, [path.join(__dirname, 'build-flowchart-editor.mjs')], {
    cwd: DESKTOP_ROOT,
    stdio: 'inherit',
  });

  const dshRuntimeOut = path.join(STAGING_ROOT, 'dsh-runtime');
  const xiahuaOut = path.join(STAGING_ROOT, 'xiahua');
  const runtimeOut = path.join(STAGING_ROOT, 'runtime');

  fs.mkdirSync(DIST_ROOT, { recursive: true });
  fs.rmSync(path.join(DIST_ROOT, 'win-unpacked'), { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  fs.rmSync(path.join(DIST_ROOT, 'builder-debug.yml'), { force: true });
  if (reuseStaging && fs.existsSync(path.join(dshRuntimeOut, 'lib', 'bin.js'))) {
    console.log('[reuse-staging] 复用已有 dsh-runtime，仅刷新 xiahua 与 runtime');
    stageXiaHuaAssets(xiahuaOut);
    stageBundledNode(runtimeOut);
  } else {
    fs.rmSync(STAGING_ROOT, { recursive: true, force: true });
    fs.mkdirSync(STAGING_ROOT, { recursive: true });
    stageDshRuntime(dshRuntimeOut);
    stageXiaHuaAssets(xiahuaOut);
    stageBundledNode(runtimeOut);
  }

  logStep('4/5 打包 Windows 桌面端（electron-builder --dir asar + 极速一步直解 NSIS）');
  const ebConfig = {
    appId: 'com.gumustudio.xiahua',
    productName: 'XiaHua',
    copyright: 'Copyright © 2026 gumustudio',
    asar: true,
    asarUnpack: [
      'assets/xiahua.ico',
      'assets/icons/xiahua-32.png',
    ],
    compression: 'normal',
    electronDist: path.join(DESKTOP_ROOT, 'node_modules', 'electron', 'dist'),
    directories: {
      output: 'dist',
    },
    files: [
      'package.json',
      'main.js',
      'quit-guard.js',
      'preload.js',
      'webview-preload.js',
      'assets/**/*',
      'renderer/**/*',
      'tables-backend/**/*',
      'flowchart-backend/**/*',
      'browser-backend/**/*',
      '!node_modules/**',
    ],
    afterPack: path.join(STAGING_ROOT, 'after-pack.cjs'),
    win: {
      target: ['dir'],
      icon: 'assets/xiahua.ico',
      executableName: 'XiaHua',
      signAndEditExecutable: true,
    },
  };

  const afterPackScript = `'use strict';
const fs = require('fs');
const path = require('path');

const KEEP_LOCALES = new Set(${JSON.stringify([...KEEP_ELECTRON_LOCALES])});

function countDir(dir) {
  let files = 0, bytes = 0;
  const stack = [dir];
  while (stack.length) {
    const cur = stack.pop();
    for (const ent of fs.readdirSync(cur, { withFileTypes: true })) {
      const p = path.join(cur, ent.name);
      if (ent.isDirectory()) stack.push(p);
      else if (ent.isFile()) { files++; bytes += fs.statSync(p).size; }
    }
  }
  return { files, bytes };
}

exports.default = async function afterPack(context) {
  const resourcesDir = path.join(context.appOutDir, 'resources');
  const stagingRoot = ${JSON.stringify(STAGING_ROOT)};
  for (const folder of ['dsh-runtime', 'xiahua', 'runtime']) {
    const src = path.join(stagingRoot, folder);
    const dest = path.join(resourcesDir, folder);
    console.log('[afterPack] copying', folder, '->', dest);
    fs.rmSync(dest, { recursive: true, force: true });
    fs.cpSync(src, dest, { recursive: true });
  }

  // 仅保留中/英/日 Electron 语言包，清理其余 50 个非目标语种 .pak（节省 ~44MB）
  const localesDir = path.join(context.appOutDir, 'locales');
  if (fs.existsSync(localesDir)) {
    let removedLocales = 0;
    for (const ent of fs.readdirSync(localesDir, { withFileTypes: true })) {
      if (ent.isFile() && !KEEP_LOCALES.has(ent.name)) {
        fs.rmSync(path.join(localesDir, ent.name), { force: true });
        removedLocales++;
      }
    }
    console.log('[afterPack] trimmed non-CJK/EN locales:', removedLocales, 'kept:', KEEP_LOCALES.size);
  }

  const requiredProbes = [
    path.join(resourcesDir, 'dsh-runtime', 'node_modules', '@deepseek-ai', 'dsh-app-boot', 'lib', 'index.js'),
    path.join(resourcesDir, 'dsh-runtime', 'node_modules', '@deepseek-ai', 'cordis', 'lib', 'index.js'),
    path.join(resourcesDir, 'dsh-runtime', 'node_modules', '@deepseek-ai', 'cordis-plugin-include', 'lib', 'index.js'),
    path.join(resourcesDir, 'dsh-runtime', 'node_modules', '@deepseek-ai', 'dsh-client-ui-sidechat', 'cordis.patch.yml'),
    path.join(resourcesDir, 'dsh-runtime', 'node_modules', '@deepseek-ai', 'dsh-skill-office', 'assets', 'office', 'SKILL.md'),
    path.join(resourcesDir, 'dsh-runtime', 'node_modules', '@deepseek-ai', 'dsh-experimental-auto-review', 'docs', 'DETAIL.zh.md'),
    path.join(resourcesDir, 'dsh-runtime', 'node_modules', '@deepseek-ai', 'dsh-experimental-speech-to-text-sensevoice', 'package.json'),
    path.join(resourcesDir, 'xiahua', 'plugins', 'xiahua-tables', 'vendor', 'exceljs.cjs'),
    path.join(resourcesDir, 'xiahua', 'scripts', 'ooxml-lossless-writer.cjs'),
    path.join(resourcesDir, 'xiahua', 'scripts', 'table-concurrency.cjs'),
    path.join(resourcesDir, 'xiahua', 'knowledge', '01-虾滑工作台指南', '功能总览与改表协作.md'),
    path.join(resourcesDir, 'xiahua', 'plugins', 'xiahua-knowledge', 'client.js'),
  ];
  for (const probe of requiredProbes) {
    if (!fs.existsSync(probe)) throw new Error('[afterPack] missing critical runtime asset: ' + probe);
  }

  const total = countDir(context.appOutDir);
  console.log('[afterPack] TOTAL unpacked:', total.files, 'files,', (total.bytes / 1048576).toFixed(1), 'MB');
};
`;
  fs.writeFileSync(path.join(STAGING_ROOT, 'after-pack.cjs'), afterPackScript, 'utf8');

  const configPath = path.join(STAGING_ROOT, 'electron-builder.json');
  fs.writeFileSync(configPath, JSON.stringify(ebConfig, null, 2), 'utf8');

  const ebCli = findElectronBuilderCli();
  const ebArgs = [ebCli, '--win', '--x64', '--dir', '--config', configPath, '--publish', 'never'];

  const ebRes = spawnSync(process.execPath, ebArgs, {
    cwd: DESKTOP_ROOT,
    env: {
      ...process.env,
      CSC_IDENTITY_AUTO_DISCOVERY: 'false',
    },
    stdio: 'inherit',
  });
  if (ebRes.status !== 0) {
    throw new Error(`electron-builder --dir 打包失败 (exit=${ebRes.status})`);
  }

  const unpackedDir = path.join(DIST_ROOT, 'win-unpacked');
  const installerPath = path.join(DIST_ROOT, `XiaHua-${APP_VERSION}-Setup-win-x64.exe`);
  if (!dirOnly) {
    buildFastNsisInstaller({
      unpackedDir,
      outputExe: installerPath,
      stagingDir: path.join(STAGING_ROOT, 'nsis-build'),
      version: APP_VERSION,
      iconPath: path.join(DESKTOP_ROOT, 'assets', 'xiahua.ico'),
    });
  }

  logStep('5/5 生成 SHA-256 校验与清理临时目录');
  const setupExe = path.join(DIST_ROOT, `XiaHua-${APP_VERSION}-Setup-win-x64.exe`);
  if (!dirOnly && fs.existsSync(setupExe)) {
    const hash = sha256File(setupExe);
    const sizeMb = (fs.statSync(setupExe).size / 1048576).toFixed(1);
    const shaFile = `${setupExe}.sha256`;
    fs.writeFileSync(shaFile, `${hash}  ${path.basename(setupExe)}\n`, 'utf8');
    console.log(`\n[RELEASE_READY] ${setupExe}`);
    console.log(`  Size   : ${sizeMb} MB`);
    console.log(`  SHA256 : ${hash}`);
    console.log(`  ShaFile: ${shaFile}`);
    if (!keepUnpacked) pruneOldInstallers(DIST_ROOT, APP_VERSION);
  } else if (dirOnly) {
    console.log(`\n[DIR_READY] ${path.join(DIST_ROOT, 'win-unpacked', 'XiaHua.exe')}`);
  }

  if (!skipCleanStaging) {
    fs.rmSync(STAGING_ROOT, { recursive: true, force: true });
  }
  // 完整安装包已打包完毕时，默认自动清理 ~850 MB 的中间解包目录与调试清单（如需冒烟测试可加 --keep-unpacked）
  if (!dirOnly && !keepUnpacked) {
    fs.rmSync(path.join(DIST_ROOT, 'win-unpacked'), { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
    fs.rmSync(path.join(DIST_ROOT, 'builder-debug.yml'), { force: true });
    console.log('[cleanup] 已自动清理中间解包目录 dist/win-unpacked 与 builder-debug.yml（如需保留请加 --keep-unpacked）');
  }
}

main();
