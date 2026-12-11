/**
 * 虾滑 V2 本地回环浏览器操控 HTTP 服务（127.0.0.1 随机端口 + 一次性 256-bit Bearer Token 鉴权）。
 *
 * 仅供 Electron 启动的 DSH 子进程中的 `xiahua-browser` 插件通过环境变量调用：
 * - XIAHUA_BROWSER_CTL_URL
 * - XIAHUA_BROWSER_CTL_TOKEN
 * 严禁监听非 127.0.0.1 地址，零外部网络暴露。
 */
'use strict';

const crypto = require('crypto');
const http = require('http');

function timingSafeBearerMatch(authHeader, expectedToken) {
  if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) return false;
  const provided = authHeader.slice(7).trim();
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expectedToken, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function readJsonBody(req, maxBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, statusCode, payload) {
  const buf = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': String(buf.length),
  });
  res.end(buf);
}

function createBrowserControlServer(controller) {
  const token = crypto.randomBytes(32).toString('hex');
  let server = null;
  let port = 0;
  let startPromise = null;

  function ensureStarted() {
    if (startPromise) return startPromise;
    startPromise = new Promise((resolve, reject) => {
      server = http.createServer(async (req, res) => {
        try {
          if (!timingSafeBearerMatch(req.headers.authorization, token)) {
            sendJson(res, 401, { ok: false, error: 'Unauthorized' });
            return;
          }

          const url = new URL(req.url || '/', 'http://127.0.0.1');
          const pathname = url.pathname.replace(/\/+$/, '') || '/';
          const method = String(req.method || 'GET').toUpperCase();

          if (method === 'GET' && (pathname === '/health' || pathname === '/status')) {
            sendJson(res, 200, controller.getStatus());
            return;
          }

          if (method === 'POST') {
            const body = await readJsonBody(req);
            if (pathname === '/navigate') {
              const result = await controller.handleNavigate(body);
              sendJson(res, 200, result);
              return;
            }
            if (pathname === '/snapshot') {
              const result = await controller.handleSnapshot(body);
              sendJson(res, 200, result);
              return;
            }
            if (pathname === '/act') {
              const result = await controller.handleAct(body);
              sendJson(res, 200, result);
              return;
            }
            if (pathname === '/screenshot') {
              const result = await controller.handleScreenshot(body);
              sendJson(res, 200, result);
              return;
            }
            if (pathname === '/extract') {
              const result = await controller.handleExtract(body);
              sendJson(res, 200, result);
              return;
            }
          }

          sendJson(res, 404, { ok: false, error: `Unknown endpoint: ${method} ${pathname}` });
        } catch (err) {
          sendJson(res, 500, {
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      });

      server.on('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        port = typeof addr === 'object' && addr ? addr.port : 0;
        resolve({ url: `http://127.0.0.1:${port}`, port, token });
      });
    });
    return startPromise;
  }

  function close() {
    if (server) {
      try { server.close(); } catch { /* ignore */ }
      server = null;
    }
    port = 0;
    startPromise = null;
  }

  return {
    ensureStarted,
    getConnectionInfo: () => ({ url: port ? `http://127.0.0.1:${port}` : '', port, token }),
    close,
  };
}

module.exports = {
  createBrowserControlServer,
};
