// Install, pause, cancel and uninstall Steam games and report the progress.
// First directly through Steam's remote control (no dialog). If that does not work (Steam not running, not signed in,
// service changed), Steam opens its install dialog as before. The progress comes from the appmanifest.
const { shell } = require('electron');
const scanner = require('../../scanner');
const steam = require('./steam');

// deps: { handle, send, log }
function create(deps) {
  const { handle, send, log } = deps;
  const installs = new Map(); // appid → interval
  function watchInstall(appid) {
    if (installs.has(appid)) return;
    const t0 = Date.now();
    let seen = false,
      last = '',
      busy = false,
      liveLogged = false;
    const stop = () => {
      clearInterval(installs.get(appid));
      installs.delete(appid);
    };
    const emit = m => {
      const s = JSON.stringify(m);
      if (s !== last) {
        last = s;
        send('install-progress', Object.assign({ appid }, m));
      }
    };
    const tick = async () => {
      if (busy) return;
      busy = true;
      try {
        let st = null,
          live = null;
        try {
          st = await scanner.steamInstallState(appid);
        } catch (e) {}
        if (st) seen = true;
        // Live values from the Steam client (more precise than the manifest); on errors the manifest is used
        if (!(st && st.installed)) {
          try {
            live = await steam.appProgress(appid);
            if (!liveLogged) {
              liveLogged = true;
              log('install live', appid, JSON.stringify(live.found ? live.raw : { found: false, keys: live.keys }));
            }
            if (!live.found) live = null;
          } catch (e) {
            if (!liveLogged) {
              liveLogged = true;
              log('install live failed', appid, String((e && e.message) || e));
            }
          }
        }
        if (live) seen = true;
        if (st && st.installed) {
          emit({ state: 'done' });
          stop();
        } else if (live || st) {
          const paused = live ? live.paused : st.paused;
          const pct = live && live.pct != null ? live.pct : st ? st.pct : null;
          emit({ state: paused ? 'paused' : 'downloading', pct, rate: live ? live.rate : 0 });
        } else if (seen) {
          emit({ state: 'cancelled' });
          stop();
        } // manifest gone: canceled/uninstalled
        else if (Date.now() - t0 > 10 * 60e3) {
          emit({ state: 'failed' });
          stop();
        } else emit({ state: 'waiting' });
        if (Date.now() - t0 > 12 * 3600e3) stop();
      } finally {
        busy = false;
      }
    };
    installs.set(appid, setInterval(tick, 2000));
    tick();
  }
  async function startInstall(appid) {
    appid = parseInt(appid, 10);
    if (!appid || appid < 1) throw new Error('Unknown game');
    let mode = 'direct',
      reason = '';
    try {
      await steam.installApp(appid);
      log('install direct', appid);
    } catch (e) {
      reason = String((e && e.message) || e);
      log('install direct failed, using Steam dialog', appid, reason);
      mode = 'dialog';
      await shell.openExternal('steam://install/' + appid);
    }
    watchInstall(appid);
    return { mode, reason };
  }
  handle('steam_install', a => startInstall(a.appid));
  // Uninstall: wait until Steam has removed the appmanifest
  const removals = new Map();
  function watchUninstall(appid) {
    if (removals.has(appid)) return;
    const t0 = Date.now();
    const end = state => {
      clearInterval(removals.get(appid));
      removals.delete(appid);
      send('install-progress', { appid, state });
    };
    removals.set(
      appid,
      setInterval(async () => {
        let st = null;
        try {
          st = await scanner.steamInstallState(appid);
        } catch (e) {}
        if (!st) end('removed');
        else if (Date.now() - t0 > 3 * 60e3) end('removefailed');
      }, 1500)
    );
  }
  // Pause, resume, cancel, uninstall
  handle('steam_app_cmd', async a => {
    const appid = parseInt(a.appid, 10),
      cmd = String(a.cmd);
    if (!appid || appid < 1) throw new Error('Unknown game');
    await steam.appCommand(appid, cmd);
    log('steam app cmd', appid, cmd);
    if (cmd === 'uninstall') watchUninstall(appid);
    else if (cmd !== 'cancel') watchInstall(appid); // keep reporting progress (pause/resume)
    return {};
  });
  // After a restart of Iris: watch downloads that are still running again
  handle('steam_install_watch', a => {
    const id = parseInt(a.appid, 10);
    if (id > 0) watchInstall(id);
    return {};
  });
  return { startInstall };
}

module.exports = { create };
