// Module Altstore (main process): scrapers (scrapers.js, folder scrapers/), images (altart.js), TorBox (torbox.js) and
// repack install (repack.js); IPC commands altstores_*, torbox_*, repack_* (formerly ipc-altstore.js).
// Registered in providers.js as provider kind downloader: busy/keyForExe/uninstall for the core (ipc-downloads.js:
// Library → "Uninstall game", clear the download folder). repack.js installs finished TorBox downloads (ZIP or folder) silently.
const path = require('path');

module.exports = {
  id: 'altstore',
  api: 1,
  kinds: ['downloader'],
  activate(ctx) {
    const { ipcMain, handle, log, send, safeStorage, library, store } = ctx;
    const userDir = ctx.dataDir;
    const irisDownloads = ctx.downloadsDir;
    const scrapers = require('./scrapers').create({ dir: path.join(__dirname, 'scrapers'), log });
    const altart = require('./altart').create({ dir: userDir, log, search: t => store.search(t) }); // images from the Steam store (only for titles shown)
    handle('altstores_browse', async a => altart.decorate(await scrapers.browse(String((a && a.term) || '').slice(0, 100)))); // { sections:[{title,count,error?,items:[{title,uris,date,size,source,cover?,header?,hero?,noart?}]}], scrapers:[{id,name}] }
    handle('altstores_scrapers', async () => ({ scrapers: await scrapers.list() }));
    handle('altstores_art', async a => ({ art: await altart.fetchMany(Array.isArray(a && a.titles) ? a.titles.map(String) : [], 12) })); // { art:{ titel: {cover,header,hero} | null } }

    // TorBox (download provider for the Altstore, see torbox.js)
    // Finished ZIP downloads are unpacked and installed silently (repack.js)
    const repack = require('./repack').create({
      dir: userDir,
      log,
      gamesDir: () => (process.env.SystemDrive || 'C:') + '\\Games', // games go to C:\Games\<name>
      emit: st => send('repack-progress', st),
      addGame: g => library.addCustom([g]),
      removeGame: exe => {
        const id = library.customIdByExe(exe);
        if (id) library.remove(id);
      }, // after uninstalling
      done: st => {
        if (st.op !== 'uninstall') ctx.bringToFront();
      } // the setup opens the browser at the end: bring Iris to the front again
    });
    const torbox = require('./torbox').create({
      dir: userDir,
      safeStorage,
      log,
      downloadsDir: irisDownloads,
      onSaved: d => {
        if (d.folder || /\.zip$/i.test(d.file)) repack.start(d.key, { zip: d.file, title: d.title });
      } // folder: repack loaded file by file
    });
    ipcMain.handle('torbox_state', () => ({ hasKey: torbox.hasKey() }));
    handle('torbox_set_key', a => torbox.setKey(a && a.key));
    ipcMain.handle('torbox_clear_key', () => torbox.clearKey());
    handle('torbox_add', a => torbox.add(String((a && a.uri) || ''), String((a && a.title) || '').slice(0, 300)));
    handle('torbox_list', async () => {
      const r = await torbox.list();
      r.items.forEach(it => {
        const st = repack.state(it.key);
        if (st) it.setup = st;
      }); // show unpacking/installing as well
      return r;
    });
    handle('torbox_control', a => torbox.control(a.kind, a.id, a.op)); // op: delete | pause | resume
    handle('torbox_download', a => torbox.download(a.kind, a.id)); // load to this PC (Downloads\Iris)
    handle('torbox_pause', a => torbox.pause(a.kind, a.id));
    handle('torbox_cancel', a => torbox.cancel(a.kind, a.id));
    handle('torbox_show', a => {
      // Show the file in Explorer (path from our own list)
      const f = torbox.fileOf(a.kind, a.id);
      if (!f) throw new Error('The file is not on this PC any more');
      ctx.showFile(f);
      return {};
    });
    // (Re)start the install, e.g. after an error; redist: install DirectX/VC++ this time too
    handle('repack_install', a => {
      const id = parseInt(a.id, 10);
      if (!id || (a.kind !== 'torrent' && a.kind !== 'web')) throw new Error('Unknown download');
      return repack.start(a.kind + ':' + id, { zip: torbox.fileOf(a.kind, id), title: torbox.titleOf(a.kind, id), redist: !!a.redist });
    });
    // Uninstall from the downloader by kind/id (from the library: repack_uninstall_game in the core, via downloader.uninstall)
    handle('repack_uninstall', a => repack.uninstall(a.kind + ':' + parseInt(a.id, 10)));
    handle('repack_cancel', a => repack.cancel(a.kind + ':' + parseInt(a.id, 10))); // runs invisibly: cancel only through this
    handle('repack_show', a => {
      // Open the game folder
      const f = repack.folderOf(a.kind + ':' + parseInt(a.id, 10));
      if (!f) throw new Error('The game folder is not there any more');
      ctx.showInIris(f);
      return {};
    });
    return {
      // installed games with their source (FitGirl) into the library
      start: () => library.addCustom(repack.games()),
      stop: () => scrapers.close(), // end the scraper process (scraper-host.js)
      downloader: {
        // true = downloading, 'install' = installing right now (the core reports that separately when clearing the download folder)
        busy: () => torbox.busy() || (repack.busy() ? 'install' : false),
        keyForExe: exe => repack.keyForExe(exe),
        uninstall: key => repack.uninstall(key), // uninstaller with admin rights, result comes as repack-progress
        forgetFiles: dir => repack.forgetFiles(dir) // after the download folder was cleared
      }
    };
  }
};
