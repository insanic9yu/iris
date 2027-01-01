// Recomps (recomps.js): reading the catalog, filter "Easy Setup", download address, cache. Sample file with real entries.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const R = require('../main/modules/recomps/recomps');

const SAMPLE = fs.readFileSync(path.join(__dirname, 'fixtures', 'recomp-catalog-sample.json'), 'utf8');
const byId = (cat, id) => cat.apps.find(a => a.id === id);

test('reading the catalog: fields normalized, duplicate entries only once, missing fields break nothing', () => {
  const cat = R.parseCatalog(SAMPLE);
  assert.strictEqual(cat.version, 1);
  assert.strictEqual(cat.warning, '');
  assert.strictEqual(cat.apps.filter(a => a.id === 'wwe13-recomp').length, 1); // is in the file twice
  const z = byId(cat, 'zelda64recomp');
  assert.deepStrictEqual(
    [z.game, z.project, z.origin, z.repo, z.version, z.tag],
    ["The Legend of Zelda: Majora's Mask", 'Zelda 64: Recompiled', 'n64', 'Zelda64Recomp/Zelda64Recomp', '1.2.2', 'v1.2.2']
  );
  assert.strictEqual(z.about.igdb, 1030);
  assert.deepStrictEqual([z.boot.start, z.boot.files.how], ['Zelda64Recompiled.exe', 'self']);
  assert.strictEqual(z.win.name, ''); // files only has macOS for Zelda
  assert.strictEqual(z.win.pattern, 'Zelda64Recompiled-*-Windows.zip');
  const noBoot = byId(cat, 'brawl'); // neither 'boot' nor a recipe
  assert.ok(noBoot && noBoot.boot.files === null);
});

test('catalog: broken JSON, no apps field, unknown version, nonsense in fields', () => {
  assert.throws(() => R.parseCatalog('{nope'), /could not be read/);
  assert.throws(() => R.parseCatalog({ catalogVersion: 1 }), /unknown format/);
  const c = R.parseCatalog({
    catalogVersion: 7,
    apps: [
      { id: '../evil', name: 'x' },
      { id: 'ok', repo: 'not a repo', cover: 'javascript:alert(1)', tags: [1, 'A'], about: 'x', boot: [] },
      null,
      5
    ]
  });
  assert.match(c.warning, /new format \(version 7\)/);
  assert.strictEqual(c.apps.length, 1);
  const a = c.apps[0];
  assert.deepStrictEqual([a.repo, a.art.cover, a.tags, a.about, a.boot.start], ['', '', ['A'], null, '']);
  assert.strictEqual(R.easyReason(a), 'no Windows version');
});

test('filter "Easy Setup": launch .exe, Windows zip, no preparation, only one file from the player', () => {
  const cat = R.parseCatalog(SAMPLE);
  const easy = cat.apps
    .filter(R.isEasy)
    .map(a => a.id)
    .sort();
  assert.deepStrictEqual(easy, ['conkerbfdreloaded', 'dusklight', 'shipwright', 'spaghettikart', 'tip-recomp', 'zelda64recomp']);
  const why = id => R.easyReason(byId(cat, id));
  assert.ok(why('tokyojungle')); // no zip, boot empty, prepare: launcher
  assert.strictEqual(why('skate3recomp'), 'needs a preparation step'); // support.prepare: dev
  assert.match(why('reblue'), /preparation|several/); // three disc images
  assert.strictEqual(why('wwe13-recomp'), 'needs a folder or several files'); // folder or iso
});

test(
  'filter on the whole catalog (only if pc-catalog.json is in the project folder)',
  { skip: !fs.existsSync(path.join(__dirname, '..', 'pc-catalog.json')) },
  () => {
    const cat = R.parseCatalog(fs.readFileSync(path.join(__dirname, '..', 'pc-catalog.json'), 'utf8'));
    const n = cat.apps.filter(R.isEasy).length;
    assert.ok(n > 400 && n < 900, 'Easy Setup games: ' + n);
  }
);

test('download address: first the real file name from files, otherwise pattern with version or tag (checked against GitHub)', () => {
  const cat = R.parseCatalog(SAMPLE);
  const base = 'https://github.com/';
  // Zelda: no Windows file name in the catalog, the real one is "…-v1.2.2-Windows.zip" (star = tag)
  assert.ok(
    R.downloadUrls(byId(cat, 'zelda64recomp')).includes(
      base + 'Zelda64Recomp/Zelda64Recomp/releases/download/v1.2.2/Zelda64Recompiled-v1.2.2-Windows.zip'
    )
  );
  // Conker: the file name from files comes first
  assert.match(
    R.downloadUrls(byId(cat, 'conkerbfdreloaded'))[0],
    /\/releases\/download\/v1\.4\.7\/ConkerBFDReloaded-v1\.4\.7-Windows\.zip$/
  );
  // Tooie: version (1.15.0) does not fit, files knows the real name retip-1.15-win-amd64.zip
  assert.match(R.downloadUrls(byId(cat, 'tip-recomp'))[0], /\/releases\/download\/1\.15\.0\/retip-1\.15-win-amd64\.zip$/);
  // Special characters are encoded, path separators in the name are removed
  const odd = R.normApp({
    id: 'x',
    repo: 'a/b',
    tag: 'v 1',
    systems: ['windows'],
    assets: { windows: 'X-*.zip' },
    files: { windows: { name: '../evil.zip' } }
  });
  assert.deepStrictEqual(R.downloadUrls(odd), [base + 'a/b/releases/download/v%201/X-v%201.zip']);
});

test('catalog cache: load at most once per hour; if the network fails, the cache applies', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-rc-'));
  let t = 1e12,
    calls = 0,
    fail = false;
  const C = R.createCatalog({
    dir: () => dir,
    now: () => t,
    fetch: async () => {
      calls++;
      if (fail) throw new Error('offline');
      return { ok: true, status: 200, text: async () => SAMPLE };
    }
  });
  const a = await C.get();
  assert.deepStrictEqual([a.from, calls], ['net', 1]);
  assert.ok(fs.existsSync(path.join(dir, 'recomps-catalog.json')));
  t += 30 * 60e3;
  assert.deepStrictEqual([(await C.get()).from, calls], ['cache', 1]); // still fresh
  t += 40 * 60e3;
  fail = true;
  const c = await C.get();
  assert.deepStrictEqual([c.from, c.stale, calls], ['cache', true, 2]);
  assert.match(c.error, /No connection/);
  // no cache at all and no network: understandable error
  const D = R.createCatalog({
    dir: () => path.join(dir, 'empty'),
    fetch: async () => {
      throw new Error('x');
    }
  });
  await assert.rejects(D.get(), /No connection to recomplauncher\.com/);
});

// ---------- Installer (without network: download and unpacking simulated) ----------
const crypto = require('crypto');
function setup(o = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-rci-'));
  const states = [],
    heads = [],
    added = [],
    removed = [];
  const zipBytes = Buffer.from(o.bytes || 'ZIPDATA');
  const I = R.createInstaller({
    dir: () => path.join(base, 'user'),
    gamesDir: () => path.join(base, 'Recomps'),
    emit: s => states.push(s),
    fetch: async (u, init) => {
      heads.push(u);
      return { ok: !(o.missing || []).some(m => u.includes(m)), status: 200, headers: { get: () => String(zipBytes.length) } };
    },
    download: async x => {
      if (o.slow)
        await new Promise((ok, no) => {
          x.signal.addEventListener('abort', () => no(Object.assign(new Error('Canceled'), { name: 'AbortError' })));
        });
      fs.mkdirSync(path.dirname(x.part), { recursive: true });
      fs.writeFileSync(x.part, zipBytes);
      x.onProgress({ got: zipBytes.length, total: zipBytes.length, speed: 1, eta: 0 });
    },
    extract: async (zip, dest) => {
      for (const [f, c] of Object.entries(o.files || { 'Game/Start.exe': 'exe', 'Game/data.bin': 'v1' })) {
        fs.mkdirSync(path.dirname(path.join(dest, f)), { recursive: true });
        fs.writeFileSync(path.join(dest, f), c);
      }
    },
    addGame: g => {
      added.push(g);
      return true;
    },
    removeGame: exe => removed.push(exe),
    freeBytes: () => (o.free == null ? Infinity : o.free)
  });
  const until = async (f, ms = 3000) => {
    const t = Date.now();
    while (!f()) {
      if (Date.now() - t > ms) throw new Error('timeout');
      await new Promise(r => setTimeout(r, 10));
    }
  };
  return { base, I, states, heads, added, removed, until, sha: crypto.createHash('sha256').update(zipBytes).digest('hex') };
}
const APP = (o = {}) =>
  R.normApp(
    Object.assign(
      {
        id: 'demo',
        name: 'Demo: Recompiled',
        game: 'Démo: Game',
        repo: 'o/r',
        version: '1.0',
        tag: 'v1.0',
        systems: ['windows'],
        assets: { windows: 'Demo-*-Windows.zip' },
        support: {},
        boot: {
          kind: 'portable',
          start: 'Start.exe',
          start_is: 'game',
          files: { how: 'flag', flag: '--rom', accepts: 'file', what: 'Your ROM' }
        }
      },
      o
    )
  );

test('installing: second address after 404, SHA-256 checked, main folder in the zip resolved, folder name without special characters, into the library', async () => {
  const t = setup({ missing: ['Demo-1.0-Windows'] });
  const app = APP();
  app.win.sha256 = t.sha;
  app.win.name = '';
  t.I.install(app);
  await t.until(() => t.states.some(s => s.done));
  assert.deepStrictEqual(
    t.heads.map(u => u.split('/').pop()),
    ['Demo-1.0-Windows.zip', 'Demo-v1.0-Windows.zip']
  ); // star = version, then tag
  const s = t.states.find(x => x.done);
  assert.strictEqual(s.dir, path.join(t.base, 'Recomps', 'Demo Game'));
  assert.ok(fs.existsSync(path.join(s.dir, 'Start.exe')));
  assert.deepStrictEqual(t.added[0], { name: 'Démo: Game', exe: path.join(s.dir, 'Start.exe'), dir: s.dir, store: 'Recomp' });
  assert.ok(!fs.existsSync(path.join(t.base, 'Recomps', '.iris-demo'))); // temp folder gone
  assert.ok(t.I.updateFor(APP({ version: '1.1', tag: 'v1.1' })));
  assert.ok(!t.I.updateFor(APP()));
});

test('wrong checksum: abort with a clear message, nothing installed; too little space is reported beforehand', async () => {
  const t = setup();
  const app = APP();
  app.win.sha256 = 'a'.repeat(64);
  app.win.name = 'Demo-1.0-Windows.zip';
  t.I.install(app);
  await t.until(() => t.states.some(s => s.phase === 'error'));
  assert.match(t.states.find(s => s.phase === 'error').error, /checksum does not match/);
  assert.strictEqual(t.I.state('demo').installed, false);
  const u = setup({ free: 10 });
  u.I.install(APP());
  await u.until(() => u.states.some(s => s.phase === 'error'));
  assert.match(u.states.find(s => s.phase === 'error').error, /Not enough space/);
});

test('cancel cleans up; update keeps saves; remove only in the Recomps folder', async () => {
  const t = setup({ slow: true });
  t.I.install(APP());
  await t.until(() => t.states.some(s => s.phase === 'downloading'));
  t.I.cancel('demo');
  await t.until(() => t.states.some(s => s.phase === 'canceled'));
  assert.ok(!fs.existsSync(path.join(t.base, 'Recomps', '.iris-demo')));
  // install, create a savegame, update
  const u = setup({ files: { 'Start.exe': 'exe', 'data.bin': 'v2' } });
  u.I.install(APP());
  await u.until(() => u.states.some(s => s.done === 'installed'));
  const dir = u.I.state('demo').dir;
  fs.writeFileSync(path.join(dir, 'save.dat'), 'my savegame');
  u.I.install(APP({ version: '1.1', tag: 'v1.1' }));
  await u.until(() => u.states.some(s => s.done === 'updated'));
  assert.deepStrictEqual(
    [fs.readFileSync(path.join(dir, 'save.dat'), 'utf8'), u.I.state('demo').version, u.added.length],
    ['my savegame', '1.1', 1]
  );
  u.I.uninstall('demo');
  assert.ok(!fs.existsSync(dir));
  assert.deepStrictEqual(u.removed, [path.join(dir, 'Start.exe')]);
});

test('the player\'s copy: flag → "--rom <file>" at launch; folder → the file lands under the expected name in the game folder', async () => {
  const t = setup({ files: { 'Start.exe': 'exe' } });
  t.I.install(APP());
  await t.until(() => t.states.some(s => s.done));
  const rom = path.join(t.base, 'my rom.z64');
  fs.writeFileSync(rom, 'ROM');
  assert.deepStrictEqual(t.I.argsFor(t.I.state('demo').exe), []);
  t.I.setRom(APP(), rom);
  assert.deepStrictEqual(t.I.argsFor(t.I.state('demo').exe), ['--rom', rom]);
  const f = setup({ files: { 'Start.exe': 'exe' } });
  const fa = APP({
    boot: {
      kind: 'portable',
      start: 'Start.exe',
      start_is: 'game',
      files: { how: 'folder', folder: 'assets', accepts: 'file', contains: ['mk64.us.z64'], what: 'ROM' }
    }
  });
  f.I.install(fa);
  await f.until(() => f.states.some(s => s.done));
  f.I.setRom(fa, rom);
  assert.strictEqual(fs.readFileSync(path.join(f.I.state('demo').dir, 'assets', 'mk64.us.z64'), 'utf8'), 'ROM');
  assert.deepStrictEqual(f.I.argsFor(f.I.state('demo').exe), []);
  assert.throws(() => f.I.setRom(fa, path.join(t.base, 'does not exist')), /not there/);
});

test('images: a SteamGridDB match with fitting year and name beats place 1', () => {
  const { pickMatch } = require('../main/artwork');
  const y = yr => Date.UTC(yr, 5, 1) / 1000;
  const list = [
    { id: 1, name: 'Silent Hill', release_date: y(2006) },
    { id: 2, name: 'Silent Hill', release_date: y(1999) },
    { id: 3, name: 'Silent Hill 2', release_date: y(2001) }
  ];
  assert.strictEqual(pickMatch(list, { name: 'Silent Hill', year: 1999 }).id, 2);
  assert.strictEqual(pickMatch(list, { name: 'Silent Hill 2' }).id, 3);
  assert.strictEqual(pickMatch(list, { name: 'Unknown' }).id, 1);
});

test('catalog: stripped-down web version (lite) is refused; relative image paths; ETag saves the repeated download', async () => {
  assert.throws(
    () => R.parseCatalog({ catalogVersion: 1, apps: [{ id: 'a', name: 'A', lite: true, cover: '/media/a.jpg' }] }),
    /without download data/
  );
  const c = R.parseCatalog({
    catalogVersion: 1,
    apps: [{ id: 'a', game: 'A', cover: '/media/a.jpg', hero: '//evil/x', assets: { windows: 'A.zip' } }]
  });
  assert.deepStrictEqual([c.apps[0].art.cover, c.apps[0].art.hero], ['https://recompstore.com/media/a.jpg', '']);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-rc-'));
  let t = 1e12;
  const sent = [];
  const C = R.createCatalog({
    dir: () => dir,
    now: () => t,
    fetch: async (u, init) => {
      sent.push(init.headers['If-None-Match'] || '');
      if (init.headers['If-None-Match'] === 'W/"e1"')
        return { ok: false, status: 304, headers: { get: () => 'W/"e1"' }, text: async () => '' };
      return { ok: true, status: 200, headers: { get: k => (k === 'etag' ? 'W/"e1"' : null) }, text: async () => SAMPLE };
    }
  });
  assert.strictEqual((await C.get()).from, 'net');
  t += 2 * 3600e3;
  const b = await C.get();
  assert.deepStrictEqual([b.from, b.cat.apps.length > 5, sent], ['net', true, ['', 'W/"e1"']]);
});

test('Library → Uninstall: the launch file finds the installed recomp (other files do not)', async () => {
  const t = setup({ files: { 'Start.exe': 'exe' } });
  t.I.install(APP());
  await t.until(() => t.states.some(s => s.done));
  const exe = t.I.state('demo').exe;
  assert.strictEqual(t.I.idForExe(exe.toUpperCase()), 'demo');
  assert.strictEqual(t.I.idForExe('C:\other.exe'), '');
  assert.strictEqual(t.I.idForExe(''), '');
  t.I.uninstall('demo');
  assert.strictEqual(t.I.idForExe(exe), '');
});

// ---------- Launcher recipe, folder as the player's copy, controller ----------
const entry = (launcher, more) =>
  R.normApp(
    Object.assign(
      {
        id: 'x',
        game: 'X',
        repo: 'a/b',
        tag: 'v1',
        systems: ['windows'],
        files: { windows: { name: 'x.zip' } },
        needs: 'Your own copy',
        launcher
      },
      more
    )
  );

test('launcher recipe without "boot": start program and arguments, nothing that would need another program', () => {
  const ok = entry({ game: { kind: 'iso', label: 'Your disc image' }, start: { program: ['x.exe', 'x.app'], args: ['--dvd', '{game}'] } });
  assert.strictEqual(R.easyReason(ok), '');
  assert.deepStrictEqual([ok.boot.start, ok.boot.files.how, ok.boot.args], ['x.exe', 'args', ['--dvd', '{game}']]);
  const no = (l, more) => assert.notStrictEqual(R.easyReason(entry(l, more)), '', JSON.stringify(l));
  const start = { program: ['x.exe'] };
  no({ start, prepare: { program: ['BUILD.bat'] } });
  no({ start, prepare: { program: ['x.exe'], env: { A: '1' } } });
  no({ start, prepare: { program: ['x.exe'], args: ['{appdata}'] } });
  no({ start, prepare: { program: ['x.exe'], done: ['C:/anywhere'] } });
  no({ start }, { setup_required: true });
  no({ start: { program: ['x.exe'], env: { A: '1' } } });
  no({ start: { program: ['x.bat'] } });
  no({ start: { program: ['..\\evil.exe'] } });
  no({ start: { program: ['C:/Windows/x.exe'] } });
  no({ start: { program: ['x.exe'], args: ['{appdata}'] } });
  no({ start, requires: ['setup'] });
  no({ start, inputs: [{ id: 'a' }, { id: 'b' }] });
});

test('launch arguments: placeholders filled, an argument without its file is left out with its option', () => {
  const args = ['--play', '--disc', '{input:a}', '--disc2', '{input:b}', '--data={data}'];
  const copy = ['{game}', '{input:a}'];
  assert.deepStrictEqual(R.fillArgs(args, copy, { rom: 'C:/a.cue', data: 'C:/g/iris-data' }), [
    '--play',
    '--disc',
    'C:/a.cue',
    '--data=C:/g/iris-data'
  ]);
  assert.deepStrictEqual(R.fillArgs(args, copy, { data: 'd' }), ['--play', '--data=d']);
});

test('folder as the copy: allowed when the game asks for it or gets its path, not when it would have to be copied', () => {
  const boot = how => ({ boot: { start: 'x.exe', files: { how, flag: '--game', folder: '.', accepts: 'folder' } } });
  assert.strictEqual(R.easyReason(entry(null, boot('self'))), '');
  assert.strictEqual(R.easyReason(entry(null, boot('flag'))), '');
  assert.strictEqual(R.easyReason(entry(null, boot('folder'))), 'needs a folder or several files');
});

test('controller support as the catalog names it; a Controller Pak is a memory card', () => {
  assert.strictEqual(entry(null, { features: ['Controller support'] }).controller, true);
  assert.strictEqual(entry(null, { tags: ['Gamepad support'] }).controller, true);
  assert.strictEqual(entry(null, { features: ['Controller Pak saves'] }).controller, false);
});

// ---------- Preparation step ----------
const prepEntry = () =>
  entry({
    game: { kind: 'folder', label: 'Your game folder' },
    start: { program: ['game/x.exe'] },
    prepare: {
      program: ['builder.exe'],
      args: ['--prepare', '--game', '{game}'],
      done: ['{install}/game/x.exe'],
      options: [
        { default: true, args: ['--compiler'] },
        { default: false, args: ['--off'] },
        { default: true, args: ['--dlss'], license: { name: 'x' } },
        { default: true, args: ['--movies'], note: 'from archive.org' },
        { default: true, args: ['--linux'], os: ['linux'] }
      ]
    }
  });

test('preparation step: only default options that need no consent', () => {
  const a = prepEntry();
  assert.strictEqual(R.easyReason(a), '');
  assert.deepStrictEqual(a.boot.prep.args, ['--prepare', '--game', '{game}', '--compiler']);
  assert.strictEqual(a.boot.files.how, 'args');
});

test('preparing: needs the copy first, runs the program of the game folder, then the game is in the library', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-prep-'));
  const game = path.join(dir, 'Game'),
    copy = path.join(dir, 'copy');
  fs.mkdirSync(game);
  fs.mkdirSync(copy);
  fs.writeFileSync(path.join(game, 'builder.exe'), '');
  const record = { x: { dir: game, exe: path.join(game, 'game', 'x.exe'), game: 'X', needsPrep: true } };
  fs.writeFileSync(path.join(dir, 'recomps.json'), JSON.stringify(record));
  const added = [],
    runs = [];
  let finished;
  const done = new Promise(r => (finished = r));
  const inst = R.createInstaller({
    dir: () => dir,
    gamesDir: () => dir,
    addGame: g => added.push(g) > 0,
    emit: st => st.done && finished(st),
    run: async (program, args) => {
      runs.push([path.basename(program), args]);
      fs.mkdirSync(path.join(game, 'game'));
      fs.writeFileSync(path.join(game, 'game', 'x.exe'), '');
    }
  });
  const a = prepEntry();
  assert.strictEqual(inst.state('x').needsPrep, true);
  assert.throws(() => inst.prepare(a), /Pick your own copy/);
  inst.setRom(a, copy);
  inst.prepare(a);
  const st = await done;
  assert.deepStrictEqual(runs, [['builder.exe', ['--prepare', '--game', copy, '--compiler']]]);
  assert.deepStrictEqual([st.needsPrep, st.added, added.length], [false, true, 1]);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('running a program: exit code, last line as the reason, cancel', async () => {
  const lines = [];
  const opts = { cwd: os.tmpdir(), timeout: 20000, onLine: l => lines.push(l) };
  const run = (code, signal) => R.runProgram(process.execPath, ['-e', code], Object.assign({ signal }, opts));
  await run("console.log('hello')", new AbortController().signal);
  assert.deepStrictEqual(lines, ['hello']);
  await assert.rejects(run("console.error('no disc'); process.exit(3)", new AbortController().signal), /Preparation failed: no disc/);
  const c = new AbortController();
  const p = run('setTimeout(() => {}, 15000)', c.signal);
  setTimeout(() => c.abort(), 300);
  await assert.rejects(p, { name: 'AbortError' });
});
