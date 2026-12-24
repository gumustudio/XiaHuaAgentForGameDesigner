import fs from 'node:fs';
import path from 'node:path';

// npm 的生命周期脚本提供 npm_execpath。直接调用构建脚本时，使用 Node 同目录下的 npm。
export function resolveNpmCli() {
  const bin = path.dirname(process.execPath);
  const cli = [
    process.env.npm_execpath,
    path.join(bin, 'node_modules/npm/bin/npm-cli.js'),
    path.resolve(bin, '../lib/node_modules/npm/bin/npm-cli.js'),
  ].find(p => p && path.basename(p) === 'npm-cli.js' && fs.existsSync(p));
  if (!cli) throw new Error('未找到 npm CLI，请先安装带 npm 的 Node.js。');
  return cli;
}
