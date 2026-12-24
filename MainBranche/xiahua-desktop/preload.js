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
    onAiEdited: (callback) => {
      const listener = (_event, evt) => callback(evt);
      ipcRenderer.on('xiahua:tables:ai-edited', listener);
      return () => ipcRenderer.removeListener('xiahua:tables:ai-edited', listener);
    },
    onSettingsUpdated: (callback) => {
      const listener = (_event, snapshot) => callback(snapshot);
      ipcRenderer.on('xiahua:tables:settings-updated', listener);
      return () => ipcRenderer.removeListener('xiahua:tables:settings-updated', listener);
    },
  },

  // 独立流程图工作台 IPC 契约（读写当前分支工作区 flowcharts/*.flow.json + 实时磁盘监听）
  flowchart: {
    getWorkspace: () => ipcRenderer.invoke('xiahua:flowchart:get-workspace'),
    list: (payload) => ipcRenderer.invoke('xiahua:flowchart:list', payload),
    read: (payload) => ipcRenderer.invoke('xiahua:flowchart:read', payload),
    save: (payload) => ipcRenderer.invoke('xiahua:flowchart:save', payload),
    create: (payload) => ipcRenderer.invoke('xiahua:flowchart:create', payload),
    rename: (payload) => ipcRenderer.invoke('xiahua:flowchart:rename', payload),
    delete: (payload) => ipcRenderer.invoke('xiahua:flowchart:delete', payload),
    revealDir: (payload) => ipcRenderer.invoke('xiahua:flowchart:reveal-dir', payload),
    onChanged: (callback) => {
      const listener = (_event, evt) => callback(evt);
      ipcRenderer.on('xiahua:flowchart:changed', listener);
      return () => ipcRenderer.removeListener('xiahua:flowchart:changed', listener);
    },
    onWorkspaceUpdated: (callback) => {
      const listener = (_event, info) => callback(info);
      ipcRenderer.on('xiahua:flowchart:workspace-updated', listener);
      return () => ipcRenderer.removeListener('xiahua:flowchart:workspace-updated', listener);
    },
  },

  // 独立真浏览器工作台与主进程原生 CDP 控制器 IPC 契约
  browser: {
    syncState: (snapshot) => ipcRenderer.send('xiahua:browser:sync-state', snapshot),
    replyCommand: (payload) => ipcRenderer.send('xiahua:browser:command-reply', payload),
    resumeAi: () => ipcRenderer.send('xiahua:browser:resume-ai'),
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
