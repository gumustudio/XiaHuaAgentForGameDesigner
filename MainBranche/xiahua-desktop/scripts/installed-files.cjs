'use strict';

// 生成及消费安装清单。只遍历实际文件树，不使用清单内容拼接删除路径。
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const MANIFEST = 'resources/xiahua-manifest.json';
function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function walk(root, visit, entries) {
  if (!path.isAbsolute(root) || root === path.parse(root).root || fs.lstatSync(root).isSymbolicLink()) {
    throw new Error('安装目录无效');
  }
  function scan(folder) {
    for (const item of fs.readdirSync(folder, {withFileTypes:true})) {
      if (item.isSymbolicLink()) continue;
      const full = path.join(folder, item.name);
      const key = path.relative(root, full).split(path.sep).join('/');
      // 卸载时不进入用户新建的目录，也不跟随被替换成目录的原文件。
      if (entries && (!Object.hasOwn(entries, key) || item.isDirectory() !== (entries[key] === null))) continue;
      if (item.isDirectory()) scan(full);
      if (item.isDirectory() || item.isFile()) visit(full, key, item.isDirectory());
    }
  }
  scan(root);
}

function createManifest(root) {
  const entries = Object.create(null);
  walk(root, (file, key, directory) => {
    if (key !== MANIFEST) entries[key] = directory ? null : digest(fs.readFileSync(file));
  });
  return { product:'XiaHua', entries };
}

function cleanInstalledFiles(root, manifest) {
  if (manifest?.product !== 'XiaHua' || !manifest.entries?.['XiaHua.exe'] || !manifest.entries['resources/app.asar']) {
    throw new Error('无法核实虾滑文件清单');
  }
  walk(root, (file, key, directory) => {
    const expected = manifest.entries[key];
    if (directory) {
      if (expected === null && !fs.readdirSync(file).length) fs.rmdirSync(file);
    } else if (expected && digest(fs.readFileSync(file)) === expected) {
      fs.unlinkSync(file);
    }
  }, manifest.entries);
}

if (require.main === module) {
  const [root, recordedHash, fallbackPath, fallbackHash] = process.argv.slice(2);
  const installed = path.join(root, MANIFEST);
  // 旧版未保存清单，升级时只清理和新版内容完全相同的文件，其他文件留在备份目录。
  const hasManifest = /^[a-f0-9]{64}$/i.test(recordedHash);
  const bytes = fs.readFileSync(hasManifest ? installed : fallbackPath);
  const hash = digest(bytes);
  if (hash !== (hasManifest ? recordedHash : fallbackHash)) throw new Error('安装清单不匹配，保留原文件');
  const manifest = JSON.parse(bytes.toString('utf8'));
  if (hasManifest) manifest.entries[MANIFEST] = hash;
  cleanInstalledFiles(root, manifest);
}

module.exports = { MANIFEST, createManifest, cleanInstalledFiles, digest };
