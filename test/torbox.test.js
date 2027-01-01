// TorBox: key, sending links, list, download to the PC (without network: fetch and name resolution are replaced).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const T = require('../main/modules/altstore/torbox');

const seal = { isEncryptionAvailable: () => true, encryptString: s => Buffer.from('x' + s), decryptString: b => b.toString().slice(1) };
const KEY = 'abcdefghijklmnop1234';
const json = (body, status = 200) => ({ ok: status < 400, status, headers: { get: () => null }, json: async () => body });
const bytes = (buf, o = {}) => {
  let sent = false;
  return {
    ok: true,
    status: o.status || 200,
    url: o.url || '',
    headers: { get: k => ({ 'content-length': String(buf.length), 'content-disposition': o.cd || null })[k.toLowerCase()] || null },
    body: {
      getReader: () => ({
        read: async () => (sent ? { done: true } : ((sent = true), { done: false, value: new Uint8Array(buf) })),
        cancel: async () => {}
      })
    }
  };
};
const mk = route => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-tb-'));
  const calls = [];
  const tb = T.create({
    dir,
    safeStorage: seal,
    log() {},
    downloadsDir: () => path.join(dir, 'dl'),
    lookup: async () => ['93.184.216.34'],
    fetch: async (u, init) => {
      calls.push({ u, init });
      return route(u, init || {});
    }
  });
  return { tb, dir, calls };
};
const ok = d => json({ success: true, data: d });

test('file names: paths, special characters and reserved Windows names are defused', () => {
  assert.ok(!/^\./.test(T.safeName('..\..\evil<>:"|?*.exe')));
  assert.ok(!/[\/:*?"<>|]/.test(T.safeName('a/b\c:d*e')));
  assert.notStrictEqual(T.safeName('CON'), 'CON');
  assert.notStrictEqual(T.safeName('nul.txt'), 'nul.txt');
  assert.strictEqual(T.nameFromDisposition('attachment; filename="My Game.zip"'), 'My Game.zip');
  assert.strictEqual(T.nameFromDisposition("attachment; filename*=UTF-8''Game%20%C3%A4.zip"), 'Game ä.zip');
});

test('key: invalid form refused, a valid one is checked, stored encrypted and deleted', async () => {
  const { tb, dir } = mk(u => (u.endsWith('/user/me') ? ok({}) : json({}, 404)));
  await assert.rejects(tb.setKey('short'), /does not look like/);
  assert.strictEqual(tb.hasKey(), false);
  await tb.setKey(KEY);
  assert.strictEqual(tb.hasKey(), true);
  assert.ok(!fs.readFileSync(path.join(dir, 'torbox.json'), 'utf8').includes(KEY)); // not in plain text
  tb.clearKey();
  assert.strictEqual(tb.hasKey(), false);
  const bad = mk(() => json({ detail: 'nope' }, 401));
  await assert.rejects(bad.tb.setKey(KEY), /did not accept/);
  assert.strictEqual(bad.tb.hasKey(), false); // a wrong key is not remembered
});

test('nothing works without a key; links: magnet → createtorrent, https → createwebdownload, others refused', async () => {
  const { tb, calls } = mk(u =>
    u.endsWith('/user/me')
      ? ok({})
      : u.includes('createtorrent')
        ? ok({ torrent_id: 7 })
        : u.includes('createwebdownload')
          ? ok({ webdownload_id: 9 })
          : json({}, 404)
  );
  await assert.rejects(tb.add('magnet:?xt=urn:btih:abc'), /API key/);
  await tb.setKey(KEY);
  assert.deepStrictEqual(await tb.add('magnet:?xt=urn:btih:abc'), { ok: true, kind: 'torrent', id: 7, detail: '' });
  assert.deepStrictEqual(await tb.add('https://example.com/f.zip'), { ok: true, kind: 'web', id: 9, detail: '' });
  await assert.rejects(tb.add('ftp://x/y'), /cannot be sent/);
  await assert.rejects(tb.add('javascript:alert(1)'), /cannot be sent/);
  const c = calls.find(x => x.u.includes('createtorrent'));
  assert.strictEqual(c.init.headers.Authorization, 'Bearer ' + KEY);
  assert.ok(c.u.startsWith('https://api.torbox.app/')); // the key only goes to TorBox
});

test('list: torrents and web downloads mixed, state and progress translated', async () => {
  const { tb } = mk(u => {
    if (u.endsWith('/user/me')) return ok({});
    if (u.includes('/torrents/mylist'))
      return ok([
        {
          id: 1,
          name: 'A',
          size: 100,
          progress: 0.4,
          download_state: 'downloading',
          created_at: '2026-01-02T00:00:00Z',
          files: [{ id: 0 }]
        },
        {
          id: 2,
          name: 'B',
          size: 5,
          progress: 1,
          download_finished: true,
          download_present: true,
          download_state: 'cached',
          created_at: '2026-01-01T00:00:00Z'
        }
      ]);
    if (u.includes('/webdl/mylist'))
      return ok([{ id: 3, name: 'C', progress: 0, download_state: 'error', created_at: '2026-03-01T00:00:00Z' }]);
    return json({}, 404);
  });
  await tb.setKey(KEY);
  const r = await tb.list();
  assert.deepStrictEqual(
    r.items.map(i => [i.key, i.state]),
    [
      ['web:3', 'error'],
      ['torrent:1', 'downloading'],
      ['torrent:2', 'ready']
    ]
  );
  assert.strictEqual(r.items[1].progress, 0.4);
  assert.strictEqual(r.items[2].progress, 1);
});

test('download: the file lands in the Iris folder, is never overwritten, an address in the local network is refused', async () => {
  let target = 'https://cdn.example.com/file.bin';
  const { tb, dir } = mk(u => {
    if (u.endsWith('/user/me')) return ok({});
    if (u.includes('/torrents/mylist'))
      return ok([{ id: 5, name: 'Game', files: [{ id: 0, name: 'Game/setup.bin', short_name: 'setup.bin' }] }]);
    if (u.includes('/webdl/mylist')) return ok([]);
    if (u.includes('/torrents/requestdl')) return ok(target);
    if (u === 'https://cdn.example.com/file.bin') return bytes(Buffer.from('hello world'), { cd: 'attachment; filename="setup.bin"' });
    return json({}, 404);
  });
  await tb.setKey(KEY);
  const wait = async () => {
    for (let i = 0; i < 50; i++) {
      const l = (await tb.list()).items[0];
      if (l && l.local && l.local.state !== 'starting' && l.local.state !== 'downloading') return l;
      await new Promise(r => setTimeout(r, 20));
    }
  };
  await tb.download('torrent', 5);
  let l = await wait();
  assert.strictEqual(l.local.state, 'done');
  const f = path.join(dir, 'dl', 'setup.bin');
  assert.strictEqual(fs.readFileSync(f, 'utf8'), 'hello world');
  await tb.download('torrent', 5);
  await wait();
  assert.ok(fs.existsSync(path.join(dir, 'dl', 'setup (2).bin'))); // second file, the first stays
  assert.strictEqual(fs.readFileSync(f, 'utf8'), 'hello world');
  target = 'https://192.168.1.5/file.bin';
  await tb.download('torrent', 5);
  l = await wait();
  assert.strictEqual(l.local.state, 'error');
  assert.match(l.local.error, /Local addresses/);
});

test('list: counts as done even without download_finished (cached / state), the hash name is replaced by the Altstore title, nonsense remaining time is dropped', async () => {
  const { tb } = mk(u => {
    if (u.endsWith('/user/me')) return ok({});
    if (u.includes('/torrents/createtorrent')) return ok({ torrent_id: 8 });
    if (u.includes('/torrents/mylist'))
      return ok([
        {
          id: 8,
          name: '41de147885b9c46f31ed92744dca6bf7d2eac1d0',
          progress: 0,
          eta: 8640000,
          download_state: 'downloading',
          download_finished: false,
          cached: true,
          created_at: '2026-02-01T00:00:00Z'
        },
        {
          id: 9,
          name: '41de147885b9c46f31ed92744dca6bf7d2eac1d1',
          progress: 0,
          eta: 8640000,
          download_state: 'metaDL',
          created_at: '2026-01-01T00:00:00Z'
        }
      ]);
    if (u.includes('/webdl/mylist')) return ok([]);
    return json({}, 404);
  });
  await tb.setKey(KEY);
  await tb.add('magnet:?xt=urn:btih:abc', 'FitGirl Game');
  const r = (await tb.list()).items;
  assert.deepStrictEqual([r[0].state, r[0].name, r[0].progress], ['ready', 'FitGirl Game', 1]);
  assert.deepStrictEqual([r[1].state, r[1].name, r[1].eta], ['meta', 'Fetching name…', 0]);
});

test('a finished download reports to onSaved (Iris starts the install with it)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-tb-'));
  const saved = [];
  const route = u => {
    if (u.endsWith('/user/me')) return ok({});
    if (u.includes('/torrents/createtorrent')) return ok({ torrent_id: 9 });
    if (u.includes('/torrents/mylist'))
      return ok([
        {
          id: 9,
          name: 'Game [FitGirl Repack]',
          files: [
            { id: 0, name: 'Game [FitGirl Repack]/a.bin', size: 3 },
            { id: 1, name: 'Game [FitGirl Repack]/MD5/setup.exe', size: 5 }
          ]
        }
      ]);
    if (u.includes('/webdl/mylist')) return ok([]);
    if (u.includes('/torrents/requestdl')) {
      assert.match(u, /zip_link=false/);
      return ok('https://cdn.example.com/f' + /file_id=(\d+)/.exec(u)[1]);
    }
    if (u === 'https://cdn.example.com/f0') return bytes(Buffer.from('aaa'));
    if (u === 'https://cdn.example.com/f1') return bytes(Buffer.from('setup'));
    return json({}, 404);
  };
  const tb = T.create({
    dir,
    safeStorage: seal,
    log() {},
    downloadsDir: () => path.join(dir, 'dl'),
    lookup: async () => ['93.184.216.34'],
    fetch: async (u, init) => route(u, init || {}),
    onSaved: d => saved.push(d)
  });
  await tb.setKey(KEY);
  await tb.add('magnet:?xt=urn:btih:' + 'a'.repeat(40), 'Game, v1.0');
  await tb.download('torrent', 9);
  for (let i = 0; i < 50 && !saved.length; i++) await new Promise(r => setTimeout(r, 20));
  assert.strictEqual(saved.length, 1);
  assert.strictEqual(saved[0].key, 'torrent:9');
  // several files: one by one into a folder (no ZIP), a shared first folder not doubled
  assert.strictEqual(path.basename(saved[0].file), 'Game [FitGirl Repack]');
  assert.strictEqual(saved[0].folder, true);
  assert.strictEqual(fs.readFileSync(path.join(saved[0].file, 'a.bin'), 'utf8'), 'aaa');
  assert.strictEqual(fs.readFileSync(path.join(saved[0].file, 'MD5', 'setup.exe'), 'utf8'), 'setup');
  assert.strictEqual(saved[0].title, 'Game, v1.0');
  assert.strictEqual(tb.titleOf('torrent', 9), 'Game, v1.0');
});

test('automatic: whatever was sent lands on the PC by itself as soon as TorBox is done', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-tb-'));
  let ready = false;
  const saved = [];
  const route = u => {
    if (u.endsWith('/user/me')) return ok({});
    if (u.includes('/torrents/createtorrent')) return ok({ torrent_id: 3 });
    if (u.includes('/torrents/mylist'))
      return ok([
        {
          id: 3,
          name: 'Auto',
          size: 5,
          download_finished: ready,
          progress: ready ? 1 : 0.5,
          download_state: ready ? 'cached' : 'downloading',
          files: [{ id: 0, name: 'a.bin', short_name: 'a.bin' }]
        }
      ]);
    if (u.includes('/webdl/mylist')) return ok([]);
    if (u.includes('/torrents/requestdl')) return ok('https://cdn.example.com/a.bin');
    if (u === 'https://cdn.example.com/a.bin') return bytes(Buffer.from('aaaaa'), { cd: 'attachment; filename="a.bin"' });
    return json({}, 404);
  };
  const tb = T.create({
    dir,
    safeStorage: seal,
    log() {},
    downloadsDir: () => path.join(dir, 'dl'),
    lookup: async () => ['93.184.216.34'],
    fetch: async (u, init) => route(u, init || {}),
    onSaved: d => saved.push(d),
    autoEvery: 20,
    freeBytes: () => Infinity
  });
  await tb.setKey(KEY);
  await tb.add('magnet:?xt=urn:btih:' + 'b'.repeat(40), 'Auto Game');
  assert.strictEqual((await tb.list()).items[0].auto, true);
  await new Promise(r => setTimeout(r, 80));
  assert.strictEqual(saved.length, 0); // TorBox still downloading
  ready = true;
  for (let i = 0; i < 100 && !saved.length; i++) await new Promise(r => setTimeout(r, 20));
  assert.strictEqual(saved.length, 1);
  assert.strictEqual(fs.readFileSync(saved[0].file, 'utf8'), 'aaaaa');
  assert.strictEqual((await tb.list()).items[0].auto, false);
});

test('a started download survives a restart (counts as paused) and is resumed via Range; too little space is reported beforehand', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-tb-'));
  const data = Buffer.from('0123456789');
  const ranges = [];
  let cut = true;
  const route = (u, init) => {
    if (u.endsWith('/user/me')) return ok({});
    if (u.includes('/torrents/mylist'))
      return ok([{ id: 4, name: 'Big', size: 10, download_finished: true, files: [{ id: 0, name: 'big.bin', short_name: 'big.bin' }] }]);
    if (u.includes('/webdl/mylist')) return ok([]);
    if (u.includes('/torrents/requestdl')) return ok('https://cdn.example.com/big.bin');
    if (u === 'https://cdn.example.com/big.bin') {
      const r = (init.headers || {}).Range || '';
      ranges.push(r);
      if (!r) {
        // first connection: 4 bytes, then it hangs (Iris is "quit")
        let i = 0;
        return {
          ok: true,
          status: 200,
          url: '',
          headers: {
            get: k => ({ 'content-length': '10', 'content-disposition': 'attachment; filename="big.bin"' })[k.toLowerCase()] || null
          },
          body: {
            getReader: () => ({
              read: () =>
                i++ === 0
                  ? Promise.resolve({ done: false, value: new Uint8Array(data.subarray(0, 4)) })
                  : cut
                    ? new Promise(() => {})
                    : Promise.resolve({ done: true }),
              cancel: async () => {}
            })
          }
        };
      }
      const from = Number(/bytes=(\d+)-/.exec(r)[1]);
      return bytes(data.subarray(from), { status: 206 });
    }
    return json({}, 404);
  };
  const mkTb = free =>
    T.create({
      dir,
      safeStorage: seal,
      log() {},
      downloadsDir: () => path.join(dir, 'dl'),
      lookup: async () => ['93.184.216.34'],
      fetch: async (u, init) => route(u, init || {}),
      freeBytes: () => free,
      retryDelay: () => 0
    });
  const tiny = mkTb(100);
  await tiny.setKey(KEY);
  await tiny.download('torrent', 4);
  let l;
  for (let i = 0; i < 50; i++) {
    l = (await tiny.list()).items[0].local;
    if (l && l.state === 'error') break;
    await new Promise(r => setTimeout(r, 10));
  }
  assert.match(l.error, /Not enough space/);

  const a = mkTb(Infinity);
  await a.download('torrent', 4);
  const part = path.join(dir, 'dl', 'big.bin.part'),
    size = () => {
      try {
        return fs.statSync(part).size;
      } catch (e) {
        return 0;
      }
    };
  for (let i = 0; i < 100 && size() < 4; i++) await new Promise(r => setTimeout(r, 10));
  assert.strictEqual(size(), 4);
  // "Restart": new module, same data folder
  const b = mkTb(Infinity);
  l = (await b.list()).items[0].local;
  assert.deepStrictEqual([l.state, l.got, l.total], ['paused', 4, 10]);
  await b.download('torrent', 4);
  for (let i = 0; i < 50; i++) {
    l = (await b.list()).items[0].local;
    if (l && l.state === 'done') break;
    await new Promise(r => setTimeout(r, 10));
  }
  assert.strictEqual(l.state, 'done');
  assert.strictEqual(fs.readFileSync(path.join(dir, 'dl', 'big.bin'), 'utf8'), '0123456789');
  assert.deepStrictEqual(ranges, ['', 'bytes=4-']);
  cut = false;
  a.cancel('torrent', 4); // release the hanging connection of the "old" Iris
});

test('the key is not lost if Iris reads it before app.whenReady() (safeStorage not ready yet)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-tb-'));
  const first = T.create({ dir, safeStorage: seal, log() {}, downloadsDir: () => dir, fetch: async () => ok({}) });
  await first.setKey(KEY);
  let ready = false;
  const late = { isEncryptionAvailable: () => ready, encryptString: seal.encryptString, decryptString: seal.decryptString };
  const tb = T.create({ dir, safeStorage: late, log() {}, downloadsDir: () => dir, fetch: async () => ok({}) });
  await new Promise(r => setTimeout(r, 10)); // the start timer reads the data while safeStorage is not ready yet
  assert.strictEqual(tb.hasKey(), false);
  ready = true;
  assert.strictEqual(tb.hasKey(), true);
});

test('pause with several files: finished files stay, the started one is resumed via Range (not from the start)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-tb-'));
  const big = Buffer.from('0123456789');
  const reqs = [];
  let hang = true,
    release = null;
  const route = (u, init) => {
    if (u.endsWith('/user/me')) return ok({});
    if (u.includes('/torrents/mylist'))
      return ok([
        {
          id: 11,
          name: 'Repack',
          size: 13,
          download_finished: true,
          files: [
            { id: 0, name: 'Repack/a.bin', size: 3 },
            { id: 1, name: 'Repack/b.bin', size: 10 }
          ]
        }
      ]);
    if (u.includes('/webdl/mylist')) return ok([]);
    if (u.includes('/torrents/requestdl')) return ok('https://cdn.example.com/f' + /file_id=(\d+)/.exec(u)[1]);
    const r = (init.headers || {}).Range || '';
    reqs.push(u.slice(-2) + (r ? ' ' + r : ''));
    if (u === 'https://cdn.example.com/f0') return bytes(Buffer.from('aaa'));
    if (u === 'https://cdn.example.com/f1' && !r) {
      // 4 bytes, then the connection hangs until paused (the abort releases it as with a real fetch)
      let i = 0;
      if (init.signal)
        init.signal.addEventListener('abort', () => {
          if (release) release(Promise.reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
        });
      return {
        ok: true,
        status: 200,
        url: '',
        headers: { get: k => (k.toLowerCase() === 'content-length' ? '10' : null) },
        body: {
          getReader: () => ({
            read: () =>
              i++ === 0
                ? Promise.resolve({ done: false, value: new Uint8Array(big.subarray(0, 4)) })
                : hang
                  ? new Promise(ok => {
                      release = ok;
                    })
                  : Promise.resolve({ done: true }),
            cancel: async () => {
              if (release) release({ done: true });
            }
          })
        }
      };
    }
    if (u === 'https://cdn.example.com/f1') {
      const from = Number(/bytes=(\d+)-/.exec(r)[1]);
      return bytes(big.subarray(from), { status: 206 });
    }
    return json({}, 404);
  };
  const tb = T.create({
    dir,
    safeStorage: seal,
    log() {},
    downloadsDir: () => path.join(dir, 'dl'),
    lookup: async () => ['93.184.216.34'],
    fetch: async (u, init) => route(u, init || {}),
    freeBytes: () => Infinity,
    retryDelay: () => 0
  });
  await tb.setKey(KEY);
  await tb.download('torrent', 11);
  const part = path.join(dir, 'dl', 'Repack.part', 'b.bin.part'),
    size = () => {
      try {
        return fs.statSync(part).size;
      } catch (e) {
        return 0;
      }
    };
  for (let i = 0; i < 100 && size() < 4; i++) await new Promise(r => setTimeout(r, 10));
  assert.strictEqual(tb.pause('torrent', 11).ok, true);
  await new Promise(r => setTimeout(r, 30));
  let l = (await tb.list()).items[0].local;
  assert.deepStrictEqual([l.state, l.got], ['paused', 7]); // a.bin (3) + 4 Bytes von b.bin
  hang = false;
  await tb.download('torrent', 11);
  for (let i = 0; i < 100; i++) {
    l = (await tb.list()).items[0].local;
    if (l.state === 'done' || l.state === 'error') break;
    await new Promise(r => setTimeout(r, 10));
  }
  assert.strictEqual(l.state, 'done', l.error);
  assert.deepStrictEqual(reqs, ['f0', 'f1', 'f1 bytes=4-']); // a.bin not again, b.bin from byte 4
  assert.strictEqual(fs.readFileSync(path.join(dir, 'dl', 'Repack', 'b.bin'), 'utf8'), '0123456789');
  assert.ok(!fs.existsSync(path.join(dir, 'dl', 'Repack.part')));
});
