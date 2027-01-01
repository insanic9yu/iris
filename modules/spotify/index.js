// Module Spotify (main process): creates the connection (spotify.js) and registers the IPC commands spotify_*.
// Registered through providers.js; main.js does not know Spotify by name. The UI lives in src/ (spotify-*.js).
// State goes as the event 'spotify-state' to the UI and to the overlay over the game.
// Sign-in in the Iris browser; Spotify sends it back to the small server in spotify.js (127.0.0.1:43821).
const S = require('./spotify');

module.exports = {
  id: 'spotify',
  api: 1,
  kinds: [],
  // ctx: { dataDir, safeStorage, log, ipcMain, handle, send, overlayPost, openInIris, openExternal, clipboard }
  activate(ctx) {
    const spotify = S.create({
      dir: ctx.dataDir,
      safeStorage: ctx.safeStorage,
      log: ctx.log,
      emit: s => {
        ctx.send('spotify-state', s);
        ctx.overlayPost('spotify-state', s);
      },
      openUrl: u => ctx.openInIris(u),
      launchApp: () => {
        ctx.openExternal('spotify:').catch(() => {});
      } // no device active: start the Spotify app on this PC
    });
    const { ipcMain, handle } = ctx;
    ipcMain.handle('spotify_state', () => spotify.state());
    handle('spotify_dashboard', async () => {
      ctx.openInIris('https://developer.spotify.com/dashboard');
      return {};
    }); // create an app (client ID)
    handle('spotify_copy_redirect', async () => {
      await ctx.clipboard.writeText(S.REDIRECT);
      return {};
    }); // redirect URI for the dashboard
    handle('spotify_client', a => spotify.setClientId(a.clientId));
    handle('spotify_login', () => spotify.startLogin());
    handle('spotify_signout', () => spotify.signOut());
    handle('spotify_forget', () => spotify.forget());
    handle('spotify_refresh', () => spotify.refresh());
    handle('spotify_browse', a => spotify.browse(String(a.kind || ''), a.arg)); // music view: recent | queue | playlists | liked | albums | search | open
    handle('spotify_devices', () => spotify.devices());
    handle('spotify_control', a => spotify.control(String(a.op || ''), a.arg)); // play | pause | toggle | next | prev | like | volume | shuffle | repeat | queue
    handle('spotify_game', a => spotify.gameState(!!a.on, Number(a.mode) || 0)); // game start/end: mode 0 keep playing, 1 quieter, 2 pause
    return {
      start: () => spotify.start(), // query the player if already signed in
      stop: () => spotify.shutdown()
    };
  }
};
