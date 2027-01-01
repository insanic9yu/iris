// itch.io store (itch.js): feeds, upload choice, installing and uninstalling. Network, tar.exe and safeStorage are replaced.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const I = require('../main/modules/itch/itch');

const FEED = `<?xml version="1.0" encoding="UTF-8" ?><rss version="2.0"><channel><title>Top free games for Windows - itch.io</title>
<item><guid>https://punkcake.itch.io/spaghetti-celesti</guid>
<title>Spaghetti Celesti: Devour the Heavens [Free] [Puzzle] [Windows] [macOS] [Linux]</title>
<plainTitle>Spaghetti Celesti: Devour the Heavens</plainTitle><imageurl>https://img.itch.zone/abc.png</imageurl>
<price>$0.00</price><currency>USD</currency><link>https://punkcake.itch.io/spaghetti-celesti</link>
<description><![CDATA[<p>Eat the <b>sky</b> &amp; more.</p><img src="x">]]></description>
<createDate>Mon, 28 Sep 2026 07:54:36 GMT</createDate><platforms><windows>yes</windows><osx>yes</osx></platforms></item>
<item><guid>https://dev.itch.io/mac-only</guid><title>Mac Only [$4.99] [Action] [macOS]</title><plainTitle>Mac Only</plainTitle>
<price>$4.99</price><link>https://dev.itch.io/mac-only</link><platforms><osx>yes</osx></platforms></item>
<item><title>Evil [Free]</title><link>https://evil.example.com/x</link></item>
<item><title>&quot;Voices Of The Void&quot; Alpha [Free] [Simulation] [Windows]</title><plainTitle>&quot;Voices Of The Void&quot; Alpha</plainTitle>
<price>$0.00</price><link>https://mrdrnose.itch.io/votv</link><platforms><windows>yes</windows></platforms></item>
</channel></rss>`;

const seal = { isEncryptionAvailable: () => true, encryptString: s => Buffer.from('x' + s), decryptString: b => b.toString().slice(1) };
const KEY = 'abcdefghijklmnop1234';
const json = (body, status = 200, hdr = {}) => ({
  ok: status < 400,
  status,
  headers: { get: k => hdr[k.toLowerCase()] || null },
  json: async () => body,
  text: async () => JSON.stringify(body)
});
const txt = (body, status = 200) => ({
  ok: status < 400,
  status,
  headers: { get: () => null },
  text: async () => body,
  json: async () => {
    throw new Error('no json');
  }
});
const bytes = buf => {
  let sent = false;
  return {
    ok: true,
    status: 200,
    headers: { get: k => (k.toLowerCase() === 'content-length' ? String(buf.length) : null) },
    body: {
      getReader: () => ({
        read: async () => (sent ? { done: true } : ((sent = true), { done: false, value: new Uint8Array(buf) })),
        cancel: async () => {}
      })
    }
  };
};
const until = async (fn, ms = 3000) => {
  const t = Date.now();
  while (!fn()) {
    if (Date.now() - t > ms) throw new Error('timeout');
    await new Promise(r => setTimeout(r, 10));
  }
};

function mk(route, o = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-itch-'));
  const calls = [],
    added = [],
    removed = [];
  const it = I.create({
    dir: path.join(base, 'user'),
    gamesDir: () => path.join(base, 'Games'),
    downloadsDir: () => path.join(base, 'Downloads', 'Iris'),
    safeStorage: seal,
    log() {},
    lookup: async () => ['151.101.1.1'],
    addGame: g => added.push(g),
    removeGame: e => removed.push(e),
    fetch: async (u, init) => {
      calls.push({ u, init: init || {} });
      return route(u, init || {});
    },
    extract:
      o.extract ||
      (async (file, dest) => {
        fs.mkdirSync(path.join(dest, 'Spaghetti'), { recursive: true });
        fs.writeFileSync(path.join(dest, 'Spaghetti', 'Spaghetti Celesti.exe'), Buffer.alloc(3e6));
        fs.writeFileSync(path.join(dest, 'Spaghetti', 'UnityCrashHandler64.exe'), Buffer.alloc(9e6));
      })
  });
  return { it, base, calls, added, removed };
}

test('feed: title, image, price, genre, text; only Windows and only *.itch.io', () => {
  const g = I.parseFeed(FEED);
  assert.strictEqual(g.length, 3); // foreign address is removed
  assert.deepStrictEqual(
    [g[0].title, g[0].price, g[0].free, g[0].genre, g[0].cover],
    ['Spaghetti Celesti: Devour the Heavens', 'Free', true, 'Puzzle', 'https://img.itch.zone/abc.png']
  );
  assert.strictEqual(g[0].text, 'Eat the sky & more.');
  assert.strictEqual(g[1].windows, false);
  assert.strictEqual(g[2].title, '"Voices Of The Void" Alpha');
  assert.strictEqual(I.gameUrl('http://a.itch.io/x'), '');
  assert.strictEqual(I.gameUrl('https://a.itch.io/x/../y'), 'https://a.itch.io/y'); // is normalized, stays on itch.io
  assert.strictEqual(I.gameUrl('https://a.itch.io/x/y'), ''); // only game pages
  assert.strictEqual(I.gameUrl('https://A.itch.io/game-1/'), 'https://a.itch.io/game-1');
});

test('upload choice: Windows, full version before demo, 64 bit, no soundtrack', () => {
  const up = I.pickUpload([
    { id: 1, filename: 'ost.zip', type: 'soundtrack', platforms: { windows: 'all' } },
    { id: 2, filename: 'game-demo.zip', demo: true, platforms: { windows: 'all' } },
    { id: 3, filename: 'game-32.zip', platforms: { windows: '386' } },
    { id: 4, filename: 'game-64.zip', platforms: { windows: 'amd64' } },
    { id: 5, filename: 'game-mac.zip', platforms: { osx: 'all' } }
  ]);
  assert.strictEqual(up.id, 4);
  assert.strictEqual(I.pickUpload([{ id: 9, filename: 'mac.dmg', platforms: { osx: 'all' } }]), null);
  assert.strictEqual(I.pickUpload([{ id: 7, filename: 'g.zip', p_windows: true }]).id, 7); // older field names
  // current API: traits as a traits list; as an object instead of a list (itch.io sends empty lists as {})
  assert.strictEqual(
    I.pickUpload([
      { id: 1, filename: 'ddlc-mac.zip', traits: ['p_osx'] },
      { id: 2, filename: 'ddlc-win.zip', traits: ['p_windows', 'p_linux'] }
    ]).id,
    2
  );
  assert.strictEqual(
    I.pickUpload({
      a: { id: 3, filename: 'x.zip', traits: ['p_windows', 'demo'] },
      b: { id: 4, filename: 'x-full.zip', traits: ['p_windows'] }
    }).id,
    4
  );
  assert.strictEqual(I.pickUpload({}), null);
});

test('browsing: feed per category, search without a key via the tag feed', async () => {
  const { it, calls } = mk(u => txt(FEED));
  const r = await it.browse('free');
  assert.strictEqual(r.items.length, 2);
  assert.strictEqual(calls[0].u, 'https://itch.io/games/free/platform-windows.xml');
  const s = await it.browse('free', 'Horror Games!');
  assert.strictEqual(s.via, 'tag');
  assert.strictEqual(calls[1].u, 'https://itch.io/games/platform-windows/tag-horror-games.xml');
  await assert.rejects(it.browse('nix'), /Unknown category/);
});

test('Controller only: gamepad and Xbox feed merged, same games only once; also for search', async () => {
  const A = FEED.replace('https://mrdrnose.itch.io/votv', 'https://pad.itch.io/only-gamepad');
  const { it, calls } = mk(u => txt(/input-x360/.test(u) ? FEED : A));
  const r = await it.browse('popular', '', true);
  assert.deepStrictEqual(
    calls.map(c => c.u),
    ['https://itch.io/games/input-gamepad/platform-windows.xml', 'https://itch.io/games/input-x360/platform-windows.xml']
  );
  assert.deepStrictEqual(
    r.items.map(g => g.url),
    ['https://punkcake.itch.io/spaghetti-celesti', 'https://pad.itch.io/only-gamepad', 'https://mrdrnose.itch.io/votv']
  );
  assert.strictEqual(r.pad, true);
  await it.browse('top', 'Horror', true);
  assert.deepStrictEqual(
    calls.slice(2).map(c => c.u),
    [
      'https://itch.io/games/input-gamepad/platform-windows/tag-horror.xml',
      'https://itch.io/games/input-x360/platform-windows/tag-horror.xml'
    ]
  );
  // one feed broken: the other is enough; both broken: error
  const half = mk(u => (/input-x360/.test(u) ? txt('', 500) : txt(FEED)));
  assert.strictEqual((await half.it.browse('free', '', true)).items.length, 2);
  const none = mk(() => txt('', 500));
  await assert.rejects(none.it.browse('free', '', true), /could not be reached/);
});

test('installing: data.json → uploads → download → unpack → library (source itch.io); uninstalling deletes the folder', async () => {
  const route = (u, init) => {
    if (u === 'https://api.itch.io/profile') return json({ user: { id: 1 } });
    if (u === 'https://punkcake.itch.io/spaghetti-celesti/data.json') return json({ id: 777, title: 'Spaghetti Celesti' });
    if (u.startsWith('https://api.itch.io/profile/owned-keys')) return json({ owned_keys: {} }); // an empty list comes as {}
    if (u === 'https://api.itch.io/games/777/uploads')
      return json({ uploads: [{ id: 55, filename: 'spaghetti-win64.zip', size: 4, traits: ['p_windows'] }] });
    if (u === 'https://api.itch.io/uploads/55/download') return json({}, 302, { location: 'https://cdn.itch.zone/file.zip?sig=1' });
    if (u === 'https://cdn.itch.zone/file.zip?sig=1') return bytes(Buffer.from('PK..'));
    return json({ errors: ['not found'] }, 404);
  };
  const { it, base, calls, added, removed } = mk(route);
  assert.throws(() => it.install({ url: 'https://punkcake.itch.io/spaghetti-celesti' }), /API key/);
  await it.setKey(KEY);
  it.install({
    url: 'https://punkcake.itch.io/spaghetti-celesti',
    title: 'Spaghetti Celesti: Devour the Heavens',
    cover: 'https://img.itch.zone/abc.png'
  });
  await until(() => /^(installed|error)$/.test(it.stateOf('https://punkcake.itch.io/spaghetti-celesti').phase));
  const st = it.stateOf('https://punkcake.itch.io/spaghetti-celesti');
  assert.strictEqual(st.phase, 'installed', st.error);
  assert.strictEqual(st.target, path.join(base, 'Games', 'itch', 'Spaghetti Celesti Devour the Heavens'));
  assert.strictEqual(path.basename(added[0].exe), 'Spaghetti Celesti.exe');
  assert.strictEqual(added[0].store, 'itch.io');
  assert.ok(calls.filter(c => c.u.startsWith('https://api.itch.io')).every(c => c.init.headers.Authorization === 'Bearer ' + KEY)); // key only in the header, only to api.itch.io
  assert.ok(calls.filter(c => !c.u.startsWith('https://api.itch.io')).every(c => !(c.init.headers || {}).Authorization));
  assert.deepStrictEqual(fs.readdirSync(path.join(base, 'Downloads', 'Iris', 'itch')), []); // download deleted after unpacking
  assert.strictEqual(it.games().length, 1);
  assert.strictEqual(it.keyForExe(added[0].exe.toUpperCase()), 'https://punkcake.itch.io/spaghetti-celesti'); // for "Uninstall game" in the library

  const fin = it.uninstall('https://punkcake.itch.io/spaghetti-celesti');
  assert.strictEqual(fin.phase, 'uninstalled');
  assert.ok(!fs.existsSync(st.target));
  assert.deepStrictEqual(removed, [added[0].exe]);
  assert.strictEqual(it.installs().length, 0);
});

test('no Windows download, own setup or bought game without a key: understandable errors, nothing stays behind', async () => {
  let uploads = [{ id: 1, filename: 'mac.dmg', platforms: { osx: 'all' } }];
  const route = u => {
    if (u === 'https://api.itch.io/profile') return json({});
    if (u.endsWith('/data.json')) return json({ id: 5, title: 'X' });
    if (u.startsWith('https://api.itch.io/profile/owned-keys')) return json({ owned_keys: [] });
    if (u.startsWith('https://api.itch.io/games/5/uploads')) return json({ uploads });
    if (u.startsWith('https://api.itch.io/uploads/2/download')) return json({ errors: ['you must buy'] }, 403);
    return json({}, 404);
  };
  const { it, base } = mk(route);
  await it.setKey(KEY);
  const g = 'https://dev.itch.io/x';
  it.install({ url: g, title: 'X' });
  await until(() => it.stateOf(g).phase === 'error');
  assert.match(it.stateOf(g).error, /no Windows download/);
  uploads = {};
  it.install({ url: g, title: 'X' });
  await until(() => it.stateOf(g).phase === 'error' && /lists no downloads/.test(it.stateOf(g).error));
  uploads = [{ id: 3, filename: 'X-Setup.exe', platforms: { windows: 'all' } }];
  it.install({ url: g, title: 'X' });
  await until(() => it.stateOf(g).phase === 'error' && /installer/.test(it.stateOf(g).error));
  uploads = [{ id: 2, filename: 'x.zip', platforms: { windows: 'all' } }];
  it.install({ url: g, title: 'X' });
  await until(() => it.stateOf(g).phase === 'error' && /buy or claim/.test(it.stateOf(g).error));
  assert.ok(!fs.existsSync(path.join(base, 'Games', 'itch', 'X')));
  assert.throws(() => it.uninstall(g), /not installed through Iris/);
  assert.throws(() => it.install({ url: 'https://evil.example.com/x' }), /Not an itch.io game page/);
});

test('bought game with own key: the download key goes along; a restart in the middle of the download becomes an error', async () => {
  const seen = [];
  const route = u => {
    seen.push(u);
    if (u === 'https://api.itch.io/profile') return json({});
    if (u.endsWith('/data.json')) return json({ id: 8, title: 'Paid' });
    if (u.startsWith('https://api.itch.io/profile/owned-keys')) return json({ owned_keys: [{ id: 4242, game_id: 8 }] });
    if (u === 'https://api.itch.io/games/8/uploads?download_key_id=4242')
      return json({ uploads: [{ id: 9, filename: 'paid.zip', platforms: { windows: 'all' } }] });
    if (u === 'https://api.itch.io/uploads/9/download?download_key_id=4242') return json({ url: 'https://cdn.itch.zone/p.zip' });
    if (u === 'https://cdn.itch.zone/p.zip') return bytes(Buffer.from('PK'));
    return json({}, 404);
  };
  const { it, base } = mk(route);
  await it.setKey(KEY);
  it.install({ url: 'https://dev.itch.io/paid', title: 'Paid' });
  await until(() => /^(installed|error)$/.test(it.stateOf('https://dev.itch.io/paid').phase));
  assert.strictEqual(it.stateOf('https://dev.itch.io/paid').phase, 'installed', it.stateOf('https://dev.itch.io/paid').error);

  const ud = path.join(base, 'u2');
  fs.mkdirSync(ud, { recursive: true });
  fs.writeFileSync(
    path.join(ud, 'itch-installs.json'),
    JSON.stringify({ jobs: { 'https://a.itch.io/b': { phase: 'downloading', name: 'B' } } })
  );
  const again = I.create({ dir: ud, gamesDir: () => base, downloadsDir: () => base, log() {} });
  assert.strictEqual(again.stateOf('https://a.itch.io/b').phase, 'error');
});

test('abort in the middle of the download: .part stays, the next attempt resumes via Range; too little space is reported beforehand', async () => {
  const data = Buffer.from('PK0123456789');
  let fail = true,
    free = 1;
  const ranges = [];
  const route = (u, init) => {
    if (u === 'https://api.itch.io/profile') return json({});
    if (u.endsWith('/data.json')) return json({ id: 6, title: 'Resume' });
    if (u.startsWith('https://api.itch.io/profile/owned-keys')) return json({ owned_keys: [] });
    if (u.startsWith('https://api.itch.io/games/6/uploads'))
      return json({ uploads: [{ id: 7, filename: 'r.zip', size: data.length, platforms: { windows: 'all' } }] });
    if (u.startsWith('https://api.itch.io/uploads/7/download')) return json({ url: 'https://cdn.itch.zone/r.zip' });
    if (u === 'https://cdn.itch.zone/r.zip') {
      const r = (init.headers || {}).Range || '';
      ranges.push(r);
      if (!r) {
        let i = 0;
        return {
          ok: true,
          status: 200,
          headers: { get: k => (k.toLowerCase() === 'content-length' ? String(data.length) : null) },
          body: {
            getReader: () => ({
              read: async () => {
                if (i++ === 0) return { done: false, value: new Uint8Array(data.subarray(0, 5)) };
                if (fail) throw new Error('itch.io answered 400');
                return { done: true };
              },
              cancel: async () => {}
            })
          }
        };
      }
      const from = Number(/bytes=(\d+)-/.exec(r)[1]);
      return {
        ok: true,
        status: 206,
        headers: { get: k => (k.toLowerCase() === 'content-length' ? String(data.length - from) : null) },
        body: {
          getReader: () => {
            let s = false;
            return {
              read: async () => (s ? { done: true } : ((s = true), { done: false, value: new Uint8Array(data.subarray(from)) })),
              cancel: async () => {}
            };
          }
        }
      };
    }
    return json({}, 404);
  };
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-itch-'));
  let got = null;
  const it = I.create({
    dir: path.join(base, 'user'),
    gamesDir: () => path.join(base, 'Games'),
    downloadsDir: () => path.join(base, 'Downloads', 'Iris'),
    safeStorage: seal,
    log() {},
    lookup: async () => ['151.101.1.1'],
    addGame() {},
    retryDelay: () => 0,
    freeBytes: () => free,
    fetch: async (u, init) => route(u, init || {}),
    extract: async (file, dest) => {
      got = fs.readFileSync(file, 'utf8');
      fs.writeFileSync(path.join(dest, 'Resume.exe'), 'x');
    }
  });
  await it.setKey(KEY);
  const g = 'https://dev.itch.io/resume';
  it.install({ url: g, title: 'Resume' });
  await until(() => it.stateOf(g).phase === 'error');
  assert.match(it.stateOf(g).error, /Not enough space/);
  free = Infinity;
  it.install({ url: g, title: 'Resume' });
  await until(() => it.stateOf(g).phase === 'error'); // not a network error: no automatic new attempt
  const part = path.join(base, 'Downloads', 'Iris', 'itch', '6-7-r.zip.part');
  assert.strictEqual(fs.readFileSync(part, 'utf8'), 'PK012');
  fail = false;
  it.install({ url: g, title: 'Resume' });
  await until(() => /^(installed|error)$/.test(it.stateOf(g).phase));
  assert.strictEqual(it.stateOf(g).phase, 'installed', it.stateOf(g).error);
  assert.strictEqual(got, data.toString());
  assert.deepStrictEqual(ranges, ['', 'bytes=5-']);
});
