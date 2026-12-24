const { canQuit } = require('./quit-guard');
const { app, dialog, BrowserWindow, ipcMain, Menu, nativeImage, shell, Tray } = require('electron');
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const net = require('net');
const path = require('path');
const { pathToFileURL } = require('url');
const { registerTablesIpc } = require('./tables-backend/ipc-register');
const { registerFlowchartIpc } = require('./flowchart-backend/ipc-register');
const { createBrowserCdpController } = require('./browser-backend/cdp-controller');
const { createBrowserControlServer } = require('./browser-backend/http-server');

const PROCESS_STARTED_AT = Date.now();
const DESKTOP_ROOT = __dirname;
const IS_PACKAGED = app.isPackaged;
const MAIN_ROOT = IS_PACKAGED ? process.resourcesPath : path.resolve(DESKTOP_ROOT, '..');
const XIAHUA_DIR = path.join(MAIN_ROOT, 'xiahua');
const DSH_DIR = IS_PACKAGED
  ? path.join(process.resourcesPath, 'dsh-runtime')
  : path.join(MAIN_ROOT, 'deepseek-harness');
const PATCH_TEMPLATE = path.join(XIAHUA_DIR, 'cordis.patch.yml');
const APP_PKG = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(DESKTOP_ROOT, 'package.json'), 'utf8'));
  } catch {
    return {};
  }
})();
const APP_VERSION = typeof APP_PKG.version === 'string' && APP_PKG.version.trim() ? APP_PKG.version.trim() : '1.2.4';

const { ensureWebProfileSeeded } = require(path.join(XIAHUA_DIR, 'scripts', 'bootstrap-profile.cjs'));
const { materializeRuntimePatch } = require(path.join(XIAHUA_DIR, 'scripts', 'runtime-patch.cjs'));
const {
  resolveXiaHuaPaths,
  ensureXiaHuaDataDirs,
  migrateRepoDshHomeIfNeeded,
} = require(path.join(XIAHUA_DIR, 'scripts', 'xiahua-paths.cjs'));

// 统一将 Electron userData 与全部虾滑用户可写数据固定收拢到 %APPDATA%\XiaHua
// （支持 XIAHUA_USER_DATA_DIR / XIAHUA_DATA_DIR 覆盖以便自动化冒烟隔离）
const RESOLVED_USER_DATA_DIR = path.resolve(
  (process.env.XIAHUA_USER_DATA_DIR || '').trim()
  || (process.env.XIAHUA_DATA_DIR || '').trim()
  || path.join(app.getPath('appData'), 'XiaHua')
);
const XIAHUA_PATHS = resolveXiaHuaPaths({
  dataDir: RESOLVED_USER_DATA_DIR,
  dshHome: path.join(RESOLVED_USER_DATA_DIR, 'dsh-home'),
});
app.setPath('userData', XIAHUA_PATHS.dataDir);
ensureXiaHuaDataDirs(XIAHUA_PATHS);
const REPO_MIGRATION_RESULT = IS_PACKAGED
  ? { migrated: false, migratedItems: [] }
  : migrateRepoDshHomeIfNeeded(MAIN_ROOT, XIAHUA_PATHS);

const XIAHUA_DATA_DIR = XIAHUA_PATHS.dataDir;
const DSH_HOME = XIAHUA_PATHS.dshHome;
const NODE_COMPILE_CACHE_DIR = XIAHUA_PATHS.compileCacheDir;
const ENV_FILE = IS_PACKAGED ? path.join(XIAHUA_DATA_DIR, '.env') : path.join(MAIN_ROOT, '.env');

function parseArgValue(flag) {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < process.argv.length) return process.argv[idx + 1];
  return '';
}

const SMOKE_VERIFY_PATH = parseArgValue('--smoke-verify');
const SMOKE_OPEN_TABLES = process.argv.includes('--smoke-open-tables');
const SMOKE_TABLES_MODE = parseArgValue('--smoke-tables-mode');
const SMOKE_NEW_CHAT = process.argv.includes('--smoke-new-chat');
const SMOKE_SETTINGS_TAB = parseArgValue('--smoke-settings-tab');
const SMOKE_SKILLS_PANEL = process.argv.includes('--smoke-skills-panel');
const SMOKE_SLASH_SKILLS = process.argv.includes('--smoke-slash-skills');
const SMOKE_HELP_MODAL = process.argv.includes('--smoke-help-modal');
const SMOKE_BRANCH_DROPDOWN = process.argv.includes('--smoke-branch-dropdown');
const SMOKE_TABLES_EDITOR = parseArgValue('--smoke-tables-editor');
const SMOKE_FLOW_BROWSER = parseArgValue('--smoke-flow-browser');
const EXTERNAL_DSH_URL = parseArgValue('--dsh-url') || process.env.XIAHUA_DSH_URL || '';

// 单实例锁：再次双击启动脚本时直接秒唤托盘中的既有窗口，零等待不重拉 DSH
if (!SMOKE_VERIFY_PATH) {
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
    process.exit(0);
  }
}

let mainWindow = null;
let tray = null;
let dshChild = null;
let tablesIpcHandle = null;
let flowchartIpcHandle = null;
let browserController = null;
let browserControlServer = null;
let isQuitting = false;
let hasShownTrayHint = false;
let dshState = {
  status: 'starting', // 'starting' | 'connected' | 'error'
  url: '',
  port: 0,
  error: '',
  logs: [],
  bootMode: 'prebuilt',
  readyMs: 0,
};

function loadEnvFile(filePath) {
  const loaded = {};
  if (!fs.existsSync(filePath)) return loaded;
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    loaded[key] = val;
  }
  return loaded;
}

function findAvailablePort(preferredPort) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    server.on('error', () => {
      const fallback = net.createServer();
      fallback.unref();
      fallback.listen(0, '127.0.0.1', () => {
        const addr = fallback.address();
        const port = typeof addr === 'object' && addr ? addr.port : 3081;
        fallback.close(() => resolve(port));
      });
    });
    server.listen(preferredPort, '127.0.0.1', () => {
      server.close(() => resolve(preferredPort));
    });
  });
}

function pushDshLog(line) {
  const trimmed = String(line || '').trim();
  if (!trimmed) return;
  dshState.logs = [...dshState.logs.slice(-60), trimmed];
}

function broadcastDshState() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('dsh:state', { ...dshState });
  }
}

function updateDshState(patch) {
  dshState = { ...dshState, ...patch };
  broadcastDshState();
}

function stopDshProcess() {
  if (!dshChild) return;
  const child = dshChild;
  dshChild = null;
  try {
    if (process.platform === 'win32' && child.pid) {
      execFileSync('taskkill', ['/F', '/T', '/PID', String(child.pid)], {
        windowsHide: true,
        stdio: 'ignore',
      });
    } else {
      child.kill('SIGTERM');
    }
  } catch {
    try {
      child.kill('SIGKILL');
    } catch {
      // ignore
    }
  }
}

let checkingQuit = false;
async function quitApplicationCompletely() {
  if (checkingQuit || isQuitting) return false;
  checkingQuit = true;
  try {
    if (mainWindow && !mainWindow.isDestroyed() && !SMOKE_VERIFY_PATH) {
      const allowed = await canQuit(
        () => mainWindow.webContents.executeJavaScript('window.__xiahuaEditStatus?.()'),
        options => {
          showMainWindow();
          return dialog.showMessageBox(mainWindow, options);
        },
      );
      if (!allowed) return false;
    }
    isQuitting = true;
  } finally {
    checkingQuit = false;
  }
  try {
    tablesIpcHandle?.dispose();
  } catch {
    // ignore
  }
  try {
    flowchartIpcHandle?.dispose();
  } catch {
    // ignore
  }
  try {
    browserControlServer?.close();
    browserController?.dispose();
  } catch {
    // ignore
  }
  stopDshProcess();
  if (tray) {
    try {
      tray.destroy();
    } catch {
      // ignore
    }
    tray = null;
  }
  app.quit();
  return true;
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow.show();
  mainWindow.focus();
}

function resolveTrayIcon() {
  const candidates = [
    path.join(DESKTOP_ROOT, 'assets', 'xiahua.ico'),
    path.join(DESKTOP_ROOT, 'assets', 'icons', 'xiahua-32.png'),
    path.join(DESKTOP_ROOT, 'assets', 'xiahua.png'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      const img = nativeImage.createFromPath(p);
      if (!img.isEmpty()) return img;
    }
  }
  return nativeImage.createEmpty();
}

function createTray() {
  if (SMOKE_VERIFY_PATH || tray) return;
  tray = new Tray(resolveTrayIcon());
  tray.setToolTip('虾滑 · 游戏策划 AI 工作台');

  const menu = Menu.buildFromTemplate([
    {
      label: '打开虾滑',
      click: () => showMainWindow(),
    },
    {
      label: '重启本地 AI 引擎',
      click: () => {
        showMainWindow();
        startManagedDsh();
      },
    },
    { type: 'separator' },
    {
      label: '彻底退出（关闭引擎）',
      click: () => quitApplicationCompletely(),
    },
  ]);

  tray.setContextMenu(menu);
  tray.on('click', () => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      createWindow();
      return;
    }
    if (mainWindow.isVisible() && !mainWindow.isMinimized()) {
      mainWindow.focus();
    } else {
      showMainWindow();
    }
  });
  tray.on('double-click', () => showMainWindow());
}

async function startManagedDsh() {
  if (EXTERNAL_DSH_URL) {
    updateDshState({
      status: 'connected',
      url: EXTERNAL_DSH_URL,
      port: Number(new URL(EXTERNAL_DSH_URL).port || 3080),
      error: '',
      bootMode: 'external',
      readyMs: Date.now() - PROCESS_STARTED_AT,
    });
    return;
  }

  stopDshProcess();
  const bootStartedAt = Date.now();
  updateDshState({ status: 'starting', url: '', error: '', readyMs: 0 });

  if (!fs.existsSync(DSH_DIR)) {
    updateDshState({ status: 'error', error: `未找到 deepseek-harness 目录: ${DSH_DIR}` });
    return;
  }
  ensureXiaHuaDataDirs(XIAHUA_PATHS);
  if (REPO_MIGRATION_RESULT?.migrated) {
    pushDshLog(
      `[XiaHua Desktop] Migrated legacy repo .dsh-home -> ${XIAHUA_DATA_DIR} (${REPO_MIGRATION_RESULT.migratedItems.join(', ')})`
    );
  }
  try {
    const seedResult = ensureWebProfileSeeded(DSH_HOME, { dshDir: DSH_DIR, silent: true });
    if (seedResult.addedBundles.length > 0) {
      pushDshLog(`[XiaHua Desktop] Seeded ${seedResult.addedBundles.length} default builtin bundles`);
    }
    if (seedResult.marketSeededNow) {
      pushDshLog('[XiaHua Desktop] Seeded default community plugin market indexes');
    }
  } catch (err) {
    pushDshLog(`[XiaHua Desktop] Profile seed warning: ${err instanceof Error ? err.message : String(err)}`);
  }

  let runtimePatchPath = '';
  try {
    runtimePatchPath = materializeRuntimePatch({
      templatePath: PATCH_TEMPLATE,
      xiahuaDir: XIAHUA_DIR,
      outputDir: XIAHUA_DATA_DIR,
    });
  } catch (err) {
    updateDshState({
      status: 'error',
      error: `生成运行时插件配置失败: ${err instanceof Error ? err.message : String(err)}`,
    });
    return;
  }

  const fileEnv = loadEnvFile(ENV_FILE);
  const preferred = Number(fileEnv.XIAHUA_DESKTOP_PORT || 3081);
  const port = await findAvailablePort(Number.isFinite(preferred) && preferred > 0 ? preferred : 3081);

  let browserCtlInfo = { url: '', token: '' };
  if (browserControlServer) {
    try {
      browserCtlInfo = await browserControlServer.ensureStarted();
      pushDshLog(`[XiaHua Desktop] Native CDP browser bridge listening on ${browserCtlInfo.url}`);
    } catch (err) {
      pushDshLog(`[XiaHua Desktop] Browser bridge warning: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const bundledNodeBin = path.join(process.resourcesPath, 'runtime', process.platform === 'win32' ? 'node.exe' : 'node');
  const useBundledNode = IS_PACKAGED && fs.existsSync(bundledNodeBin);
  const env = {
    ...process.env,
    ...fileEnv,
    XIAHUA_DATA_DIR,
    DSH_HOME,
    XIAHUA_ROOT: XIAHUA_DIR,
    XIAHUA_DSH_DIR: DSH_DIR,
    XIAHUA_APP_ROOT: DESKTOP_ROOT,
    XIAHUA_APP_VERSION: APP_VERSION,
    XIAHUA_ELECTRON_VERSION: process.versions.electron || '',
    XIAHUA_UNIVER_VERSION: (APP_PKG.dependencies && APP_PKG.dependencies['@univerjs/presets']) || '',
    XIAHUA_EXCELJS_VERSION: (APP_PKG.dependencies && APP_PKG.dependencies.exceljs) || '',
    ...(browserCtlInfo.url ? {
      XIAHUA_BROWSER_CTL_URL: browserCtlInfo.url,
      XIAHUA_BROWSER_CTL_TOKEN: browserCtlInfo.token,
    } : {}),
    // 启用 Node 24 原生 V8 字节码编译缓存，二次及后续冷启动大幅提速
    NODE_COMPILE_CACHE: NODE_COMPILE_CACHE_DIR,
  };

  // 兼容打包态（dsh-runtime/lib/bin.js）与源码开发态（deepseek-harness/apps/cli/lib/bin.js）
  const packagedEntry = path.join(DSH_DIR, 'lib', 'bin.js');
  const devPrebuiltEntry = path.join(DSH_DIR, 'apps', 'cli', 'lib', 'bin.js');
  const usePackagedEntry = fs.existsSync(packagedEntry);
  const useDevPrebuilt = !usePackagedEntry && fs.existsSync(devPrebuiltEntry);
  const bootMode = usePackagedEntry ? 'bundled' : useDevPrebuilt ? 'prebuilt' : 'tsx-dev';

  const nodeBin = useBundledNode
    ? bundledNodeBin
    : (process.platform === 'win32' ? 'node.exe' : 'node');
  const entryArgs = usePackagedEntry
    ? ['lib/bin.js']
    : useDevPrebuilt
      ? ['apps/cli/lib/bin.js']
      : ['--import', 'tsx/esm', 'apps/cli/src/bin.ts'];

  const args = [
    '--heapsnapshot-near-heap-limit=1',
    '--report-on-fatalerror',
    ...entryArgs,
    'web',
    '--patch',
    runtimePatchPath,
    '--port',
    String(port),
    '--no-open',
  ];

  pushDshLog(`[XiaHua Desktop] Starting engine (${bootMode}) on port ${port}...`);
  const child = spawn(nodeBin, args, {
    cwd: DSH_DIR,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  dshChild = child;

  const stripAnsi = (str) => str.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '');

  const handleOutput = (chunk) => {
    const text = stripAnsi(chunk.toString('utf8'));
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      pushDshLog(line);
      const match = line.match(/dsh web:\s+(http:\/\/127\.0\.0\.1:\d+\/\?token=\S+|http:\/\/127\.0\.0\.1:\d+\/?)/i);
      if (match && match[1]) {
        const readyMs = Date.now() - bootStartedAt;
        const totalMs = Date.now() - PROCESS_STARTED_AT;
        pushDshLog(`[XiaHua Desktop] Engine ready in ${readyMs} ms (wall ${totalMs} ms)`);
        if (SMOKE_VERIFY_PATH) {
          console.log(`[STARTUP_TIMING] mode=${bootMode} engineReadyMs=${readyMs} wallReadyMs=${totalMs}`);
        }
        updateDshState({
          status: 'connected',
          url: match[1].trim(),
          port,
          error: '',
          bootMode,
          readyMs,
        });
      }
    }
  };

  child.stdout?.on('data', handleOutput);
  child.stderr?.on('data', handleOutput);

  child.on('error', (err) => {
    pushDshLog(`[error] ${err.message}`);
    if (dshChild === child && !isQuitting) {
      updateDshState({ status: 'error', error: `启动本地引擎失败: ${err.message}` });
    }
  });

  child.on('exit', (code, signal) => {
    pushDshLog(`[exit] code=${code} signal=${signal}`);
    if (dshChild === child) {
      dshChild = null;
      if (!isQuitting && dshState.status !== 'error') {
        updateDshState({
          status: 'error',
          error: `本地引擎进程已退出 (code=${code ?? 'null'})`,
        });
      }
    }
  });
}

function createWindow() {
  const iconPath = path.join(DESKTOP_ROOT, 'assets', 'xiahua.ico');
  mainWindow = new BrowserWindow({
    width: 1460,
    height: 900,
    minWidth: 1080,
    minHeight: 680,
    title: '虾滑 · 游戏策划 AI 工作台',
    backgroundColor: '#f9fafb',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(DESKTOP_ROOT, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
    },
  });

  mainWindow.setMenuBarVisibility(false);
  mainWindow.loadFile(path.join(DESKTOP_ROOT, 'renderer', 'index.html'));

  mainWindow.webContents.on('did-finish-load', () => {
    broadcastDshState();
  });

  if (SMOKE_VERIFY_PATH) {
    mainWindow.webContents.on('console-message', (event) => {
      if (typeof event.message === 'string' && event.message.startsWith('[SMOKE_')) {
        console.log(event.message);
      }
    });
  }

  // 点击关闭按钮时默认隐藏到系统托盘，保持引擎常驻以实现二次秒开；彻底退出由托盘菜单或状态栏触发
  mainWindow.on('close', (event) => {
    if (!isQuitting && !SMOKE_VERIFY_PATH) {
      event.preventDefault();
      mainWindow.hide();
      if (tray && !hasShownTrayHint && process.platform === 'win32') {
        hasShownTrayHint = true;
        try {
          tray.displayBalloon({
            title: '虾滑已收起至系统托盘',
            content: '本地 AI 引擎继续在后台保活，点击托盘图标可秒开；右键托盘可彻底退出。',
            noSound: true,
          });
        } catch {
          // ignore
        }
      }
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// 初始化原生同屏真浏览器 CDP 控制器与本地回环鉴权服务
browserController = createBrowserCdpController({
  app,
  ipcMain,
  getMainWindow: () => mainWindow,
});
browserControlServer = createBrowserControlServer(browserController);

// 抢跑启动：在 app.whenReady() 之前立即并行拉起本地 DSH，与 Chromium 初始化完全重叠
startManagedDsh();
tablesIpcHandle = registerTablesIpc({
  ipcMain,
  dataDir: XIAHUA_DATA_DIR,
  tablesCacheDir: XIAHUA_PATHS.tablesCacheDir,
  dshHome: DSH_HOME,
  getMainWindow: () => mainWindow,
});
flowchartIpcHandle = registerFlowchartIpc({
  ipcMain,
  dataDir: XIAHUA_DATA_DIR,
  getMainWindow: () => mainWindow,
});

app.on('second-instance', () => {
  showMainWindow();
});

ipcMain.handle('xiahua:get-dsh-state', () => ({ ...dshState }));

ipcMain.handle('xiahua:restart-dsh', async () => {
  await startManagedDsh();
  return { ...dshState };
});

ipcMain.handle('xiahua:quit-app', () => quitApplicationCompletely());

ipcMain.handle('xiahua:get-meta', () => ({
  version: APP_VERSION,
  milestone: 'XiaHua Desktop',
  mainRoot: MAIN_ROOT,
  dataDir: XIAHUA_DATA_DIR,
  dshHome: DSH_HOME,
  tablesCacheDir: XIAHUA_PATHS.tablesCacheDir,
  patchFile: PATCH_TEMPLATE,
  defaultModel: 'zai-coding-cn / glm-5.3-flash',
  webviewPreloadUrl: pathToFileURL(path.join(DESKTOP_ROOT, 'webview-preload.js')).href,
  smokeOpenTables: SMOKE_OPEN_TABLES,
  smokeTablesMode: SMOKE_TABLES_MODE,
  smokeTablesEditor: SMOKE_TABLES_EDITOR,
  smokeFlowBrowser: SMOKE_FLOW_BROWSER,
  smokeNewChat: SMOKE_NEW_CHAT,
  smokeSettingsTab: SMOKE_SETTINGS_TAB,
  smokeSkillsPanel: SMOKE_SKILLS_PANEL,
  smokeSlashSkills: SMOKE_SLASH_SKILLS,
  smokeHelpModal: SMOKE_HELP_MODAL,
  smokeBranchDropdown: SMOKE_BRANCH_DROPDOWN,
}));

ipcMain.handle('xiahua:open-external', async (_event, targetUrl) => {
  if (typeof targetUrl === 'string' && /^https?:\/\//i.test(targetUrl)) {
    await shell.openExternal(targetUrl);
    return true;
  }
  return false;
});

let smokeCaptureScheduled = false;

ipcMain.on('xiahua:webview-ready', async () => {
  if (!SMOKE_VERIFY_PATH || smokeCaptureScheduled || !mainWindow || mainWindow.isDestroyed()) return;
  smokeCaptureScheduled = true;
  console.log(`[STARTUP_TIMING] webviewLoadedWallMs=${Date.now() - PROCESS_STARTED_AT}`);
  setTimeout(async () => {
    try {
      const image = await mainWindow.webContents.capturePage();
      fs.mkdirSync(path.dirname(SMOKE_VERIFY_PATH), { recursive: true });
      fs.writeFileSync(SMOKE_VERIFY_PATH, image.toPNG());
      console.log(`[SMOKE_VERIFY_OK] ${SMOKE_VERIFY_PATH}`);
    } catch (err) {
      console.error('[SMOKE_VERIFY_ERR]', err);
      process.exitCode = 1;
    } finally {
      isQuitting = true;
      stopDshProcess();
      app.exit(process.exitCode || 0);
    }
  }, 3200);
});

app.whenReady().then(() => {
  createTray();
  createWindow();

  if (SMOKE_VERIFY_PATH) {
    setTimeout(() => {
      console.error('[SMOKE_VERIFY_TIMEOUT]', dshState);
      isQuitting = true;
      stopDshProcess();
      app.exit(1);
    }, 60_000);
  }
});

app.on('before-quit', (event) => {
  if (!isQuitting && !SMOKE_VERIFY_PATH) {
    event.preventDefault();
    void quitApplicationCompletely();
    return;
  }
  isQuitting = true;
  try { browserControlServer?.close(); } catch {}
  try { browserController?.dispose(); } catch {}
  stopDshProcess();
});

app.on('window-all-closed', () => {
  if (isQuitting || SMOKE_VERIFY_PATH) {
    isQuitting = true;
    stopDshProcess();
    if (process.platform !== 'darwin') {
      app.quit();
    }
  }
});
