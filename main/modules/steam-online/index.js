// Module Steam online (main process): everything that talks to Steam: sign-in, friends, profile, owned games, wishlist
// (steam.js), remote control of the Steam client (steam-remote.js, pb.js), installing (installs.js), updates
// (steam-updates.js); IPC commands store_*, steam_*, open_external, open_steam (formerly ipc-steam.js).
// Detecting installed Steam games stays in the core (scanner.js, library provider 'steam'), as does the Steam store data
// (store.js, also used by the Altstore and the phone).
// The phone server (ipc-remote.js) gets { owned, startInstall } via providers.activate(...).get('steam-online').
const scanner = require('../../scanner');
const steam = require('./steam');

module.exports = {
  id: 'steam-online',
  api: 1,
  kinds: [],
  activate(ctx) {
    const { ipcMain, handle, log, send, store, openInIris, safeStorage } = ctx;
    const shell = { openExternal: u => ctx.openExternal(u) };
    const installs = require('./installs').create({ handle, send, log });

    handle('store_home', () => store.home());
    handle('store_search', a => store.search(a.term));
    handle('store_app', async a => {
      const d = await store.app(a.id);
      d.wished = await steam.wishHas(a.id).catch(() => false);
      d.loggedIn = steam.state().loggedIn;
      return d;
    });
    ipcMain.handle('steam_state', () => steam.state());
    handle('steam_login_qr', () => steam.loginQR());
    ipcMain.handle('steam_login_cancel', () => {
      steam.cancelQR();
      return {};
    });
    ipcMain.handle('steam_logout', () => steam.logout());
    handle('steam_friends', () => steam.friends());
    handle('steam_friend_cmd', async a => {
      await steam.friendCmd(a.id, String(a.cmd));
      log('steam friend', a.cmd, a.id);
      return {};
    });
    handle('steam_status', async a => {
      const r = await steam.setStatus(a.status);
      log('steam status', a.status);
      return r;
    });
    handle('steam_message', async a => {
      await steam.sendMessage(a.id, a.text);
      log('steam message sent to', a.id);
      return {};
    }); // the text does not go into the log
    handle('steam_profile', a => steam.profile(a.id, !!a.force));
    handle('steam_playtime', () => steam.playtime());
    handle('steam_owned', async a => {
      try {
        const r = await steam.owned(a && a.force);
        log('steam_owned', 'loggedIn', !!r.loggedIn, 'games', (r.games || []).length);
        return r;
      } catch (e) {
        log('steam_owned error', String((e && e.message) || e));
        throw e;
      }
    });
    // Pending Steam updates (steam-updates.js). Deliberately own commands instead of steam_app_cmd: an update is not a
    // new install, and there must never be a "Cancel" here (that would uninstall the game).
    handle('steam_updates', async () => {
      const s = await steam.state();
      return require('./steam-updates').list(await scanner.steamLibs(), s && s.loggedIn ? steam.appProgress : null);
    });
    handle('steam_update_cmd', async a => {
      const appid = parseInt(a.appid, 10),
        cmd = a.cmd === 'pause' ? 'pause' : 'resume';
      if (!appid || appid < 1) throw new Error('Unknown game');
      await steam.appCommand(appid, cmd);
      log('steam update cmd', appid, cmd);
      return {};
    });
    handle('steam_wishlist', a => steam.wishlist(!!a.force));
    handle('steam_wish_set', a => steam.wishSet(a.appid, !!a.on));
    handle('open_external', async a => {
      if (!/^https:\/\/(store\.steampowered\.com|steamcommunity\.com)\//.test(String(a.url))) throw new Error('Address not allowed');
      openInIris(a.url);
      return {};
    });
    handle('open_steam', async a => {
      const u = String(a.uri || '');
      if (!/^steam:\/\/(url\/(StoreAppPage|SteamIDPage)|nav\/games\/details|install)\/\d+$|^steam:\/\/open\/downloads$/.test(u))
        throw new Error('Address not allowed');
      log('open_steam', u);
      await shell.openExternal(u);
      return {};
    });
    return {
      start: () => {
        steam.init(ctx.dataDir(), send, safeStorage);
        steam.resume().catch(() => {}); // saved sign-in
      },
      stop: () => steam.shutdown(),
      exports: { owned: force => steam.owned(force), startInstall: appid => installs.startInstall(appid) } // for the phone server
    };
  }
};
