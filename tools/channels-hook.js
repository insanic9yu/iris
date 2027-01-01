// For tools/channels.js: loaded into the main process via NODE_OPTIONS=--require. Sets a throwaway data folder,
// writes all channels registered via ipcMain to IRIS_CHAN_OUT and quits Iris again after start.
if (process.type === 'browser' && process.env.IRIS_CHAN_OUT) {
  const Module = require('module');
  const load = Module._load;
  const dir = process.env.IRIS_CHAN_APPDATA;
  const out = process.env.IRIS_CHAN_OUT;
  Module._load = function (req, ...rest) {
    const m = load.call(this, req, ...rest);
    if (req === 'electron') {
      Module._load = load;
      m.app.setPath('appData', dir);
      const names = [];
      for (const k of ['handle', 'on', 'once', 'handleOnce']) {
        const orig = m.ipcMain[k].bind(m.ipcMain);
        m.ipcMain[k] = (ch, ...r) => {
          names.push(k + ' ' + ch);
          return orig(ch, ...r);
        };
      }
      m.app.whenReady().then(() =>
        setTimeout(() => {
          require('fs').writeFileSync(out, [...new Set(names)].sort().join('\n') + '\n');
          m.app.quit();
        }, 5000)
      );
    }
    return m;
  };
}
delete process.env.NODE_OPTIONS;
