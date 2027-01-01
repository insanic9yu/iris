// Iris browser, main-process part (UI: src/browser-view.js, control inside the page: browser-preload.js).
//
// Web pages run in a <webview> of the UI, but strictly separated from Iris:
//  - own, persistent storage (cookies, sign-ins) under the partition PARTITION,
//  - no Node, sandbox, context isolation; only browser-preload.js as preload (will-attach-webview enforces it),
//  - only http/https; steam:// links go to the Steam client, everything else is blocked,
//  - new windows (target=_blank, window.open) open in the same browser,
//  - permissions (camera, microphone, location, notifications …) are off, only fullscreen is allowed,
//  - downloads go to Downloads\Iris; the UI can open finished files (e.g. an installer),
//  - ad blocker: Ghostery adblocker (@ghostery/adblocker-electron) with ready-made lists for ads and trackers
//    (EasyList, uBlock Origin filters …). The lists are cached and renewed once a week.
'use strict';
const path = require('path');
const fs = require('fs');

const PARTITION = 'persist:iris-browser';
const PRELOAD = path.join(__dirname, 'browser-preload.js');

// steam:// commands that web pages (e.g. the Steam store) may pass to the Steam client
const STEAM_OK = /^steam:\/\/(run|rungameid|install|uninstall|store|url|nav|open|purchase|subscriptioninstall|launch)(\/[\w.\-/%?=&]*)?$/i;

const isWeb = u => /^https?:\/\//i.test(String(u || ''));
const schemeOf = u => {
  const m = /^([a-z][a-z0-9+.-]*):/i.exec(String(u || ''));
  return m ? m[1].toLowerCase() : '';
};

// file name from the web → harmless name without path and without forbidden characters
function safeName(name) {
  let n = path.basename(String(name || '').replace(/\\/g, '/'));
  n = n.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/^[\s.]+|[\s.]+$/g, '');
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(n)) n = '_' + n;
  if (n.length > 150) {
    const ext = path.extname(n).slice(0, 20);
    n = n.slice(0, 150 - ext.length) + ext;
  }
  return n || 'download';
}
// free name in the folder: "file.exe", otherwise "file (2).exe" …
function uniquePath(dir, name, exists = fs.existsSync) {
  const ext = path.extname(name),
    base = name.slice(0, name.length - ext.length);
  let p = path.join(dir, name);
  for (let i = 2; exists(p) && i < 1000; i++) p = path.join(dir, base + ' (' + i + ')' + ext);
  return p;
}
// Electron reports itself in the user agent as "Electron/…" and with the app name; some sites (Google sign-in) block that.
const chromeUA = ua => String(ua || '').replace(/\s(Electron|iris|Iris)\/\S+/g, '');

// ---------- Popup blocker ----------
// New windows of a page load in the same view if you clicked a visible link yourself or the target belongs to the
// same website. Everything else (ads, redirects from scripts) is blocked; Iris offers to open it.
const CLICK_MS = 2000;
function siteOf(u) {
  let h = '';
  try {
    h = new URL(u).hostname.toLowerCase();
  } catch (e) {
    return '';
  }
  if (/^[\d.]+$|:/.test(h)) return h; // IP address
  const p = h.split('.');
  const n = p.length > 2 && p[p.length - 1].length === 2 && p[p.length - 2].length <= 3 ? 3 : 2; // e.g. bbc.co.uk
  return p.slice(-n).join('.');
}
// 'open' | 'block'
function popupAction(url, openerUrl, click, now) {
  if (click && now - click.t < CLICK_MS && click.href === url) return 'open';
  const a = siteOf(url),
    b = siteOf(openerUrl);
  return a && a === b ? 'open' : 'block';
}

// ---------- Mouse input ----------
// webContents.sendInputEvent does not reach embedded frames of other websites (iframes with their own process).
// The input commands of the Chromium debugger (CDP) act like a real mouse and hit those too.
// ev: { type: 'click' | 'move' | 'wheel', x, y, dx, dy } in window pixels of the page
async function input(contents, ev) {
  if (!contents || contents.isDestroyed() || contents.getType() !== 'webview') throw new Error('No page');
  const dbg = contents.debugger;
  if (!dbg.isAttached()) dbg.attach('1.3');
  const z = contents.getZoomFactor() || 1;
  const num = v => (Number.isFinite(+v) ? Math.max(-20000, Math.min(20000, +v)) : 0);
  const x = num(ev.x) / z,
    y = num(ev.y) / z; // CDP rechnet in CSS-Pixeln
  const send = (type, extra) => dbg.sendCommand('Input.dispatchMouseEvent', Object.assign({ type, x, y }, extra));
  if (ev.type === 'move') await send('mouseMoved');
  else if (ev.type === 'wheel') await send('mouseWheel', { deltaX: num(ev.dx) / z, deltaY: num(ev.dy) / z });
  else if (ev.type === 'click') {
    await send('mouseMoved');
    await send('mousePressed', { button: 'left', buttons: 1, clickCount: 1 });
    await send('mouseReleased', { button: 'left', buttons: 0, clickCount: 1 });
  } else throw new Error('Unknown input');
  return {};
}

function create({ log = () => {}, send = () => {}, downloadsDir, openExternal, dataDir, loadAdblock }) {
  const downloads = new Map(); // id → { item, file, state }
  let seq = 0;
  let ses = null;

  // ---------- Ad blocker ----------
  const ad = { want: true, on: false, blocker: null, loading: null, error: '', blocked: 0 };
  const WEEK = 7 * 864e5;
  async function buildBlocker() {
    let mod;
    try {
      mod = loadAdblock ? loadAdblock() : require('@ghostery/adblocker-electron');
    } catch (e) {
      throw new Error('Ad blocker is not installed yet: run "npm install" in the Iris folder');
    }
    const file = path.join(dataDir(), 'adblock-engine.bin');
    try {
      if (Date.now() - fs.statSync(file).mtimeMs > WEEK) fs.unlinkSync(file);
    } catch (e) {
      /* no list yet*/
    }
    const cache = { path: file, read: fs.promises.readFile, write: fs.promises.writeFile };
    let b;
    try {
      b = await mod.ElectronBlocker.fromPrebuiltAdsAndTracking(globalThis.fetch, cache);
    } catch (e) {
      // broken cache: load fresh once
      try {
        fs.unlinkSync(file);
      } catch (e2) {}
      b = await mod.ElectronBlocker.fromPrebuiltAdsAndTracking(globalThis.fetch, cache);
    }
    if (b.on) {
      b.on('request-blocked', () => {
        ad.blocked++;
      });
      b.on('request-redirected', () => {
        ad.blocked++;
      });
    }
    return b;
  }
  async function applyAdblock() {
    if (!ses) return;
    if (ad.want && !ad.blocker) {
      if (!ad.loading) ad.loading = buildBlocker();
      try {
        ad.blocker = await ad.loading;
        ad.error = '';
        log('browser: ad blocker ready');
      } catch (e) {
        ad.error = String((e && e.message) || e);
        log('browser: ad blocker failed', ad.error);
        return;
      } finally {
        ad.loading = null;
      }
    }
    if (ad.want && ad.blocker && !ad.on) {
      ad.blocker.enableBlockingInSession(ses);
      ad.on = true;
    } else if (!ad.want && ad.blocker && ad.on) {
      ad.blocker.disableBlockingInSession(ses);
      ad.on = false;
    }
  }
  async function setAdblock(on) {
    ad.want = !!on;
    await applyAdblock();
    return state();
  }
  function state() {
    return { adblock: ad.want, adblockReady: ad.on, adblockLoading: !!ad.loading, adblockError: ad.error, blocked: ad.blocked };
  }

  // for links from web pages that are not web pages
  function external(url, from) {
    const u = String(url || '');
    if (STEAM_OK.test(u)) {
      log('browser: to steam', u);
      openExternal(u);
      return true;
    }
    const sc = schemeOf(u);
    log('browser: blocked', sc || '?', from || '');
    if (sc !== 'about') send('browser-blocked', { scheme: sc });
    return false;
  }

  function onDownload(_e, item) {
    const id = ++seq,
      dir = downloadsDir();
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch (e) {}
    const file = uniquePath(dir, safeName(item.getFilename()));
    item.setSavePath(file);
    const rec = { item, file, state: 'progress' };
    downloads.set(id, rec);
    const info = () => ({
      id,
      name: path.basename(file),
      received: item.getReceivedBytes(),
      total: item.getTotalBytes(),
      state: rec.state
    });
    let last = 0;
    log('browser: download', path.basename(file));
    send('browser-download', info());
    item.on('updated', (_ev, st) => {
      rec.state = st === 'interrupted' ? 'interrupted' : 'progress';
      const now = Date.now();
      if (now - last < 300) return;
      last = now;
      send('browser-download', info());
    });
    item.once('done', (_ev, st) => {
      rec.state = st; // completed | cancelled | interrupted
      rec.item = null;
      log('browser: download', st, path.basename(file));
      send('browser-download', info());
    });
  }

  // after app.whenReady(): set up the storage for the pages
  function setup(session) {
    ses = session.fromPartition(PARTITION);
    ses.setUserAgent(chromeUA(ses.getUserAgent()));
    const allowed = p => p === 'fullscreen' || p === 'clipboard-sanitized-write';
    ses.setPermissionRequestHandler((_wc, perm, cb) => cb(allowed(perm)));
    ses.setPermissionCheckHandler((_wc, perm) => allowed(perm));
    ses.on('will-download', onDownload);
    applyAdblock().catch(() => {});
  }
  // Delete history, cookies, sign-ins and cache of the web pages (Iris itself is untouched)
  async function clearData() {
    if (!ses) throw new Error('The browser is not ready');
    await ses.clearStorageData();
    await ses.clearCache();
    log('browser: data cleared');
    send('browser-cleared', {});
    return {};
  }

  // on the Iris window: every <webview> gets fixed, safe settings (whatever the HTML says)
  function guardHost(contents) {
    contents.on('will-attach-webview', (e, wp, params) => {
      delete wp.preloadURL;
      wp.preload = PRELOAD;
      wp.nodeIntegration = false;
      // the page script (browser-preload.js) also runs in embedded frames so you can jump inside them.
      // It stays in the sandbox and isolated context: the pages get neither Node nor access to Iris from this.
      wp.nodeIntegrationInSubFrames = true;
      wp.contextIsolation = true;
      wp.sandbox = true;
      wp.webSecurity = true;
      wp.allowRunningInsecureContent = false;
      wp.partition = PARTITION;
      if (params) params.partition = PARTITION;
      const src = params && params.src;
      if (src && !isWeb(src) && src !== 'about:blank') {
        log('browser: webview refused', src);
        e.preventDefault();
      }
    });
  }

  // every web page in the browser (from app.on('web-contents-created'))
  function guardGuest(c) {
    if (!c || c.getType() !== 'webview') return;
    let click = null; // link last clicked by the user (reported by browser-preload.js)
    c.on('ipc-message', (_e, channel, data) => {
      if (channel === 'iris-link' && data && typeof data.href === 'string') click = { href: data.href.slice(0, 4000), t: Date.now() };
    });
    c.setWindowOpenHandler(({ url }) => {
      if (!isWeb(url)) {
        external(url, 'window');
        return { action: 'deny' };
      }
      if (popupAction(url, c.getURL ? c.getURL() : '', click, Date.now()) === 'open') {
        click = null;
        setImmediate(() => {
          if (!c.isDestroyed()) c.loadURL(url).catch(() => {});
        }); // new window → same tab
      } else {
        log('browser: popup blocked', siteOf(url));
        send('browser-popup', { url });
      }
      return { action: 'deny' };
    });
    const nav = (e, url) => {
      if (!isWeb(url)) {
        e.preventDefault();
        external(url, 'navigate');
      }
    };
    c.on('will-navigate', nav);
    c.on('will-redirect', nav);
  }

  function rec(id) {
    const r = downloads.get(Number(id));
    if (!r) throw new Error('This download is not known any more');
    return r;
  }
  function finished(id) {
    const r = rec(id);
    if (r.state !== 'completed') throw new Error('The download is not finished');
    const rel = path.relative(downloadsDir(), r.file);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || !fs.existsSync(r.file)) throw new Error('The file is not there any more');
    return r.file;
  }

  return {
    setup,
    guardHost,
    guardGuest,
    setAdblock,
    state,
    clearData,
    run: async (id, shell) => {
      const f = finished(id);
      log('browser: open download', path.basename(f));
      const err = await shell.openPath(f);
      if (err) throw new Error(err);
      return {};
    },
    show: (id, shell) => {
      shell.showItemInFolder(finished(id));
      return {};
    },
    cancel: id => {
      const r = rec(id);
      if (r.item) r.item.cancel();
      return {};
    }
  };
}

module.exports = { create, input, popupAction, siteOf, PARTITION, PRELOAD, safeName, uniquePath, chromeUA, isWeb, STEAM_OK };
