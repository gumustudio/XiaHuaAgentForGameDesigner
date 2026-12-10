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
});
