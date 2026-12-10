/**
 * 使用 esbuild 将虾滑 V2 Univer 表格编辑器打包为 Electron 渲染进程离线单包。
 * 输出：
 * - renderer/tables-editor.bundle.js
 * - renderer/tables-editor.bundle.css
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.resolve(__dirname, '..');
const entry = path.join(desktopRoot, 'tables-editor', 'src', 'index.js');
const outfile = path.join(desktopRoot, 'renderer', 'tables-editor.bundle.js');

const startedAt = Date.now();
const result = await esbuild.build({
  entryPoints: [entry],
  outfile,
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['chrome134'],
  minify: true,
  sourcemap: false,
  metafile: true,
  define: {
    'process.env.NODE_ENV': '"production"',
  },
  loader: {
    '.css': 'css',
    '.woff': 'dataurl',
    '.woff2': 'dataurl',
    '.ttf': 'dataurl',
    '.svg': 'dataurl',
    '.png': 'dataurl',
  },
  logLevel: 'info',
});

const outputs = Object.entries(result.metafile?.outputs || {}).map(([file, info]) => ({
  file: path.relative(desktopRoot, file),
  kb: Math.round((info.bytes / 1024) * 10) / 10,
}));
console.log(`[build:tables] Done in ${Date.now() - startedAt}ms`, outputs);
