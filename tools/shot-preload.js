// Preload script of the screenshot test: replaces the bridge to the main process with test data (see tools/shot.js)
const { contextBridge, ipcRenderer } = require('electron');
const callbacks = {};
contextBridge.exposeInMainWorld('irisNative', {
  invoke: (cmd, args) => ipcRenderer.invoke('stub', cmd, args),
  listen: (evt, cb) => {
    (callbacks[evt] = callbacks[evt] || []).push(cb); // as in the real preload: several listeners per event
  }
});
// Fire events of the main process by hand: __fire('power')
contextBridge.exposeInMainWorld('__fire', (evt, data) => {
  (callbacks[evt] || []).forEach(cb => cb(data));
});
