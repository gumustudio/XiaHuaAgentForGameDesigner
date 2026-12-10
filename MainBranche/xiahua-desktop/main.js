const { app, BrowserWindow, ipcMain, shell } = require('electron');
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const net = require('net');
const path = require('path');

const DESKTOP_ROOT = __dirname;
const MAIN_ROOT = path.resolve(DESKTOP_ROOT, '..');
const DSH_DIR = path.join(MAIN_ROOT, 'deepseek-harness');
const DSH_HOME = path.join(MAIN_ROOT, '.dsh-home');
const PATCH_FILE = path.join(MAIN_ROOT, 'xiahua', 'cordis.patch.yml');
const ENV_FILE = path.join(MAIN_ROOT, '.env');

let mainWindow = null;
let dshChild = null;
let isQuitting = false;
let dshState = {
  status: 'starting', // 'starting' | 'connected' | 'error'
  url: '',
  port: 0,
  error: '',
  logs: [],
};

function parseArgValue(flag) {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < process.argv.length) return process.argv[idx + 1];
  return '';
}

const SMOKE_VERIFY_PATH = parseArgValue('--smoke-verify');
const SMOKE_OPEN_TABLES = process.argv.includes('--smoke-open-tables');
const SMOKE_NEW_CHAT = process.argv.includes('--smoke-new-chat');
const EXTERNAL_DSH_URL = parseArgValue('--dsh-url') || process.env.XIAHUA_DSH_URL || '';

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

async function startManagedDsh() {
  if (EXTERNAL_DSH_URL) {
    updateDshState({
      status: 'connected',
      url: EXTERNAL_DSH_URL,
      port: Number(new URL(EXTERNAL_DSH_URL).port || 3080),
      error: '',
    });
    return;
  }

  stopDshProcess();
  updateDshState({ status: 'starting', url: '', error: '' });

  if (!fs.existsSync(DSH_DIR)) {
    updateDshState({ status: 'error', error: `未找到 deepseek-harness 目录: ${DSH_DIR}` });
    return;
  }
  if (!fs.existsSync(DSH_HOME)) {
    fs.mkdirSync(DSH_HOME, { recursive: true });
  }

  const fileEnv = loadEnvFile(ENV_FILE);
  const preferred = Number(fileEnv.XIAHUA_DESKTOP_PORT || 3081);
  const port = await findAvailablePort(Number.isFinite(preferred) && preferred > 0 ? preferred : 3081);

  const env = {
    ...process.env,
    ...fileEnv,
    DSH_HOME,
  };

  // Resolve system Node (not Electron binary) so dsh runs under the exact Node 24 runtime.
  const nodeBin = process.platform === 'win32' ? 'node.exe' : 'node';
  const args = [
    '--heapsnapshot-near-heap-limit=1',
    '--report-on-fatalerror',
    '--import',
    'tsx/esm',
    'apps/cli/src/bin.ts',
    'web',
    '--patch',
    PATCH_FILE,
    '--port',
    String(port),
    '--no-open',
  ];

  pushDshLog(`[XiaHua Desktop] Starting dsh web on port ${port}...`);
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
        updateDshState({
          status: 'connected',
          url: match[1].trim(),
          port,
          error: '',
        });
      }
    }
  };

  child.stdout?.on('data', handleOutput);
  child.stderr?.on('data', handleOutput);

  child.on('error', (err) => {
    pushDshLog(`[error] ${err.message}`);
    if (dshChild === child && !isQuitting) {
      updateDshState({ status: 'error', error: `启动 dsh 失败: ${err.message}` });
    }
  });

  child.on('exit', (code, signal) => {
    pushDshLog(`[exit] code=${code} signal=${signal}`);
    if (dshChild === child) {
      dshChild = null;
      if (!isQuitting && dshState.status !== 'error') {
        updateDshState({
          status: 'error',
          error: `DSH 进程已退出 (code=${code ?? 'null'})`,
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
    title: '虾滑 V2 · XiaHuaForGameDesigner',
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

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

ipcMain.handle('xiahua:get-dsh-state', () => ({ ...dshState }));

ipcMain.handle('xiahua:restart-dsh', async () => {
  await startManagedDsh();
  return { ...dshState };
});

ipcMain.handle('xiahua:get-meta', () => ({
  version: '2.0.0-m0.2',
  milestone: 'M0.5 · DeepSeek Harness 原生融合（含右侧表格树插件）',
  mainRoot: MAIN_ROOT,
  dshHome: DSH_HOME,
  patchFile: PATCH_FILE,
  defaultModel: 'zai-coding-cn / glm-5.3-flash',
  smokeOpenTables: SMOKE_OPEN_TABLES,
  smokeNewChat: SMOKE_NEW_CHAT,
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
  // Wait briefly for DSH React SPA hydration before capturing verification screenshot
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
  }, 4500);
});

app.whenReady().then(() => {
  createWindow();
  startManagedDsh();

  if (SMOKE_VERIFY_PATH) {
    // Hard safety timeout so smoke verification never hangs
    setTimeout(() => {
      console.error('[SMOKE_VERIFY_TIMEOUT]', dshState);
      isQuitting = true;
      stopDshProcess();
      app.exit(1);
    }, 60_000);
  }
});

app.on('before-quit', () => {
  isQuitting = true;
  stopDshProcess();
});

app.on('window-all-closed', () => {
  isQuitting = true;
  stopDshProcess();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
