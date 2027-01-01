// The name is "Iris". The data folder used to be called "irius": existing data is copied over once (the old folder
// stays as a backup). If copying fails (e.g. locked files), Iris keeps running with the old folder,
// so nothing is lost. The folder is set explicitly, so development and the finished app use the same one.
// This must happen before everything else, even before the single instance lock (which lives in the data folder).
const fs = require('fs');
const path = require('path');

// app: Electron app (getPath/setPath). deps: replaceable for tests.
function pinUserData(app, deps) {
  const { fs: f, path: p } = Object.assign({ fs, path }, deps);
  const appData = app.getPath('appData');
  const next = p.join(appData, 'Iris'),
    old = p.join(appData, 'irius'),
    tmp = next + '.copy';
  try {
    if (!f.existsSync(next) && f.existsSync(old)) {
      f.rmSync(tmp, { recursive: true, force: true });
      f.cpSync(old, tmp, { recursive: true });
      f.renameSync(tmp, next);
    }
    app.setPath('userData', next);
  } catch (e) {
    try {
      f.rmSync(tmp, { recursive: true, force: true });
    } catch (e2) {}
    app.setPath('userData', old);
  }
}

module.exports = { pinUserData };
