// Overlay window: guide and power menu directly over the running game, without minimizing the game and without
// bringing the Iris UI to the front. A transparent, frameless window sits on top and shows
// only the menu (src/overlay.html). Windows only.
//
// Limits: this works over games in a window or in borderless full screen ("Borderless"). Over exclusive full screen
// (DirectX full screen mode) Windows cannot put a window on top; for that the setting "Full screen" stays.
// The menu needs the input focus so the controller drives it; games that read input even without focus
// may then react as well.
const path = require('path');

// deps: { BrowserWindow, screen, log, raise(hwnd), onVisible(bool), toggled(bool) } – raise brings a window to the front via the helper
// process in guide.js, onVisible is called on show and hide (main.js pauses/resumes the game), toggled right when the menu opens or
// closes, without waiting for the focus (main.js parks the mouse pointer and blocks the controller of the Iris window).
//
// No flicker: a hidden window still holds its last picture. So it is shown fully transparent and only made visible when the page
// reports that it has drawn the new menu (reveal), at the latest after REVEAL_MS.
const REVEAL_MS = 300;
function create(deps) {
  const { BrowserWindow, screen, log, raise, onVisible, toggled = () => {} } = deps;
  const notify = v => {
    try {
      if (onVisible) onVisible(v);
    } catch (e) {
      log('overlay onVisible', String((e && e.message) || e));
    }
  };
  let w = null,
    visible = false,
    ready = false,
    pending = null,
    revealTimer = null;
  let cfg = { on: false, pause: true, away: false, playing: false, title: '', theme: 0, accent: ['#0074E0', '#6FD3F5'] };

  const alive = () => !!(w && !w.isDestroyed());
  function hwnd() {
    try {
      const hb = w.getNativeWindowHandle();
      return (hb.length >= 8 ? hb.readBigUInt64LE(0) : BigInt(hb.readUInt32LE(0))).toString();
    } catch (e) {
      return '';
    }
  }
  let running = false; // is a game running? (controls the entries of the menu)
  // values that are not set are left out
  function payload(kind) {
    const p = { kind, playing: running, title: cfg.title, theme: cfg.theme, accent: cfg.accent };
    for (const k of ['turn', 'layout', 'sounds', 'cover', 'since', 'hours']) if (cfg[k]) p[k] = cfg[k];
    return p;
  }

  function ensure() {
    if (alive()) return w;
    ready = false;
    w = new BrowserWindow({
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      hasShadow: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      focusable: true,
      thickFrame: false, // no show/hide animation of Windows
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false }
    });
    w.setMenuBarVisibility(false);
    w.removeMenu();
    w.setAlwaysOnTop(true, 'screen-saver');
    w.webContents.once('did-finish-load', () => {
      ready = true;
      if (pending) {
        const p = pending;
        pending = null;
        if (alive()) w.webContents.send('overlay-open', p);
      }
    });
    w.on('closed', () => {
      const was = visible;
      w = null;
      visible = false;
      ready = false;
      if (was) toggled(false);
    });
    w.loadFile(path.join(__dirname, '..', 'src', 'overlay.html'));
    return w;
  }

  // Settings from the main window: { on, pause, playing, title, theme, accent }
  function configure(c) {
    c = c || {};
    cfg = {
      on: !!c.on,
      pause: c.pause !== false,
      away: !!c.away, // "Pause the game while in Iris" (game-hold.js)
      playing: !!c.playing,
      title: String(c.title || ''),
      theme: Number(c.theme) || 0,
      turn: Number(c.turn) || 0, // accent color of the theme Reactor (degrees)
      layout: Number(c.layout) || 0, // look of the guide menu (src/guide/)
      sounds: Number(c.sounds) || 0, // clicks in the menu: 0 = off, else volume + 1
      cover: String(c.cover || ''), // for the head of the guide menu: picture, start of this session, hours played
      since: Number(c.since) || 0,
      hours: Number(c.hours) || 0,
      accent: Array.isArray(c.accent) && c.accent.length === 2 ? [String(c.accent[0]), String(c.accent[1])] : cfg.accent
    };
    if (visible && alive()) w.webContents.send('overlay-open', payload(overlayKind));
    if (cfg.on && process.platform === 'win32') ensure(); // preload so the menu is there right away on the first press
  }
  const enabled = () => cfg.on && process.platform === 'win32';
  const pauses = () => cfg.pause; // freeze the game while the menu is open
  const pausesAway = () => cfg.away;
  const playing = () => cfg.playing; // the UI knows of a running game (even if the main process is not tracking it right now)

  // Make the window visible: the page has drawn the menu
  function reveal() {
    clearTimeout(revealTimer);
    revealTimer = null;
    if (visible && alive()) w.setOpacity(1);
  }

  let overlayKind = 'menu';
  function show(kind, isRunning) {
    overlayKind = kind;
    if (isRunning !== undefined) running = !!isRunning;
    const win = ensure();
    win.setBounds(screen.getPrimaryDisplay().bounds);
    win.setAlwaysOnTop(true, 'screen-saver');
    const opening = !visible;
    visible = true;
    if (opening) win.setOpacity(0);
    win.showInactive(); // show first, the focus comes right after via the helper process
    if (opening) {
      toggled(true);
      clearTimeout(revealTimer);
      revealTimer = setTimeout(reveal, REVEAL_MS);
    }
    try {
      win.focus();
      win.moveTop();
    } catch (e) {
      /* ignore */
    }
    const id = hwnd();
    if (id) raise(id);
    if (ready) win.webContents.send('overlay-open', payload(kind));
    else pending = payload(kind);
    // Report only AFTER the focus switch (main.js then freezes the game): a frozen game can no longer confirm the
    // switch; the helper process then hung, the menu did not come, and some games crashed.
    let told = !opening;
    const tell = () => {
      if (!told && visible) {
        told = true;
        notify(true);
      }
    };
    // Windows likes to refuse the focus when a game is in front: try again a few times
    let tries = 0;
    const t = setInterval(() => {
      if (!alive() || !visible || w.isFocused() || ++tries > 6) {
        clearInterval(t);
        if (alive() && visible && !w.isFocused()) log('overlay: no focus');
        tell();
        return;
      }
      try {
        w.focus();
      } catch (e) {
        /* ignore */
      }
      const i2 = hwnd();
      if (i2) raise(i2);
    }, 150);
  }
  function hide() {
    if (!visible) return;
    visible = false;
    clearTimeout(revealTimer);
    notify(false);
    toggled(false);
    if (alive()) {
      w.setOpacity(0);
      try {
        w.webContents.send('overlay-close');
      } catch (e) {
        /* page not loaded yet*/
      }
      w.hide();
    }
  }
  // Has the menu lost the focus since it was shown (e.g. to the Game Bar)? Take it back.
  function refocus() {
    if (!visible || !alive() || w.isFocused()) return;
    try {
      w.focus();
    } catch (e) {
      /* ignore */
    }
    const id = hwnd();
    if (id) raise(id);
  }

  // Send data to the overlay (e.g. the Spotify state for the music card), only if the window is already loaded
  function post(ch, data) {
    if (ready && alive()) {
      try {
        w.webContents.send(ch, data);
      } catch (e) {
        /* page is reloading*/
      }
    }
  }

  return {
    configure,
    enabled,
    pauses,
    pausesAway,
    playing,
    show,
    hide,
    reveal,
    refocus,
    post,
    isVisible: () => visible,
    kind: () => overlayKind,
    hwnd
  };
}

module.exports = { create };
