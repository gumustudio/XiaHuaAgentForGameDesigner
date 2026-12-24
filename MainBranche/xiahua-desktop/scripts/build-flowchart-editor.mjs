/**
 * 使用 esbuild 将虾滑 V2 独立流程图工作台（React 19 + @xyflow/react + @dagrejs/dagre）
 * 打包为 Electron 渲染进程离线单包：
 * - renderer/flowchart-editor.bundle.js
 * - renderer/flowchart-editor.bundle.css
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';
import { resolveNpmCli } from './npm-cli.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.resolve(__dirname, '..');
const mainRoot = path.resolve(desktopRoot, '..');
const flowchartPluginDir = path.join(mainRoot, 'xiahua', 'plugins', 'xiahua-flowchart');
const flowchartPluginNodeModules = path.join(flowchartPluginDir, 'node_modules');
if (!fs.existsSync(flowchartPluginNodeModules) && fs.existsSync(path.join(flowchartPluginDir, 'package.json'))) {
  execFileSync(process.execPath, [resolveNpmCli(), 'ci'], {
    windowsHide: true,
    cwd: flowchartPluginDir,
    stdio: 'inherit',
  });
}
const entry = path.join(desktopRoot, 'flowchart-editor', 'src', 'index.jsx');
const outfile = path.join(desktopRoot, 'renderer', 'flowchart-editor.bundle.js');

const startedAt = Date.now();
const result = await esbuild.build({
  entryPoints: [entry],
  outfile,
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['chrome134'],
  jsx: 'automatic',
  nodePaths: [flowchartPluginNodeModules],
  alias: {
    react: path.join(desktopRoot, 'node_modules', 'react'),
    'react/jsx-runtime': path.join(desktopRoot, 'node_modules', 'react', 'jsx-runtime.js'),
    'react-dom': path.join(desktopRoot, 'node_modules', 'react-dom'),
    'react-dom/client': path.join(desktopRoot, 'node_modules', 'react-dom', 'client.js'),
  },
  minify: true,
  sourcemap: false,
  metafile: true,
  define: {
    'process.env.NODE_ENV': '"production"',
  },
  loader: {
    '.css': 'css',
    '.svg': 'dataurl',
    '.png': 'dataurl',
  },
  logLevel: 'info',
});

const outputs = Object.entries(result.metafile?.outputs || {}).map(([file, info]) => ({
  file: path.relative(desktopRoot, file),
  kb: Math.round((info.bytes / 1024) * 10) / 10,
}));
console.log(`[build:flowchart] Done in ${Date.now() - startedAt}ms`, outputs);
