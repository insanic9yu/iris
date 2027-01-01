// Module itch.io (main process): store in the store list, installing, covers in the library (formerly ipc-itch.js).
// Registered in providers.js; UI in src/modules/itch/. Kind 'downloader': the core asks via the list of
// downloaders whether a library game was installed through Iris, uninstalls it and checks whether something is still loading.
module.exports = {
  id: 'itch',
  api: 1,
  kinds: ['downloader'],
  activate(ctx) {
    const { ipcMain, handle, log, send, safeStorage, library, artwork, settings, showInIris, openInIris } = ctx;
    const itch = require('./itch').create({
      dir: ctx.dataDir,
      safeStorage,
      log,
      downloadsDir: ctx.downloadsDir,
      gamesDir: () => (process.env.SystemDrive || 'C:') + '\\Games', // games go to C:\Games\itch\<name>
      emit: st => send('itch-progress', st),
      addGame: g => library.addCustom([g]),
      removeGame: exe => {
        const id = library.customIdByExe(exe);
        if (id) library.remove(id);
      }
    });
    // Covers for itch.io games in the library: the itch.io cover first or as a fallback when SteamGridDB has none
    // (Settings → Stores → itch.io covers: 0 = itch.io first, 1 = SteamGridDB first)
    artwork.setFallback(id => {
      const g = library.customGame(id);
      if (!g || g.store !== 'itch.io') return null;
      const k = itch.keyForExe(g.exe),
        url = k && itch.coverOf(k);
      return url ? { url, first: settings().itchArt !== 1 } : null;
    });
    ipcMain.handle('itch_state', () => ({ hasKey: itch.hasKey() }));
    handle('itch_set_key', a => itch.setKey(a && a.key));
    ipcMain.handle('itch_clear_key', () => itch.clearKey());
    handle('itch_browse', a => itch.browse(String(a.cat || ''), String(a.term || ''), !!a.pad)); // pad: only games with controller support
    handle('itch_installs', () => ({ items: itch.installs() }));
    handle('itch_install', a => itch.install({ url: a.url, title: String(a.title || '').slice(0, 200), cover: a.cover }));
    handle('itch_cancel', a => itch.cancel(a.url));
    handle('itch_uninstall', a => itch.uninstall(a.url));
    handle('itch_show', a => {
      const f = itch.folderOf(a.url);
      if (!f) throw new Error('The game folder is not there any more');
      showInIris(f);
      return {};
    });
    handle('itch_open', async a => {
      // Game page in the Iris browser (only *.itch.io)
      const u = require('./itch').gameUrl(a.url);
      if (!u) throw new Error('Not an itch.io game page');
      openInIris(u);
      return {};
    });
    return {
      // installed itch.io games into the library (after library.init, before the UI's first request)
      start() {
        try {
          library.addCustom(itch.games());
        } catch (e) {
          log('itch games', String((e && e.message) || e));
        }
      },
      downloader: {
        busy: () => itch.busy(),
        keyForExe: exe => itch.keyForExe(exe),
        uninstall: key => itch.uninstall(key) // delete the folder, done right away (message comes as itch-progress)
      }
    };
  }
};
