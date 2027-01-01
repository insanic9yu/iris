// Iris Apps (main/modules/apps/apps.js): reading the catalog, what it may name, install and remove with fake download and installer.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const A = require('../main/modules/apps/apps');

const SAMPLE = fs.readFileSync(path.join(__dirname, 'fixtures', 'apps-catalog.json'), 'utf8');
const BASE = 'https://raw.githubusercontent.com/insanic9yu/iris-apps/main/catalog.json';
const sample = () => JSON.parse(SAMPLE);
const withApp = patch => {
  const j = sample();
  Object.assign(j.apps[0], patch);
  return j;
};
const withInstaller = patch => {
  const j = sample();
  Object.assign(j.apps[0].installer, patch);
  return j;
};

test('reading the catalog: the sample entry, images relative to the catalog, duplicate ids only once', () => {
  const j = sample();
  j.apps.push(sample().apps[0]); // twice
  const cat = A.parseCatalog(j, BASE);
  assert.strictEqual(cat.version, 1);
  assert.strictEqual(cat.warning, '');
  assert.strictEqual(cat.apps.length, 1);
  assert.strictEqual(cat.skipped, 1);
  const a = cat.apps[0];
  assert.deepStrictEqual(
    [a.id, a.name, a.category, a.repo, a.version, a.color],
    ['vacuumtube', 'VacuumTube', 'video', 'shy1132/VacuumTube', '2.1.1', '#d92b2b']
  );
  assert.strictEqual(a.icon, 'https://raw.githubusercontent.com/insanic9yu/iris-apps/main/icons/vacuumtube.png');
  assert.deepStrictEqual(a.installer.type + '/' + a.installer.scope, 'nsis/user');
  assert.deepStrictEqual(a.exe, { root: 'LOCALAPPDATA', rel: 'Programs\\vacuumtube\\VacuumTube.exe' });
});

test('catalog: broken JSON, no apps field, unknown version, unknown category', () => {
  assert.throws(() => A.parseCatalog('{nope'), /could not be read/);
  assert.throws(() => A.parseCatalog({ apps: 3 }), /unknown format/);
  const j = sample();
  j.catalogVersion = 7;
  assert.match(A.parseCatalog(j, BASE).warning, /new format \(version 7\)/);
  assert.strictEqual(A.parseCatalog(withApp({ category: 'weird' }), BASE).apps[0].category, 'tools');
});

test('the catalog may only name an installer of the app’s own GitHub release, with a checksum', () => {
  const none = j => A.parseCatalog(j, BASE).apps.length === 0;
  assert.ok(none(withInstaller({ url: 'https://github.com/someone/else/releases/download/v1/VacuumTube-Setup.exe' })), 'other repository');
  assert.ok(none(withInstaller({ url: 'https://example.com/VacuumTube-Setup.exe' })), 'other host');
  assert.ok(none(withInstaller({ url: 'http://github.com/shy1132/VacuumTube/releases/download/v2.1.1/VacuumTube-Setup.exe' })), 'http');
  assert.ok(none(withInstaller({ url: 'https://github.com/shy1132/VacuumTube/releases/download/v2.1.1/setup.zip' })), 'not an .exe');
  assert.ok(none(withInstaller({ sha256: '' })), 'no checksum');
  assert.ok(none(withInstaller({ type: 'msi' })), 'unknown installer type');
  assert.ok(none(withInstaller({ scope: 'machine' })), 'for all users only with Inno Setup');
  assert.ok(!none(withInstaller({ type: 'inno', scope: 'machine' })));
  // the repository name is not case-sensitive on GitHub
  assert.ok(!none(withInstaller({ url: 'https://github.com/Shy1132/vacuumtube/releases/download/v2.1.1/VacuumTube-Setup.exe' })));
});

test('program path: only known roots, no way out of them', () => {
  assert.deepStrictEqual(A.parseExe('%ProgramFiles%\\Kodi\\kodi.exe'), { root: 'PROGRAMFILES', rel: 'Kodi\\kodi.exe' });
  assert.deepStrictEqual(A.parseExe('%PROGRAMFILES(X86)%/X/x.exe'), { root: 'PROGRAMFILES(X86)', rel: 'X\\x.exe' });
  for (const bad of [
    'C:\\Windows\\notepad.exe',
    '%WINDIR%\\notepad.exe',
    '%LOCALAPPDATA%\\..\\x.exe',
    '%LOCALAPPDATA%\\a\\\\x.exe',
    '%LOCALAPPDATA%\\x.bat',
    '%LOCALAPPDATA%\\C:x.exe',
    ''
  ])
    assert.strictEqual(A.parseExe(bad), null, bad);
  const p = A.exePath({ root: 'LOCALAPPDATA', rel: 'Programs\\x\\x.exe' });
  assert.ok(!process.env.LOCALAPPDATA || p === path.join(process.env.LOCALAPPDATA, 'Programs', 'x', 'x.exe'));
  assert.strictEqual(A.exePath({ root: 'NOPE', rel: 'x.exe' }), '');
});

test('catalog from a local file (to try it before publishing)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-apps-'));
  const f = path.join(dir, 'catalog.json');
  fs.writeFileSync(f, SAMPLE);
  const C = A.createCatalog({ dir: () => dir, url: f, fetch: () => assert.fail('no network for a local file') });
  const r = await C.get();
  assert.strictEqual(r.cat.apps.length, 1);
  assert.strictEqual(r.cat.apps[0].icon, ''); // relative images need the published catalog
  fs.rmSync(dir, { recursive: true, force: true });
});

// Installer with a fake download (writes the bytes) and a fake setup (creates the program and its uninstaller)
function rig(opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-apps-'));
  const bytes = Buffer.from('fake installer ' + (opts.tag || ''));
  const sha = crypto.createHash('sha256').update(bytes).digest('hex');
  const appDir = path.join(dir, 'Programs', 'vacuumtube');
  const exe = path.join(appDir, 'VacuumTube.exe');
  const app = A.parseCatalog(withInstaller({ sha256: opts.sha || sha, ...(opts.installer || {}) }), BASE).apps[0];
  const calls = { runs: [], elevated: [], added: [], removed: [], states: [] };
  const I = A.createInstaller({
    dir: () => dir,
    workDir: () => path.join(dir, 'app-setups'),
    emit: s => calls.states.push(s),
    freeBytes: () => 1e12,
    download: async x => {
      fs.mkdirSync(path.dirname(x.part), { recursive: true });
      fs.writeFileSync(x.part, bytes);
      x.onProgress({ got: bytes.length, total: bytes.length });
    },
    run: async (file, args) => {
      calls.runs.push([path.basename(file), args.join(' ')]);
      if (/setup\.exe$/.test(file)) {
        fs.mkdirSync(appDir, { recursive: true });
        fs.writeFileSync(exe, '');
        fs.writeFileSync(path.join(appDir, 'Uninstall VacuumTube.exe'), '');
      } else fs.rmSync(appDir, { recursive: true, force: true });
      return opts.code || 0;
    },
    runElevated: async (op, args) => {
      calls.elevated.push([op, args.length]);
      return { code: opts.elevatedCode || 0 };
    },
    addGame: g => calls.added.push(g) > 0,
    removeGame: e => calls.removed.push(e)
  });
  app.exe = { root: 'LOCALAPPDATA', rel: 'Programs\\vacuumtube\\VacuumTube.exe' };
  const env = process.env.LOCALAPPDATA;
  process.env.LOCALAPPDATA = dir;
  const done = () => {
    process.env.LOCALAPPDATA = env;
    fs.rmSync(dir, { recursive: true, force: true });
  };
  return { I, app, calls, exe, dir, done };
}
const settle = async (I, id) => {
  for (let i = 0; i < 200; i++) {
    const s = I.state(id);
    if (!/^(downloading|verifying|installing)$/.test(s.phase)) return s;
    await new Promise(r => setTimeout(r, 5));
  }
  throw new Error('install did not settle');
};

test('install: download, checksum, silent installer, into the library as an app; remove runs its uninstaller', async () => {
  const { I, app, calls, exe, dir, done } = rig();
  try {
    I.install(app);
    const s = await settle(I, 'vacuumtube');
    assert.strictEqual(s.phase, 'installed', JSON.stringify(calls.states.slice(-2)));
    assert.deepStrictEqual(calls.runs, [['setup.exe', '/S']]);
    assert.deepStrictEqual(calls.added, [{ name: 'VacuumTube', exe, dir: path.dirname(exe), store: 'App' }]);
    assert.ok(!fs.existsSync(path.join(dir, 'app-setups', 'vacuumtube')), 'the installer is deleted afterwards');
    assert.strictEqual(I.idForExe(exe), 'vacuumtube');
    assert.ok(!I.updateFor(app));
    assert.ok(I.updateFor(Object.assign({}, app, { version: '2.2.0' })));
    await I.uninstall('vacuumtube');
    assert.deepStrictEqual(calls.runs[1], ['Uninstall VacuumTube.exe', '/S']);
    assert.deepStrictEqual(calls.removed, [exe]);
    assert.strictEqual(I.state('vacuumtube').installed, false);
  } finally {
    done();
  }
});

test('wrong checksum: nothing is run; installer error and missing program are reported', async () => {
  let r = rig({ sha: 'a'.repeat(64) });
  try {
    r.I.install(r.app);
    const s = await settle(r.I, 'vacuumtube');
    assert.strictEqual(s.phase, 'error');
    assert.match(s.error, /checksum/);
    assert.deepStrictEqual(r.calls.runs, []);
  } finally {
    r.done();
  }
  r = rig({ code: 2 });
  try {
    r.I.install(r.app);
    assert.match((await settle(r.I, 'vacuumtube')).error, /stopped with code 2/);
    assert.deepStrictEqual(r.calls.added, []);
  } finally {
    r.done();
  }
});

test('for all users: the installer runs through iris-elevate.exe; a declined UAC prompt is a clear message', async () => {
  const r = rig({ installer: { type: 'inno', scope: 'machine' }, elevatedCode: 1223 });
  try {
    r.I.install(r.app);
    const s = await settle(r.I, 'vacuumtube');
    assert.deepStrictEqual(r.calls.elevated, [['setup', 7]]); // the setup job of iris-elevate takes 7 arguments
    assert.deepStrictEqual(r.calls.runs, []);
    assert.match(s.error, /admin rights declined/);
  } finally {
    r.done();
  }
});
