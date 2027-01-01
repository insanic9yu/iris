// Iris – main process: window, Guide button, overlay and power menu; connects the building blocks.
// The IPC commands are in ipc-*.js by area (library, artwork, Steam, media, stores, files, browser, remote),
// starting and quitting games in launcher.js.
const { app, Menu, BrowserWindow, ipcMain, globalShortcut, shell, dialog, safeStorage, screen, clipboard } = require('electron');
const { execFile } = require('child_process');
const path = require('path');
const fs = require('fs');
const library = require('./library');
const programs = require('./programs');
const artwork = require('./artwork');
const store = require('./store');
const { startGuideListener, guideCommand } = require('./guide');
const LIM = require('./limits');

require('./userdata').pinUserData(app);

// Only one Iris at a time: a second start brings the running one to the front
if (!app.requestSingleInstanceLock()) {
  app.quit();
  return;
}

// Sounds may play without a prior key press (start sound)
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

let win = null;

const userDir = () => app.getPath('userData');
const artDir = () => path.join(userDir(), 'art');
const irisDownloads = () => path.join(app.getPath('downloads'), 'Iris');
const send = (ch, data) => {
  if (win && !win.isDestroyed()) win.webContents.send(ch, data);
};

// Start log: <user data>/launch.log (to look at when a game does not start)
function log(...a) {
  try {
    const f = path.join(userDir(), 'launch.log');
    try {
      if (fs.statSync(f).size > LIM.LOG_MAX_BYTES) fs.unlinkSync(f);
    } catch (e) {}
    fs.appendFileSync(f, new Date().toISOString() + ' ' + a.map(x => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ') + '\n');
  } catch (e) {}
}

// IPC handlers: return errors as { error } so the UI can show them readably
const guard = fn => async (_e, a) => {
  try {
    return await fn(a || {});
  } catch (e) {
    return { error: String((e && e.message) || e), fatal: !!(e && e.fatal) };
  }
};
// Register an IPC command with guard: handle('name', a => …)
const handle = (ch, fn) => ipcMain.handle(ch, guard(fn));

// ================= Window =================
function createWindow() {
  win = new BrowserWindow({
    fullscreen: true,
    autoHideMenuBar: true,
    backgroundColor: '#0C1729',
    icon: path.join(__dirname, '..', 'src', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true // Iris browser (src/browser-view.js); every <webview> is secured in browser.js
    }
  });
  browser.guardHost(win.webContents);
  win.on('focus', () => send('win-focus', true)); // for the browser: controller input even when the focus is in the web page
  win.on('blur', () => send('win-focus', false));
  for (const e of ['minimize', 'restore', 'show']) win.on(e, () => syncPad());
  for (const e of ['blur', 'minimize']) win.on(e, () => gameHold.left());
  win.setMenuBarVisibility(false); // never show the menu bar (File/Edit/…) – the Alt hint on focusing would show it otherwise
  win.removeMenu();
  win.loadFile(path.join(__dirname, '..', 'src', 'index.html'));
}

// Bring Iris to the front – even over a running game
function bringToFront() {
  if (!win || win.isDestroyed()) return;
  const grab = () => {
    win.setFullScreen(true);
    win.show();
    win.focus();
    win.webContents.focus();
    win.moveTop();
  };
  if (win.isMinimized()) win.restore();
  win.setAlwaysOnTop(true, 'screen-saver');
  grab();
  try {
    app.focus({ steal: true });
  } catch (e) {}
  // Windows often refuses the focus while a game runs in the foreground. Without focus Chromium delivers
  // no controller input – so follow up several times if needed (minimize/restore forces it).
  let tries = 0;
  const t = setInterval(() => {
    if (!win || win.isDestroyed() || win.isFocused() || ++tries > 6) {
      clearInterval(t);
      return;
    }
    try {
      win.minimize();
      win.restore();
    } catch (e) {}
    grab();
  }, 150);
  setTimeout(() => {
    if (win && !win.isDestroyed()) win.setAlwaysOnTop(false);
  }, 900);
}

// ================= Iris-Browser (Details in browser.js) =================
const browser = require('./browser').create({
  log,
  send,
  downloadsDir: () => irisDownloads(),
  dataDir: userDir,
  openExternal: u => shell.openExternal(u)
});
app.on('web-contents-created', (_e, c) => browser.guardGuest(c));
// Web pages from Iris (store links, project pages …) open in the built-in browser instead of the Windows default browser
function openInIris(url) {
  if (!/^https?:\/\//i.test(String(url || ''))) throw new Error('Address not allowed');
  send('browser-open', { url: String(url) });
}
// Iris file manager (ipc-files.js): show folders and files there instead of in Windows Explorer
const { showInIris, showFile } = require('./ipc-files').register({ handle, log, send, app, shell, userDir });
require('./ipc-browser').register({ handle, browser, shell, clipboard, showFile }); // commands browser_*, clipboard_* (ipc-browser.js)

// Sound of the PC for the Spotify visualizer (audio-loopback.js, command audio_listen)
const loopback = require('./audio-loopback').register({ handle, getWin: () => win });

// Popup guard against Steam's "game is starting…" window (details in popup-guard.js)
const popup = require('./popup-guard').create({ dir: userDir, log });

// Overlay over the game (overlay-window.js). If a game runs and "Menu in games = Over the game" is chosen, the Guide
// and power menus appear as their own window over the game instead of as Iris fullscreen. The helper process from guide.js takes the focus.
const overlay = require('./overlay-window').create({
  BrowserWindow,
  screen,
  log,
  raise: id => guideCommand('front ' + id),
  toggled: open => {
    guideCommand(open ? 'cursor park' : 'cursor back');
    syncPad();
  },
  onVisible: v => {
    if (v && gameHold.held()) return; // opened over Iris while the game is held: it stays frozen
    if (v && !overlay.pauses() && launcher.active()) log('overlay: game keeps running ("Pause the game behind the menu" is off)');
    setGamePaused(v && overlay.pauses());
  }
});
// The controller must not drive the Iris window while the overlay menu is open or the window is minimized (a game is
// played). The window cannot tell by itself: after switching between Iris and the game it can still think it has the focus.
function syncPad() {
  if (win && !win.isDestroyed()) send('pad-block', { on: overlay.isVisible() || win.isMinimized() });
}
// Start, watch and quit games (launcher.js)
const launcher = require('./launcher').create({
  log,
  send,
  library,
  popup,
  overlay,
  bringToFront,
  syncFrontMode: () => syncFrontMode(),
  shell,
  app,
  lostFocus: () => !!(win && !win.isDestroyed() && !win.isFocused()),
  // Start arguments of a game installed through Iris (recomps: your own file, e.g. --rom <file>); modules is defined further down
  beforeClose: () => gameHold.drop(), // a frozen game can not be asked to close
  launchArgs: exe =>
    modules
      .downloaders()
      .map(d => d.argsFor(exe))
      .find(a => Array.isArray(a) && a.length) || []
});
const gameWindow = action => launcher.gameWindow(action);
// "Pause the game while in Iris" (game-hold.js)
const gameHold = require('./game-hold').create({
  wanted: () => overlay.pausesAway() && !!launcher.active(),
  ready: () => irisFocused() && !overlay.isVisible(),
  away: () => !irisFocused() && !overlay.isVisible(),
  freeze: () => setGamePaused(true),
  thaw: () => setGamePaused(false)
});
// Is a game running? The main process tracks it (game/watch) or the UI knows one (starters that end right away
// leave game/watch empty for a moment). The overlay adjusts its entries to it (no "Quit game" without a game).
const gameRunning = () => !!(launcher.active() || overlay.playing());
// Iris itself is in front and has the focus: then Guide controls the UI, nothing is brought to the front
const irisFocused = () => !!(win && !win.isDestroyed() && win.isFocused() && !win.isMinimized());
// If "Menu in games = Over the game" is chosen, Guide NEVER brings the Iris UI to the front, not even the helper process:
// Guide only opens the overlay (Guide menu short, power menu long) or controls the UI if it is already in front.
let frontModeOn = null;
function syncFrontMode() {
  const on = overlay.enabled();
  if (on !== frontModeOn) {
    frontModeOn = on;
    log('overlay front mode', on ? 'on' : 'off');
  }
  guideCommand(on ? 'mode 1' : 'mode 0');
}
const guideState = () => ({
  overlay: overlay.enabled(),
  irisFocused: irisFocused(),
  ...launcher.state(),
  playing: overlay.playing(),
  visible: overlay.isVisible(),
  front: frontWin || '-'
});
// Window that was in front when Guide was pressed (reported by the helper process): usually the game. Iris itself and the overlay do not count.
// Freeze the game while the overlay is open: games read the controller directly from Windows, even without focus, otherwise you would
// keep playing behind the menu. The helper process in guide.js freezes the game's processes (NtSuspendProcess) and resumes them
// on close; it also does this by itself when Iris disappears. Online games may lose their connection doing so.
let gamePaused = false;
function setGamePaused(on) {
  if (process.platform !== 'win32') return false;
  if (!on) gameHold.clear(); // everything is resumed
  try {
    if (on) {
      if (!launcher.active()) return false;
      const pids = [...new Set([...launcher.trackedPids(), ...launcher.gamePids()])].filter(p => p && p !== process.pid);
      if (!pids.length) return false;
      gamePaused = true;
      try {
        fs.writeFileSync(path.join(userDir(), 'suspended.json'), JSON.stringify({ pids }));
      } catch (e) {
        /* only the safety net*/
      }
      guideCommand('suspend ' + pids.join(','));
      log('overlay: game paused', pids.join(','));
      return true;
    } else if (gamePaused) {
      gamePaused = false;
      guideCommand('resume');
      try {
        fs.unlinkSync(path.join(userDir(), 'suspended.json'));
      } catch (e) {
        /* was not there*/
      }
      log('overlay: game resumed');
    }
  } catch (e) {
    log('overlay pause error', String((e && e.message) || e));
  }
  return false;
}
let frontWin = '';
function winId(w) {
  try {
    const hb = w.getNativeWindowHandle();
    return (hb.length >= 8 ? hb.readBigUInt64LE(0) : BigInt(hb.readUInt32LE(0))).toString();
  } catch (e) {
    return '';
  }
}
function noteFront(fg) {
  fg = String(fg || '');
  if (!/^[1-9]\d*$/.test(fg)) return;
  if (fg === winId(win) || fg === overlay.hwnd()) return;
  frontWin = fg;
}
// Close the overlay and return to the game: first bring the game window to the front via the helper process (the overlay is still
// on top), minimize Iris so Windows does not activate the UI in between, then hide the overlay.
function backToGame() {
  setGamePaused(false); // resume first: a frozen game cannot take the focus
  if (win && !win.isDestroyed() && gameRunning()) {
    try {
      win.setAlwaysOnTop(false);
      win.minimize();
    } catch (e) {
      /* ignore */
    }
  }
  if (frontWin) guideCommand('front ' + frontWin);
  setTimeout(() => {
    overlay.hide();
    if (gameRunning()) gameWindow('restore'); // fallback if the remembered window no longer fits
  }, 120);
}

// Long press on Guide: power menu (quit Iris / restart / shut down)
function onGuideLong(fg) {
  if (!win || win.isDestroyed()) return;
  noteFront(fg);
  log('guide long', guideState());
  if (overlay.isVisible()) {
    overlay.show('power');
    return;
  }
  if (overlay.enabled()) {
    // If a game is running, always the overlay (Iris can have the focus and still be behind the game)
    if (!gameRunning() && irisFocused()) send('power');
    else overlay.show('power', gameRunning());
    return; // never bring the UI to the front
  }
  bringToFront();
  send('power');
  gameWindow('minimize').then(() => {
    bringToFront();
    gameHold.hold();
  });
}

// Guide released after a long press: if another window has taken the focus meanwhile (game, Game Bar, Steam Input), take it back.
// Without focus Iris gets no controller input; the power menu would be visible but not usable.
function onGuideLongEnd() {
  if (!win || win.isDestroyed()) return;
  if (overlay.isVisible()) {
    overlay.refocus();
    return;
  }
  if (overlay.enabled() || irisFocused()) return;
  log('guide long: focus lost after release, grabbing it back');
  bringToFront();
  gameWindow('minimize').then(() => bringToFront());
}

function onGuide(fg) {
  if (!win || win.isDestroyed()) return;
  // Overlay open: Guide closes it and returns to the game; otherwise open it
  if (!overlay.isVisible()) noteFront(fg);
  log('guide', guideState());
  if (overlay.isVisible()) {
    backToGame();
    return;
  }
  if (overlay.enabled()) {
    // If a game is running, always the overlay (Iris can have the focus and still be behind the game)
    if (!gameRunning() && irisFocused()) send('guide');
    else overlay.show('menu', gameRunning());
    return; // never bring the UI to the front
  }
  // Iris is already in front and has the focus (menu open): just pass it on, do not minimize the game again
  if (win.isFocused() && !win.isMinimized()) {
    send('guide');
    return;
  }
  bringToFront();
  send('guide');
  // Also minimize the game so it does not hold on to the focus; then bring Iris safely to the front once more
  gameWindow('minimize').then(() => {
    bringToFront();
    gameHold.hold();
  });
}

handle('launch_game', a => launcher.launch(a));
ipcMain.handle('close_game', () => launcher.closeGame());

// Power menu: quit Iris, restart the PC, shut down the PC
async function powerAction(action) {
  log('power', action);
  if (action === 'quit') {
    setTimeout(() => app.quit(), 150);
    return {};
  }
  if (action === 'relaunch') {
    // Restart Iris: the new instance only starts after this one has ended (single instance lock!)
    app.relaunch();
    setTimeout(() => app.quit(), 150);
    return {};
  }
  if (action !== 'restart' && action !== 'shutdown') throw new Error('Unknown action');
  try {
    launcher.endSession();
  } catch (e) {}
  if (process.platform === 'win32') {
    execFile('shutdown', [action === 'restart' ? '/r' : '/s', '/t', '3'], { windowsHide: true }, err => {
      if (err) log('power error', String(err.message));
    });
  } else {
    execFile('systemctl', [action === 'restart' ? 'reboot' : 'poweroff'], err => {
      if (err) log('power error', String(err.message));
    });
  }
  return {};
}
ipcMain.handle('power_action', (_e, a) => powerAction(a && a.action));

// Overlay over the game: settings from the main window and the actions of the menu
handle('overlay_shown', () => {
  overlay.reveal(); // the overlay page has drawn its menu
  return {};
});
handle('overlay_config', a => {
  overlay.configure(a);
  syncFrontMode();
  return {};
});
handle('overlay_action', async a => {
  const k = String(a.k);
  log('overlay', k);
  if (k === 'resume' || k === 'cancel') {
    backToGame();
    return {};
  }
  if (k === 'quit' && overlay.kind() === 'menu') {
    // Quit the game
    overlay.hide();
    const r = await launcher.closeGame();
    send('game-exited', { failed: r.failed });
    return {};
  }
  if (k === 'home') {
    // back to the Iris UI; open: entry of a module (e.g. 'discord') whose window only exists there
    const open = /^[a-z][a-z0-9-]{0,40}$/.test(String(a.open || '')) ? String(a.open) : '';
    overlay.hide();
    send('overlay-home', { open });
    bringToFront();
    gameWindow('minimize').then(() => {
      bringToFront();
      gameHold.hold();
    });
    return {};
  }
  // 'exit': "Close Iris" in the guide menu, where 'quit' means the game
  if (k === 'exit' || k === 'quit' || k === 'relaunch' || k === 'restart' || k === 'shutdown') {
    overlay.hide();
    return powerAction(k === 'exit' ? 'quit' : k);
  }
  throw new Error('Unknown overlay action');
});

// "Resume game": take Iris away so the game is in front again
ipcMain.handle('resume_game', async () => {
  gameHold.drop();
  if (win && !win.isDestroyed()) {
    win.setAlwaysOnTop(false);
    win.minimize();
  }
  await gameWindow('restore');
  return {};
});

// ================= IPC: library, cover & banner (ipc-library.js, ipc-art.js) =================
require('./ipc-library').register({ ipcMain, handle, library, programs, artwork, shell, app, dialog, artDir, getWin: () => win });
require('./ipc-art').register({ handle, send, artwork, dialog, artDir, getWin: () => win });

// ================= Modules (providers.js): Steam online, Altstore, Discord, Spotify, itch.io and Recomps in modules/<id> =================
// Each module registers its IPC commands itself; start() comes in whenReady, stop() in will-quit.
const modules = require('./providers').activate({
  dataDir: userDir,
  downloadsDir: irisDownloads,
  safeStorage,
  log,
  ipcMain,
  handle,
  send,
  overlayPost: (ch, data) => overlay.post(ch, data),
  openInIris,
  openExternal: u => shell.openExternal(u),
  clipboard,
  library,
  artwork,
  settings: () => remote.settings(), // settings of the UI (via ipc-remote.js)
  showInIris,
  showFile, // show a file in Explorer
  store, // Steam store (Steam online; Altstore: images for titles)
  bringToFront
});

// ================= IPC: installed games and download folder (ipc-downloads.js) =================
require('./ipc-downloads').register({
  handle,
  log,
  irisDownloads,
  library,
  downloaders: modules.downloaders
});

// ================= Phone remote (ipc-remote.js) =================
const remote = require('./ipc-remote').register({
  handle,
  log,
  send,
  userDir,
  artwork,
  artDir,
  launcher,
  overlay,
  discord: modules.get('discord'), // phone: Discord tab (null if the module is missing)
  library,
  steam: modules.get('steam-online'), // phone: owned games and installing (null if the module is missing)
  store
});

// Settings → System: show version and data folder (show the folder: open_path in ipc-files.js)
ipcMain.handle('app_info', () => ({ version: app.getVersion(), dataDir: userDir() }));

// ================= Start / end =================
let stopGuide = null;

app.on('second-instance', () => bringToFront());

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  library.init(userDir());
  store.setLocale(app.getLocale());
  browser.setup(require('electron').session);
  loopback.setup(require('electron').session);
  createWindow();
  remote
    .resume()
    .then(r => {
      if (r) log('remote: server up for paired phones', r.urls.join(' '));
    })
    .catch(e => log('remote resume error', String((e && e.message) || e))); // paired phones reach Iris again right away
  modules.start(); // start the modules (Steam: saved sign-in; Altstore: installed games into the library; Discord: connect quietly if already confirmed; Spotify: query the player; itch.io: games into the library)
  // Guide button of the controller (system-wide) and Ctrl+Alt+G as a keyboard substitute
  let hwnd = '';
  try {
    const hb = win.getNativeWindowHandle();
    hwnd = (hb.length >= 8 ? hb.readBigUInt64LE(0) : BigInt(hb.readUInt32LE(0))).toString();
  } catch (e) {}
  stopGuide = startGuideListener(onGuide, { hwnd, onLong: onGuideLong, onLongEnd: onGuideLongEnd, log }); // native helper (iris-helper.exe)
  // Quit last time while a game was frozen (crash)? Then resume it now.
  try {
    const f = path.join(userDir(), 'suspended.json');
    const left = JSON.parse(fs.readFileSync(f, 'utf8')).pids;
    fs.unlinkSync(f);
    if (Array.isArray(left) && left.length) {
      log('overlay: resuming leftover paused processes', left.join(','));
      guideCommand('unfreeze ' + left.join(','));
    }
  } catch (e) {
    /* nothing left*/
  }
  popup.start();
  globalShortcut.register('CommandOrControl+Alt+G', onGuide);
  globalShortcut.register('CommandOrControl+Alt+P', onGuideLong);
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  if (gamePaused) {
    // do not leave a frozen game behind: resume it and give the helper process a moment
    setGamePaused(false);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
  }
  if (stopGuide) stopGuide();
  popup.stop();
  remote.stop();
  modules.stop(); // disconnect Steam; Altstore: end the scraper process; disconnect Discord, Spotify
});
app.on('window-all-closed', () => app.quit());
