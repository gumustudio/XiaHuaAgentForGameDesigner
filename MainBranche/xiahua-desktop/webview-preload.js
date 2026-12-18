/**
 * 虾滑 V2 DSH Webview 轻量预加载脚本（严格上下文隔离）。
 * 暴露单向消息桥接：支持打开独立表格工作台、独立流程图工作台、独立浏览器工作台，以及转发 AI 流程图实时更新通知。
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
  openFlowchartPage(payload) {
    ipcRenderer.sendToHost('xiahua:open-flowchart-page', {
      file: typeof payload?.file === 'string' ? payload.file : typeof payload === 'string' ? payload : '',
      cwd: typeof payload?.cwd === 'string' ? payload.cwd : '',
    });
    return true;
  },
  notifyFlowchartEvent(payload) {
    if (!payload || typeof payload !== 'object') return false;
    ipcRenderer.sendToHost('xiahua:flowchart-ai-event', {
      type: String(payload.type || ''),
      cwd: String(payload.cwd || ''),
      file: String(payload.file || ''),
      source: String(payload.source || ''),
      updatedAt: String(payload.updatedAt || ''),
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
