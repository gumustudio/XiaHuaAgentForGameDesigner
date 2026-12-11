/**
 * 虾滑 V2 DSH Webview 轻量预加载脚本（严格上下文隔离）。
 * 仅暴露单向消息桥接：当用户在右侧「策划表格」树中双击表格时，通知外层桌面壳在独立表格编辑器中打开。
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('__XIAHUA_HOST_IPC__', {
  openTableInEditor(payload) {
    if (!payload || typeof payload.filePath !== 'string' || !payload.filePath.trim()) return false;
    ipcRenderer.sendToHost('xiahua:open-table-editor', {
      filePath: payload.filePath,
      fileName: payload.fileName || '',
      relPath: payload.relPath || '',
      projectName: payload.projectName || '',
    });
    return true;
  },
  openBrowserDock(url) {
    ipcRenderer.sendToHost('xiahua:open-browser-dock', {
      url: typeof url === 'string' ? url.trim() : '',
    });
    return true;
  },
  toggleBrowserDock() {
    ipcRenderer.sendToHost('xiahua:toggle-browser-dock', {});
    return true;
  },
});
