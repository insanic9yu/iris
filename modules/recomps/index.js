// Module Recomps (main process): page "Recomps" in the store list, catalog and install (recomps.js); IPC commands
// recomps_* (formerly ipc-recomps.js). Registered in providers.js as provider kind downloader: through it the core asks for
// installed recomps (Library → "Uninstall game", ipc-downloads.js) and for launch arguments (argsFor, launcher.js).
const path = require('path');

module.exports = {
  id: 'recomps',
  api: 1,
  kinds: ['downloader'],
  activate(ctx) {
    const { handle, log, send, library } = ctx;
    const userDir = ctx.dataDir;
    // Catalog from recomplauncher.com (cache, at most hourly), only games with "Easy Setup"; installs to C:\Games\Recomps
    const recomps = require('./recomps');
    const recompCatalog = recomps.createCatalog({ dir: userDir, log });
    const recompInstaller = recomps.createInstaller({
      dir: userDir,
      log,
      gamesDir: () => path.join((process.env.SystemDrive || 'C:') + '\\', 'Games', 'Recomps'),
      emit: st => send('recomps-progress', st),
      extract: (zip, dest) => require('../../install-kit').extractArchive(zip, dest),
      addGame: g => library.addCustom([g]).length > 0,
      removeGame: exe => {
        const id = library.customIdByExe(exe);
        if (id) library.remove(id);
      }
    });
    // What the UI needs from an entry (with the install state)
    function recompView(a) {
      const f = a.boot.files || {};
      return {
        id: a.id,
        game: a.game,
        project: a.project,
        origin: a.origin,
        version: a.version,
        tag: a.tag,
        released: a.released,
        size: a.size,
        needs: a.needs,
        author: a.author,
        license: a.license,
        repo: a.repo,
        blurb: a.blurb,
        tags: a.tags,
        genre: a.genre,
        about: a.about
          ? { name: a.about.name, summary: a.about.summary, series: a.about.series, released: a.about.released, igdb: a.about.igdb }
          : null,
        art: a.art,
        how: f.how || '',
        what: f.what || '',
        flag: f.flag || '',
        accepts: f.accepts || '',
        folder: recomps.takesFolder(f.accepts),
        controller: a.controller,
        prepare: a.boot.prep ? a.boot.prep.label || 'Building the game from your copy' : '',
        note: a.boot.note,
        state: recompInstaller.state(a.id),
        update: recompInstaller.updateFor(a)
      };
    }
    async function recompApp(id) {
      const r = await recompCatalog.get();
      const a = r.cat.apps.find(x => x.id === id);
      if (!a) throw new Error('This recomp is not in the catalog any more');
      return a;
    }
    handle('recomps_list', async a => {
      const r = await recompCatalog.get(!!(a && a.force));
      const easy = r.cat.apps.filter(recomps.isEasy);
      easy.forEach(x => recompInstaller.remember(x));
      return {
        apps: easy.map(recompView),
        total: r.cat.apps.length,
        updated: r.cat.updated,
        stale: r.stale,
        error: r.error,
        warning: r.cat.warning
      };
    });
    handle('recomps_install', async a => recompInstaller.install(await recompApp(String(a.id))));
    handle('recomps_prepare', async a => recompInstaller.prepare(await recompApp(String(a.id))));
    handle('recomps_cancel', a => recompInstaller.cancel(String(a.id)));
    handle('recomps_uninstall', a => recompInstaller.uninstall(String(a.id)));
    handle('recomps_set_rom', async a => recompInstaller.setRom(await recompApp(String(a.id)), String(a.file || '')));
    handle('recomps_show', a => {
      const s = recompInstaller.state(String(a.id));
      if (!s.installed) throw new Error('Not installed');
      ctx.showInIris(s.dir);
      return {};
    });
    // Project page (GitHub) or source of the catalog in the Iris browser
    handle('recomps_open', async a => {
      const u = String(a.url || '');
      if (!/^https:\/\/(github\.com\/[A-Za-z0-9_.\-]+\/[A-Za-z0-9_.\-]+|recomplauncher\.com)(\/[^\s]*)?$/.test(u))
        throw new Error('Address not allowed');
      ctx.openInIris(u);
      return {};
    });
    return {
      downloader: {
        // Recomps download into their own folder (C:\Games\Recomps\.iris-<id>), never to Downloads\Iris: clearing the
        // download folder does not affect them (it was like that before too)
        busy: () => false,
        keyForExe: exe => recompInstaller.idForExe(exe),
        uninstall: id => {
          recompInstaller.uninstall(id);
          return { removed: true }; // folder deleted, done right away
        },
        argsFor: exe => recompInstaller.argsFor(exe) // e.g. ['--rom', '<file>'] when started from Iris
      }
    };
  }
};
