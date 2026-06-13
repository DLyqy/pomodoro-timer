const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  setTitle: (title) => ipcRenderer.invoke('set-title', title),
  setTrayTooltip: (tooltip) => ipcRenderer.invoke('set-tray-tooltip', tooltip),
  setAlwaysOnTop: (flag) => ipcRenderer.invoke('set-always-on-top', flag),
  updateTrayMenu: (isRunning) => ipcRenderer.invoke('update-tray-menu', isRunning),
  showNotification: (title, body) => ipcRenderer.invoke('show-notification', title, body),
  onTrayPause: (cb) => ipcRenderer.on('tray-pause', cb),
  onTrayStart: (cb) => ipcRenderer.on('tray-start', cb),
});
