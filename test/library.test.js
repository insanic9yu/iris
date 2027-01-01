// library.js: saving, backup (games.json.bak) and handling broken files
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

function freshLibrary(dir) {
  delete require.cache[require.resolve('../main/library')];
  const lib = require('../main/library');
  lib.init(dir);
  return lib;
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'iris-lib-'));

test('cleanFit stores only differences and limits values', () => {
  const { cleanFit } = freshLibrary(tmp());
  assert.deepStrictEqual(cleanFit({ grid: { z: 1, x: 50, y: 50 } }), {}); // default: store nothing
  assert.deepStrictEqual(cleanFit({ grid: { z: 9, x: -5, y: 140 } }), { grid: { z: 4, x: 0, y: 100 } }); // limited
  assert.deepStrictEqual(cleanFit(null), {});
});

test('customId is stable and independent of the case of the path', () => {
  const { customId } = freshLibrary(tmp());
  assert.strictEqual(customId('C:/Games/A.exe', []), customId('c:/games/a.exe', []));
  assert.notStrictEqual(customId('C:/Games/A.exe', []), customId('C:/Games/A.exe', ['-x']));
  assert.match(customId('C:/Games/A.exe', []), /^custom:[0-9a-f]{10}$/);
});

test('a second save creates games.json.bak', () => {
  const dir = tmp();
  const lib = freshLibrary(dir);
  lib.addCustom([{ name: 'A', exe: 'C:/x/a.exe' }]);
  assert.ok(!fs.existsSync(path.join(dir, 'games.json.bak'))); // the first time there was nothing to back up
  lib.markPlayed('custom:abc', 5);
  assert.ok(fs.existsSync(path.join(dir, 'games.json.bak')));
});

test('broken games.json: the backup is read, the broken file put aside', () => {
  const dir = tmp();
  let lib = freshLibrary(dir);
  const [added] = lib.addCustom([{ name: 'A', exe: 'C:/x/a.exe' }]);
  lib.markPlayed(added.id, 5); // .bak now contains the entry
  fs.writeFileSync(path.join(dir, 'games.json'), '{broken');
  lib = freshLibrary(dir);
  lib.hiddenCount(); // triggers load()
  assert.ok(
    fs.readdirSync(dir).some(f => f.startsWith('games.json.broken-')),
    'the broken file must be set aside'
  );
  // the entry is back from the backup: remove() finds it as an own program
  assert.strictEqual(lib.remove(added.id), 'removed');
});

test('both files broken: start with an empty state, nothing is overwritten', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'games.json'), 'broken again');
  fs.writeFileSync(path.join(dir, 'games.json.bak'), 'also broken');
  const lib = freshLibrary(dir);
  assert.strictEqual(lib.hiddenCount(), 0);
  assert.ok(fs.readdirSync(dir).some(f => f.startsWith('games.json.broken-')));
});

test('own games can have a source (e.g. FitGirl); an existing entry takes it over', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-lib-src-'));
  const lib = freshLibrary(dir);
  lib.addCustom([{ name: 'Moonlighter 2', exe: 'C:/Games/M2/Moonlighter 2.exe' }]);
  const again = lib.addCustom([{ name: 'Moonlighter 2', exe: 'C:/Games/M2/Moonlighter 2.exe', store: 'FitGirl' }]);
  assert.strictEqual(again.length, 0); // not doubled
  const [neu] = lib.addCustom([{ name: 'Other', exe: 'C:/Games/O/o.exe', store: 'FitGirl' }]);
  assert.strictEqual(neu.store, 'FitGirl');
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'games.json'), 'utf8')).custom;
  assert.deepStrictEqual(
    saved.map(c => c.store),
    ['FitGirl', 'FitGirl']
  );
  assert.strictEqual(lib.customIdByExe('c:/games/o/O.EXE'), neu.id); // for uninstalling from the Altstore
  assert.strictEqual(lib.customIdByExe('C:/nix.exe'), null);
});

test('removeCustomWhere: only matching own entries, returns their ids', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-lib-rm-'));
  const lib = freshLibrary(dir);
  const [a, b, c] = lib.addCustom([
    { name: 'RecompLauncher', exe: 'C:/R/RecompLauncher.exe', store: 'Recomp' },
    { name: 'Zelda', exe: 'C:/R/RecompLauncher.exe', args: ['--play', 'zelda'], store: 'Recomp' },
    { name: 'Other', exe: 'C:/o.exe' }
  ]);
  assert.notStrictEqual(a.id, b.id); // same .exe, other arguments = own entry
  const gone = lib.removeCustomWhere(x => x.store === 'Recomp' && x.args && x.args[0] === '--play');
  assert.deepStrictEqual(gone, [b.id]);
  const left = JSON.parse(fs.readFileSync(path.join(dir, 'games.json'), 'utf8')).custom.map(x => x.id);
  assert.deepStrictEqual(left, [a.id, c.id]);
  assert.deepStrictEqual(
    lib.removeCustomWhere(() => false),
    []
  );
});

test('find: own program with launch command from games.json, hidden and unknown IDs return null', async () => {
  const lib = freshLibrary(tmp());
  const [added] = lib.addCustom([{ name: 'A', exe: 'C:/x/a.exe', args: ['-w'] }]);
  const g = await lib.find(added.id);
  assert.strictEqual(g.exe, 'C:/x/a.exe');
  assert.deepStrictEqual(g.args, ['-w']);
  assert.strictEqual(g.name, 'A');
  assert.strictEqual(await lib.find('custom:0000000000'), null); // own program that does not exist: no scan, null
  assert.strictEqual(await lib.find(''), null);
  lib.remove(added.id);
  assert.strictEqual(await lib.find(added.id), null); // removed or hidden
});
