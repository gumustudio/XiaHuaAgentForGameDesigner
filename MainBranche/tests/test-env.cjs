'use strict';
// 每个测试文件使用独立的 Node 进程和唯一的临时数据根。仅清理本进程创建的样本。
const { after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { join } = path;
const main = path.resolve(__dirname, '..');
const desktop = join(main, 'xiahua-desktop');
const plugins = join(main, 'xiahua', 'plugins');
const tables = join(plugins, 'xiahua-tables');
assert.equal(require(join(desktop, 'package.json')).name, 'xiahua-desktop', '请在虾滑仓库根目录运行');

const tempRoot = fs.realpathSync(os.tmpdir());
const tmp = fs.mkdtempSync(join(tempRoot, 'XiaHua-regression-'));
after(() => {
  const real = fs.realpathSync(tmp);
  assert.equal(path.dirname(real), tempRoot);
  assert.equal(real, tmp);
  assert.match(path.basename(real), /^XiaHua-regression-[\w-]{6}$/);
  assert.equal(fs.lstatSync(tmp).isSymbolicLink(), false);
  fs.rmSync(real, { recursive: true, maxRetries: 3, retryDelay: 100 });
});

function folder(name) {
  const dir = join(tmp, name);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
const data = folder('data');
const cache = folder('tables-cache');
Object.assign(process.env, {
  XIAHUA_DATA_DIR: data, XIAHUA_USER_DATA_DIR: data, DSH_HOME: folder('dsh-home'),
  XIAHUA_LEGACY_DATA_DIR: folder('legacy'), XIAHUA_ROOT: join(main, 'xiahua'), XIAHUA_APP_ROOT: desktop,
});
module.exports = {main, desktop, plugins, tables, tmp, folder, data, cache};
