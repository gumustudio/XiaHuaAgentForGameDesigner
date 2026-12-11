'use strict';

/**
 * 将 `xiahua/cordis.patch.yml` 中的便携式路径占位符 `__XIAHUA_PLUGINS__`
 * 解析为当前运行环境（源码工作区或打包后的安装目录）的真实绝对路径，
 * 并原子写入到用户可写数据目录（`$XIAHUA_DATA_DIR/runtime-cordis.patch.yml`），
 * 确保应用安装在只读目录（如 `C:\Program Files\XiaHua`）或任意克隆路径下都能正常加载全部插件。
 */

const fs = require('fs');
const path = require('path');

function toPosixPath(p) {
  return String(p || '').replace(/\\/g, '/').replace(/\/+$/, '');
}

function materializeRuntimePatch({ templatePath, xiahuaDir, outputDir }) {
  if (!templatePath || !fs.existsSync(templatePath)) {
    throw new Error(`未找到 cordis.patch.yml 模板: ${templatePath}`);
  }
  const resolvedXiahuaDir = path.resolve(xiahuaDir || path.dirname(templatePath));
  const pluginsDir = path.join(resolvedXiahuaDir, 'plugins');
  if (!fs.existsSync(pluginsDir)) {
    throw new Error(`未找到虾滑插件目录: ${pluginsDir}`);
  }

  const targetDir = path.resolve(outputDir);
  fs.mkdirSync(targetDir, { recursive: true });
  const targetPath = path.join(targetDir, 'runtime-cordis.patch.yml');

  const raw = fs.readFileSync(templatePath, 'utf8');
  const rendered = raw
    .replace(/__XIAHUA_PLUGINS__/g, toPosixPath(pluginsDir))
    .replace(/__XIAHUA_ROOT__/g, toPosixPath(resolvedXiahuaDir));

  let needsWrite = true;
  if (fs.existsSync(targetPath)) {
    try {
      if (fs.readFileSync(targetPath, 'utf8') === rendered) {
        needsWrite = false;
      }
    } catch {
      needsWrite = true;
    }
  }

  if (needsWrite) {
    const tmpPath = `${targetPath}.${process.pid}.tmp`;
    fs.writeFileSync(tmpPath, rendered, 'utf8');
    fs.renameSync(tmpPath, targetPath);
  }

  return targetPath;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const readFlag = (flag) => {
    const i = args.indexOf(flag);
    return i >= 0 && i + 1 < args.length ? args[i + 1] : '';
  };
  const templatePath = readFlag('--template');
  const xiahuaDir = readFlag('--xiahua-dir');
  const outputDir = readFlag('--output-dir');
  const out = materializeRuntimePatch({ templatePath, xiahuaDir, outputDir });
  process.stdout.write(`${out}\n`);
}

module.exports = {
  materializeRuntimePatch,
};
