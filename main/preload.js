const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('irisNative', {
  invoke: (cmd, args) => ipcRenderer.invoke(cmd, args),
  listen: (evt, cb) => ipcRenderer.on(evt, (_e, data) => cb(data))
});
