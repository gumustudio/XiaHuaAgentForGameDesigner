/**
 * 只清理桌面端构建中间产物，保留安装包及旧版用户目录。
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
];

let cleaned = 0;
for (const target of targets) {
  if (!fs.existsSync(target)) continue;
  fs.rmSync(target, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
  console.log('[clean] removed:', path.relative(mainRoot, target));
  cleaned++;
}

if (cleaned === 0) {
  console.log('[clean] 没有需要清理的构建中间产物。');
}
