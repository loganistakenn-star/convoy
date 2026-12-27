const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('convoy', {
  call: (name, arg) => ipcRenderer.invoke('call', name, arg),
  onInvite: fn => ipcRenderer.on('invite', (_e, c) => fn(c)),
  onState: fn => ipcRenderer.on('state', (_e, s) => fn(s)),
});
