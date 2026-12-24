/**
 * 一键清理虾滑桌面端构建中间产物与历史废弃缓存（保留最新安装包与所有源码/用户数据）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.resolve(__dirname, '..');
const mainRoot = path.resolve(desktopRoot, '..');

const targets = [
  path.join(desktopRoot, 'build-staging'),
  path.join(desktopRoot, 'dist', 'win-unpacked'),
  path.join(desktopRoot, 'dist', 'builder-debug.yml'),
  path.join(mainRoot, '.dsh-home'),
  path.join(mainRoot, '.node-compile-cache'),
];

let cleaned = 0;
for (const target of targets) {
  if (!fs.existsSync(target)) continue;
  fs.rmSync(target, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
  console.log('[clean] removed:', path.relative(mainRoot, target));
  cleaned++;
}

if (cleaned === 0) {
  console.log('[clean] 工作区已干净，无多余构建缓存或废旧目录。');
}
