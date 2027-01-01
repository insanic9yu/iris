// Lets the Iris window listen to the sound of this PC, for the visualizer (src/modules/spotify/spotify-visual.js).
// Only Windows offers this ("loopback"). The sound is only analyzed in the window: nothing is recorded, stored or sent.
function register({ handle, getWin, platform = process.platform }) {
  const win = () => {
    const w = getWin();
    return w && !w.isDestroyed() ? w : null;
  };
  // The page asks for the capture; Chromium wants a "user gesture" for it, which a controller press does not give,
  // so the main process starts the call itself.
  handle('audio_listen', async () => {
    if (platform !== 'win32') return { error: 'The visualizer can only listen on Windows' };
    const w = win();
    if (!w) return { error: 'No window' };
    await w.webContents.executeJavaScript('window.irisSpotifyVisual && irisSpotifyVisual.capture()', true);
    return {};
  });
  // after app.whenReady(): answer the capture request, only for the Iris window itself (not for web pages of the browser)
  function setup(session) {
    session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
      const w = win(),
        f = request.frame,
        main = w && w.webContents.mainFrame;
      const own = !!(f && main && f.processId === main.processId && f.routingId === main.routingId);
      try {
        callback(own && platform === 'win32' ? { video: f, audio: 'loopback' } : {});
      } catch (e) {} // refusing throws in some Electron versions; the request then fails in the page
    });
  }
  return { setup };
}
module.exports = { register };
