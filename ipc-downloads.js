// Iris – IPC commands around games installed through Iris that belong to no single downloader (formerly ipc-altstore.js):
// Library → "Uninstall game" (repack_game_state, repack_uninstall_game), download folder (downloads_info, downloads_clear)
// and "Run as administrator" per game (game_admin_state, game_admin). The downloaders are modules (providers.js: Altstore,
// itch.io, Recomps).
const path = require('path');
const fs = require('fs');
const { dirSize } = require('./dl');
const { adminLayers } = require('./elevate');

function register({
  handle,
  log,
  irisDownloads,
  library,
  downloaders // Downloader modules (providers.js): { id, busy, keyForExe, uninstall, forgetFiles, argsFor }
}) {
  // Library: installed through Iris (Altstore/FitGirl, itch.io, recomp)? Then Y shows → "Uninstall game"
  function moduleForGame(id) {
    const g = library.customGame(id);
    if (!g || !g.exe) return null;
    for (const d of downloaders()) {
      const key = d.keyForExe(g.exe);
      if (key) return { d, key };
    }
    return null;
  }
  handle('repack_game_state', a => {
    const m = moduleForGame(a.id);
    return { installed: !!m, recomp: !!m && m.d.id === 'recomps' }; // recomp: different hint when uninstalling (manager.js)
  });
  handle('repack_uninstall_game', a => {
    const m = moduleForGame(a.id);
    if (m) return m.d.uninstall(m.key); // Altstore: uninstaller with admin rights; itch.io: delete the folder (message as event); Recomps: { removed: true }
    throw new Error('This game was not installed through Iris');
  });
  // Download folder (Downloads\Iris): show the size and clear it – not while something is downloading, unpacking or installing.
  // busy() of a downloader: true = downloading, 'install' = installing right now (own message)
  handle('downloads_info', () => ({
    bytes: dirSize(irisDownloads()),
    busy: downloaders().some(d => d.busy())
  }));
  handle('downloads_clear', () => {
    const busy = downloaders().map(d => d.busy());
    if (busy.some(b => b && b !== 'install')) throw new Error('A download is still running');
    if (busy.indexOf('install') >= 0) throw new Error('A game is being installed right now');
    const d = irisDownloads();
    let freed = 0,
      failed = 0;
    let names = [];
    try {
      names = fs.readdirSync(d);
    } catch (e) {
      return { freed: 0, failed: 0 };
    }
    for (const n of names) {
      const p = path.join(d, n);
      const size =
        dirSize(p) ||
        (() => {
          try {
            return fs.statSync(p).size;
          } catch (e) {
            return 0;
          }
        })();
      try {
        fs.rmSync(p, { recursive: true, force: true });
        freed += size;
      } catch (e) {
        failed++;
        log('downloads clear failed', p, String((e && e.message) || e));
      }
    }
    for (const dl of downloaders()) dl.forgetFiles(d); // jobs forget their deleted files
    log('downloads cleared', freed, 'bytes', failed, 'failed');
    return { freed, failed };
  });
  // "Run as administrator" per game (admin.js); only for games added by hand with an .exe (e.g. from the Altstore)
  const admin = require('./admin').create({ log, setLayers: (exe, data) => adminLayers(exe, data) });
  function adminExe(id) {
    const g = library.customGame(id);
    if (!g || !g.exe || !path.isAbsolute(g.exe) || !/\.exe$/i.test(g.exe) || !fs.existsSync(g.exe))
      throw new Error('Only for games added to Iris with an .exe');
    return g.exe;
  }
  handle('game_admin_state', a => admin.state(adminExe(a.id))); // { supported, on, builtIn }
  handle('game_admin', a => admin.set(adminExe(a.id), !!a.on));
}

module.exports = { register };
