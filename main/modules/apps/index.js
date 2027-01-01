// Module Iris Apps (main process): catalog and install (apps.js); IPC commands apps_*, event apps-progress.
// Registered in providers.js as provider kind downloader: through it the core asks for installed apps
// (Library → "Uninstall game", ipc-downloads.js).
// IRIS_APPS_CATALOG (address or local file) replaces the catalog address, to try a catalog before it is published.
const path = require('path');

module.exports = {
  id: 'apps',
  api: 1,
  kinds: ['downloader'],
  activate(ctx) {
    const { handle, log, send, library } = ctx;
    const apps = require('./apps');
    const catalog = apps.createCatalog({ dir: ctx.dataDir, log, url: process.env.IRIS_APPS_CATALOG || '' });
    const installer = apps.createInstaller({
      dir: ctx.dataDir,
      workDir: () => path.join(ctx.dataDir(), 'app-setups'),
      log,
      emit: st => send('apps-progress', st),
      runElevated: (op, args) => require('../../elevate').runElevated(op, args),
      addGame: g => library.addCustom([g]).length > 0,
      removeGame: exe => {
        const id = library.customIdByExe(exe);
        if (id) library.remove(id);
      }
    });
    // What the UI needs from an entry (with the install state)
    function appView(a) {
      return {
        id: a.id,
        name: a.name,
        category: a.category,
        tagline: a.tagline,
        description: a.description,
        color: a.color,
        icon: a.icon,
        screenshots: a.screenshots,
        license: a.license,
        repo: a.repo,
        website: a.website,
        version: a.version,
        size: a.installer.size,
        scope: a.installer.scope,
        state: installer.state(a.id),
        update: installer.updateFor(a)
      };
    }
    async function appById(id) {
      const r = await catalog.get();
      const a = r.cat.apps.find(x => x.id === id);
      if (!a) throw new Error('This app is not in the catalog any more');
      return a;
    }
    handle('apps_list', async a => {
      const r = await catalog.get(!!(a && a.force));
      return {
        apps: r.cat.apps.map(appView),
        categories: apps.CATEGORIES,
        updated: r.cat.updated,
        stale: r.stale,
        error: r.error,
        warning: r.cat.warning
      };
    });
    handle('apps_install', async a => installer.install(await appById(String(a.id))));
    handle('apps_cancel', a => installer.cancel(String(a.id)));
    handle('apps_uninstall', a => installer.uninstall(String(a.id)));
    // Project page of an app (its GitHub repository) in the Iris browser
    handle('apps_open', async a => {
      const app = await appById(String(a.id));
      ctx.openInIris('https://github.com/' + app.repo);
      return {};
    });
    return {
      downloader: {
        // installers are downloaded into the data folder (app-setups), never to Downloads\Iris
        busy: () => false,
        keyForExe: exe => installer.idForExe(exe),
        uninstall: async id => {
          await installer.uninstall(id);
          return { removed: true };
        }
      }
    };
  }
};
