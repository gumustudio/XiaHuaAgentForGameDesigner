const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('xiahuaAPI', {
  getDshState: () => ipcRenderer.invoke('xiahua:get-dsh-state'),
  restartDsh: () => ipcRenderer.invoke('xiahua:restart-dsh'),
  quitApp: () => ipcRenderer.invoke('xiahua:quit-app'),
  getMeta: () => ipcRenderer.invoke('xiahua:get-meta'),
  openExternal: (url) => ipcRenderer.invoke('xiahua:open-external', url),
  notifyWebviewReady: () => ipcRenderer.send('xiahua:webview-ready'),
  onDshStateChange: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('dsh:state', listener);
    return () => ipcRenderer.removeListener('dsh:state', listener);
  },

  // 独立表格编辑器模块 IPC 契约（全部经由 Node 宿主表格读写网关）
  tables: {
    read: (payload) => ipcRenderer.invoke('xiahua:tables:read', payload),
    save: (payload) => ipcRenderer.invoke('xiahua:tables:save', payload),
    recentList: () => ipcRenderer.invoke('xiahua:tables:recent-list'),
    recentRemove: (filePath) => ipcRenderer.invoke('xiahua:tables:recent-remove', filePath),
    recentPrune: () => ipcRenderer.invoke('xiahua:tables:recent-prune'),
    watchStop: (filePath) => ipcRenderer.invoke('xiahua:tables:watch-stop', filePath),
    syncLock: (payload) => ipcRenderer.invoke('xiahua:tables:sync-lock', payload),
    getSettings: () => ipcRenderer.invoke('xiahua:tables:get-settings'),
    listProjectFiles: () => ipcRenderer.invoke('xiahua:tables:list-project-files'),
    pickFile: () => ipcRenderer.invoke('xiahua:tables:pick-file'),
    revealInExplorer: (filePath) => ipcRenderer.invoke('xiahua:tables:reveal-in-explorer', filePath),
    onFileChanged: (callback) => {
      const listener = (_event, evt) => callback(evt);
      ipcRenderer.on('xiahua:tables:file-changed', listener);
      return () => ipcRenderer.removeListener('xiahua:tables:file-changed', listener);
    },
    onSettingsUpdated: (callback) => {
      const listener = (_event, snapshot) => callback(snapshot);
      ipcRenderer.on('xiahua:tables:settings-updated', listener);
      return () => ipcRenderer.removeListener('xiahua:tables:settings-updated', listener);
    },
  },

  // 外层分屏真浏览器与主进程原生 CDP 控制器 IPC 契约
  browser: {
    syncState: (snapshot) => ipcRenderer.send('xiahua:browser:sync-state', snapshot),
    replyCommand: (payload) => ipcRenderer.send('xiahua:browser:command-reply', payload),
    humanTakeover: () => ipcRenderer.send('xiahua:browser:human-takeover'),
    onCommand: (callback) => {
      const listener = (_event, cmd) => callback(cmd);
      ipcRenderer.on('xiahua:browser:command', listener);
      return () => ipcRenderer.removeListener('xiahua:browser:command', listener);
    },
    onOpenTabFromPopup: (callback) => {
      const listener = (_event, data) => callback(data);
      ipcRenderer.on('xiahua:browser:open-tab-from-popup', listener);
      return () => ipcRenderer.removeListener('xiahua:browser:open-tab-from-popup', listener);
    },
    onAiActivity: (callback) => {
      const listener = (_event, info) => callback(info);
      ipcRenderer.on('xiahua:browser:ai-activity', listener);
      return () => ipcRenderer.removeListener('xiahua:browser:ai-activity', listener);
    },
  },
});
