// store.js (texts, language), artwork.js (cover cache) and sysinfo.js (protecting important processes)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const store = require('../main/store');
const artwork = require('../main/artwork');
const sysinfo = require('../main/sysinfo');

// ---------- store.js ----------
test('store.clean removes ®, ™, © and double spaces', () => {
  assert.strictEqual(store.clean('Cyber®  Game™ ©'), 'Cyber Game');
  assert.strictEqual(store.clean(null), '');
});

test('store.setLocale picks language and country (with fallback to English/US)', () => {
  store.setLocale('de-DE');
  assert.deepStrictEqual(store.locale(), { lang: 'german', cc: 'DE' });
  store.setLocale('en-GB');
  assert.deepStrictEqual(store.locale(), { lang: 'english', cc: 'GB' });
  store.setLocale('xx-YY');
  assert.deepStrictEqual(store.locale(), { lang: 'english', cc: 'US' });
  store.setLocale('de'); // without a country: from the language
  assert.strictEqual(store.locale().cc, 'DE');
});

test('store.cover/header return the default image addresses', () => {
  assert.match(store.cover(730), /\/steam\/apps\/730\/library_600x900\.jpg$/);
  assert.match(store.header(730), /\/steam\/apps\/730\/header\.jpg$/);
});

// ---------- artwork.js ----------
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'iris-art-'));
const put = (dir, id, name, text = 'x') => {
  fs.mkdirSync(path.join(dir, id), { recursive: true });
  fs.writeFileSync(path.join(dir, id, name), text);
};

test('artwork.cached finds cover and banner (folder name from the ID, with version suffix)', () => {
  const dir = tmp();
  assert.deepStrictEqual(artwork.cached(dir, 'steam:1'), { grid: null, hero: null });
  put(dir, 'steam_1', 'grid.png');
  put(dir, 'steam_1', 'hero.jpg');
  const c = artwork.cached(dir, 'steam:1');
  assert.match(c.grid, /^file:.*grid\.png\?v=\d+$/);
  assert.match(c.hero, /^file:.*hero\.jpg\?v=\d+$/);
});

test('artwork.needsFetch: something missing, yes; last attempt failed (under 7 days), no; after that yes again', () => {
  const dir = tmp();
  assert.strictEqual(artwork.needsFetch(dir, 'steam:1'), true);
  put(dir, 'steam_1', 'grid.png');
  put(dir, 'steam_1', 'hero.png');
  assert.strictEqual(artwork.needsFetch(dir, 'steam:1'), false); // both there
  fs.rmSync(path.join(dir, 'steam_1', 'hero.png'));
  put(dir, 'steam_1', 'meta.json', JSON.stringify({ tried: Date.now() - 3600e3 }));
  assert.strictEqual(artwork.needsFetch(dir, 'steam:1'), false); // tried only an hour ago
  put(dir, 'steam_1', 'meta.json', JSON.stringify({ tried: Date.now() - 8 * 86400e3 }));
  assert.strictEqual(artwork.needsFetch(dir, 'steam:1'), true); // more than a week ago
});

test('artwork.applyLocal only accepts image files; reset and purge clean up', () => {
  const dir = tmp(),
    src = path.join(tmp(), 'image.png'),
    txt = path.join(tmp(), 'text.txt');
  fs.writeFileSync(src, 'png');
  fs.writeFileSync(txt, 'no image');
  assert.throws(() => artwork.applyLocal(dir, 'steam:1', 'grid', txt), /Not an image/);
  const c = artwork.applyLocal(dir, 'steam:1', 'grid', src);
  assert.ok(c.grid);
  put(dir, 'steam_1', 'meta.json', '{}');
  artwork.reset(dir, 'steam:1');
  assert.deepStrictEqual(artwork.cached(dir, 'steam:1'), { grid: null, hero: null });
  assert.ok(!fs.existsSync(path.join(dir, 'steam_1', 'meta.json')));
  artwork.purge(dir, 'steam:1');
  assert.ok(!fs.existsSync(path.join(dir, 'steam_1')));
});

// ---------- sysinfo.js ----------
test('sysinfo protects system processes, Explorer and Iris itself from being ended', () => {
  const { isProtected } = sysinfo._test;
  for (const n of ['explorer.exe', 'svchost.exe', 'csrss.exe', 'winlogon', 'System', 'dwm.exe', 'lsass.exe'])
    assert.strictEqual(isProtected(n), true, n);
  for (const n of ['iris.exe', 'Iris.exe', 'irius.exe', path.basename(process.execPath)]) assert.strictEqual(isProtected(n), true, n);
  for (const n of ['notepad.exe', 'steam.exe', 'game.exe']) assert.strictEqual(isProtected(n), false, n);
});
