/**
 * 只读读取并监听 $DSH_HOME/xiahua-settings.json，
 * 为独立表格编辑器提供「游戏项目」当前环境与「策划表格」简洁模式配置（使用者名称 / 默认只看自己清单）。
 * 严禁修改 xiahua-settings.json（写入权唯一归属 xiahua-settings 插件）。
 */
const fs = require('node:fs');
const path = require('node:path');

const SETTINGS_FILE = 'xiahua-settings.json';

function createSettingsReader(dshHome, onSettingsChange) {
  const settingsPath = path.join(dshHome, SETTINGS_FILE);
  let watcher = null;
  let debounceTimer = null;

  function read() {
    const fallback = {
      activeProfile: {
        id: 'default',
        name: '默认环境',
        excelFolder: '',
        projectFolder: '',
        flowchartFolder: '',
      },
      simpleMode: {
        userName: '',
        autoOnlyMineFiles: [],
        highlightColor: '#D6E4F0',
      },
    };

    try {
      if (!fs.existsSync(settingsPath)) return fallback;
      const raw = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
      const profiles = Array.isArray(raw?.profiles) ? raw.profiles : [];
      const activeId = raw?.activeProfileId || profiles[0]?.id || 'default';
      const active = profiles.find((p) => p && p.id === activeId) || profiles[0] || fallback.activeProfile;
      const sm = active?.simpleMode || raw?.simpleMode || {};
      const autoList = Array.isArray(sm.autoOnlyMineFiles)
        ? sm.autoOnlyMineFiles.map((s) => String(s || '').trim()).filter(Boolean)
        : [];
      return {
        activeProfile: {
          id: String(active?.id || 'default'),
          name: String(active?.name || '默认环境'),
          excelFolder: String(active?.excelFolder || '').trim(),
          projectFolder: String(active?.projectFolder || '').trim(),
          flowchartFolder: String(active?.flowchartFolder || '').trim(),
        },
        simpleMode: {
          userName: String(sm.userName || '').trim(),
          autoOnlyMineFiles: autoList,
          highlightColor: String(sm.presetColor || sm.highlightColor || '#D6E4F0'),
        },
      };
    } catch {
      return fallback;
    }
  }

  function startWatch() {
    if (watcher) return;
    try {
      fs.mkdirSync(dshHome, { recursive: true });
      watcher = fs.watch(dshHome, { persistent: false }, (_eventType, fileName) => {
        if (fileName && String(fileName).toLowerCase() !== SETTINGS_FILE) return;
        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          debounceTimer = null;
          if (typeof onSettingsChange === 'function') {
            onSettingsChange(read());
          }
        }, 200);
      });
      watcher.on('error', () => {
        // ignore transient watcher error
      });
    } catch {
      watcher = null;
    }
  }

  function dispose() {
    if (debounceTimer) clearTimeout(debounceTimer);
    try {
      watcher?.close();
    } catch {
      // ignore
    }
    watcher = null;
  }

  return { read, startWatch, dispose };
}

module.exports = { createSettingsReader };
