// Iris – phone remote (companion.js): server, pairing, settings and on-screen keyboard (from main.js)
const path = require('path');
const { fileURLToPath } = require('url');

function register({ handle, log, send, userDir, artwork, artDir, launcher, overlay, discord, library, steam, store }) {
  let remoteSettings = {}; // copy of the UI settings (the UI reports every change)
  let companion = null;
  function comp() {
    if (companion) return companion;
    companion = require('./companion').create({
      dir: userDir(),
      send,
      log,
      page: path.join(__dirname, '..', 'src', 'remote.html'),
      icon: path.join(__dirname, '..', 'src', 'icon.png'),
      art: id => {
        const g = artwork.cached(artDir(), id).grid;
        return g ? fileURLToPath(g.split('?')[0]) : null;
      },
      game: () => ({ running: launcher.active(), name: launcher.runningName() }),
      closeGame: async () => {
        overlay.hide();
        const r = await launcher.closeGame();
        send('game-exited', { failed: r.failed });
      },
      settings: () => remoteSettings,
      discord,
      library: async () => {
        const list = await library.list();
        const installed = list.map(g => {
          const m = /^steam:(\d+)$/.exec(String(g.id));
          return { id: g.id, name: g.name, store: g.store, mins: g.mins || 0, last: g.lastPlayed || 0, cdn: m ? store.cover(m[1]) : '' };
        });
        let owned = [],
          loggedIn = false;
        try {
          const have = new Set(list.map(g => String(g.id)));
          const r = steam ? await steam.owned(false) : { loggedIn: false, games: [] }; // steam: Steam online module, null if missing
          loggedIn = !!r.loggedIn;
          owned = (r.games || [])
            .filter(g => !have.has('steam:' + g.appid))
            .map(g => ({ appid: g.appid, name: g.name, mins: g.mins || 0, cdn: store.cover(g.appid) }));
        } catch (e) {
          log('remote library owned error', String((e && e.message) || e));
        }
        return { installed, owned, loggedIn };
      },
      install: async appid => {
        log('remote install', appid);
        try {
          if (!steam) throw new Error('Steam module missing');
          const r = await steam.startInstall(appid);
          send('remote-toast', r.mode === 'direct' ? 'Download started in Steam' : 'Opening Steam…');
        } catch (e) {
          log('remote install error', String((e && e.message) || e));
        }
      }
    });
    return companion;
  }
  handle('remote_open', async () => {
    const c = comp();
    try {
      const r = await c.start();
      const QR = require('qrcode');
      const qr = await QR.toDataURL(r.url, { margin: 1, width: 520, errorCorrectionLevel: 'M' });
      log('remote_open', r.urls.map(u => u.replace(/\?pair=.*/, '')).join(' '));
      return { url: r.url, urls: r.urls, qr, devices: r.devices, connected: r.connected };
    } catch (e) {
      log('remote_open error', String((e && e.message) || e));
      return { error: String((e && e.message) || e) };
    }
  });
  // QR code of a web page, for the guided setup (src/setup.js): scan it and do that part on the phone
  handle('qr_code', async a => {
    const url = String((a && a.url) || '');
    if (!/^https:\/\//.test(url) || url.length > 200) return { error: 'No web address' };
    const QR = require('qrcode');
    return { qr: await QR.toDataURL(url, { margin: 0, width: 464, errorCorrectionLevel: 'M' }) };
  });
  handle('remote_forget', () => comp().forget());
  handle('remote_status', () => comp().status()); // { connected, devices } without starting the server
  handle('remote_settings', a => {
    if (a && typeof a === 'object') remoteSettings = a;
    if (companion) companion.refresh(); // open phones follow a change of theme or color at once
    return {};
  });
  handle('remote_osk', o => {
    if (companion) companion.setOsk(o);
    return {};
  });
  return { settings: () => remoteSettings, resume: () => comp().resume(), stop: () => companion && companion.stop() };
}

module.exports = { register };
