// Tests for the Iris browser: file names, Steam links, protection rules for web pages, downloads, direction choice.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const B = require('../main/browser');
const { rank } = require('../main/browser-preload');

test('safeName: no path, no forbidden characters', () => {
  assert.strictEqual(B.safeName('..\\..\\Windows\\evil.exe'), 'evil.exe');
  assert.strictEqual(B.safeName('a/b/c:d?.zip'), 'c_d_.zip');
  assert.strictEqual(B.safeName('CON.txt'), '_CON.txt');
  assert.strictEqual(B.safeName('...'), 'download');
  assert.ok(B.safeName('x'.repeat(300) + '.exe').endsWith('.exe'));
  assert.ok(B.safeName('x'.repeat(300) + '.exe').length <= 150);
});

test('uniquePath: appends (2), (3)', () => {
  const taken = new Set([path.join('D', 'setup.exe'), path.join('D', 'setup (2).exe')]);
  assert.strictEqual(
    B.uniquePath('D', 'setup.exe', p => taken.has(p)),
    path.join('D', 'setup (3).exe')
  );
});

test('User-Agent without Electron and app name', () => {
  const ua =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) iris/0.1.0 Chrome/140.0.0.0 Electron/45.5.0 Safari/537.36';
  assert.strictEqual(
    B.chromeUA(ua),
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'
  );
});

test('steam:// links: only known commands', () => {
  assert.ok(B.STEAM_OK.test('steam://install/1145360'));
  assert.ok(B.STEAM_OK.test('steam://run/570'));
  assert.ok(!B.STEAM_OK.test('steam://exit'));
  assert.ok(!B.STEAM_OK.test('steamx://run/1'));
});

function fakeGuest() {
  const c = new EventEmitter();
  c.getType = () => 'webview';
  c.isDestroyed = () => false;
  c.loaded = [];
  c.loadURL = u => {
    c.loaded.push(u);
    return Promise.resolve();
  };
  c.setWindowOpenHandler = fn => {
    c.openHandler = fn;
  };
  return c;
}

test('popup blocker: links clicked by the user and the same website open, foreign popups from scripts do not', async () => {
  const sent = [];
  const br = B.create({ send: (ch, d) => sent.push([ch, d]), downloadsDir: () => os.tmpdir(), openExternal: () => {} });
  const c = fakeGuest();
  c.getURL = () => 'https://www.example.co.uk/video';
  br.guardGuest(c);
  c.openHandler({ url: 'https://ads.tracker.net/x' });
  c.openHandler({ url: 'https://help.example.co.uk/a' });
  c.emit('ipc-message', {}, 'iris-link', { href: 'https://other.org/page' });
  c.openHandler({ url: 'https://other.org/page' });
  c.openHandler({ url: 'https://other.org/page' }); // the same click counts only once
  await new Promise(r => setImmediate(r));
  assert.deepStrictEqual(c.loaded, ['https://help.example.co.uk/a', 'https://other.org/page']);
  assert.deepStrictEqual(
    sent.map(s => [s[0], s[1].url]),
    [
      ['browser-popup', 'https://ads.tracker.net/x'],
      ['browser-popup', 'https://other.org/page']
    ]
  );
  assert.strictEqual(B.popupAction('https://a.com/', 'https://b.com/', { href: 'https://a.com/', t: 0 }, 5000), 'block'); // old click
});

test('web pages: new windows in the same tab, foreign schemes blocked, steam:// to Steam', async () => {
  const sent = [],
    ext = [];
  const br = B.create({ send: (ch, d) => sent.push([ch, d]), downloadsDir: () => os.tmpdir(), openExternal: u => ext.push(u) });
  const c = fakeGuest();
  c.getURL = () => 'https://store.steampowered.com/';
  br.guardGuest(c);
  assert.deepStrictEqual(c.openHandler({ url: 'https://store.steampowered.com/login' }), { action: 'deny' });
  await new Promise(r => setImmediate(r));
  assert.deepStrictEqual(c.loaded, ['https://store.steampowered.com/login']);

  let prevented = 0;
  const ev = { preventDefault: () => prevented++ };
  c.emit('will-navigate', ev, 'https://example.com/');
  assert.strictEqual(prevented, 0);
  c.emit('will-navigate', ev, 'file:///C:/Windows/win.ini');
  c.emit('will-navigate', ev, 'magnet:?xt=urn:btih:abc');
  c.emit('will-navigate', ev, 'steam://install/570');
  assert.strictEqual(prevented, 3);
  assert.deepStrictEqual(ext, ['steam://install/570']);
  assert.deepStrictEqual(
    sent.map(s => s[1].scheme),
    ['file', 'magnet']
  );
});

test('<webview>: settings are enforced', () => {
  const br = B.create({ downloadsDir: () => os.tmpdir(), openExternal: () => {} });
  const host = new EventEmitter();
  br.guardHost(host);
  const wp = { preload: 'C:\\evil.js', nodeIntegration: true, contextIsolation: false, sandbox: false };
  let prevented = false;
  host.emit(
    'will-attach-webview',
    {
      preventDefault: () => {
        prevented = true;
      }
    },
    wp,
    { src: 'https://example.com' }
  );
  assert.strictEqual(prevented, false);
  assert.strictEqual(wp.preload, B.PRELOAD);
  assert.strictEqual(wp.nodeIntegration, false);
  assert.strictEqual(wp.contextIsolation, true);
  assert.strictEqual(wp.sandbox, true);
  assert.strictEqual(wp.partition, B.PARTITION);
  host.emit(
    'will-attach-webview',
    {
      preventDefault: () => {
        prevented = true;
      }
    },
    {},
    { src: 'file:///C:/x.html' }
  );
  assert.strictEqual(prevented, true);
});

test('downloads: location, progress, opening only finished files', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-bw-'));
  const sent = [];
  const br = B.create({ send: (ch, d) => sent.push(d), downloadsDir: () => dir, openExternal: () => {} });
  let onDl;
  const ses = {
    getUserAgent: () => 'UA Electron/1',
    setUserAgent: () => {},
    setPermissionRequestHandler: () => {},
    setPermissionCheckHandler: () => {},
    on: (n, f) => {
      onDl = f;
    }
  };
  br.setup({ fromPartition: () => ses });
  const item = new EventEmitter();
  item.getFilename = () => '..\\RecompLauncher-Setup.exe';
  item.getReceivedBytes = () => 10;
  item.getTotalBytes = () => 10;
  item.setSavePath = p => {
    item.path = p;
  };
  onDl({}, item);
  assert.strictEqual(item.path, path.join(dir, 'RecompLauncher-Setup.exe'));
  const id = sent[0].id;
  await assert.rejects(br.run(id, { openPath: async () => '' }), /not finished/);
  fs.writeFileSync(item.path, 'x');
  item.emit('done', {}, 'completed');
  assert.strictEqual(sent[sent.length - 1].state, 'completed');
  let opened = '';
  await br.run(id, {
    openPath: async f => {
      opened = f;
      return '';
    }
  });
  assert.strictEqual(opened, item.path);
  await assert.rejects(br.run(999, { openPath: async () => '' }), /not known/);
});

test('direction choice: same row/column first', () => {
  const o = { l: 100, t: 100, r: 200, b: 140 };
  const items = [
    { l: 100, t: 200, r: 200, b: 240 }, // 0 below it
    { l: 400, t: 300, r: 500, b: 340 }, // 1 far down right
    { l: 250, t: 100, r: 350, b: 140 }, // 2 right next to it
    { l: 100, t: 20, r: 200, b: 60 } // 3 above
  ];
  assert.strictEqual(rank(o, items, 'down')[0], 0);
  assert.strictEqual(rank(o, items, 'right')[0], 2);
  assert.deepStrictEqual(rank(o, items, 'up'), [3]);
  assert.deepStrictEqual(rank(o, items, 'left'), []);
});

test('ad blocker: loads once, turns on and off, error without the package', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-ad-'));
  const calls = [];
  let builds = 0;
  const fakeMod = {
    ElectronBlocker: {
      fromPrebuiltAdsAndTracking: async (_f, cache) => {
        builds++;
        assert.strictEqual(cache.path, path.join(dir, 'adblock-engine.bin'));
        return { enableBlockingInSession: s => calls.push(['on', s]), disableBlockingInSession: s => calls.push(['off', s]), on: () => {} };
      }
    }
  };
  const br = B.create({ downloadsDir: () => dir, dataDir: () => dir, openExternal: () => {}, loadAdblock: () => fakeMod });
  const ses = {
    getUserAgent: () => '',
    setUserAgent: () => {},
    setPermissionRequestHandler: () => {},
    setPermissionCheckHandler: () => {},
    on: () => {}
  };
  await br.setAdblock(true); // before setup: only remember
  assert.strictEqual(builds, 0);
  br.setup({ fromPartition: () => ses });
  await new Promise(r => setTimeout(r, 10));
  assert.strictEqual(builds, 1);
  assert.deepStrictEqual(calls, [['on', ses]]);
  assert.strictEqual((await br.setAdblock(true)).adblockReady, true);
  assert.strictEqual((await br.setAdblock(false)).adblockReady, false);
  await br.setAdblock(true);
  assert.strictEqual(builds, 1); // load the lists only once
  assert.deepStrictEqual(
    calls.map(c => c[0]),
    ['on', 'off', 'on']
  );

  const br2 = B.create({
    downloadsDir: () => dir,
    dataDir: () => dir,
    openExternal: () => {},
    loadAdblock: () => {
      throw new Error('missing');
    }
  });
  br2.setup({ fromPartition: () => ses });
  const st = await br2.setAdblock(true);
  assert.match(st.adblockError, /npm install/);
});
