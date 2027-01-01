// File manager (files.js): listing, copy/move without overwriting, cancel, recycle bin, protection of system folders
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const F = require('../main/files');

function setup(extra) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-files-'));
  const trashed = [],
    states = [];
  const files = F.create(
    Object.assign(
      {
        places: () => [['Downloads', base]],
        protect: () => ({ roots: [path.join(base, 'home')], trees: [path.join(base, 'win')] }),
        trash: async p => {
          trashed.push(p);
          fs.rmSync(p, { recursive: true, force: true });
        },
        emit: s => states.push(s)
      },
      extra || {}
    )
  );
  const w = (rel, data = 'x') => {
    const p = path.join(base, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, data);
    return p;
  };
  return { base, files, trashed, states, w };
}

test('list: folders first, then files; system files hidden; the top level shows places and drives', () => {
  const { base, files, w } = setup();
  w('b.txt');
  w('a.txt');
  w('Zfolder/x');
  w('desktop.ini');
  assert.deepStrictEqual(
    files.list(base).entries.map(e => e.name),
    ['Zfolder', 'a.txt', 'b.txt']
  );
  assert.strictEqual(files.list('').entries[0].name, 'Downloads');
  assert.throws(() => files.list(path.join(base, 'nope')), /can not be opened/);
});

test('copying never overwrites ("(2)"), folders with content; not into itself', async () => {
  const { base, files, w, states } = setup();
  w('src/Game/save.dat', 'one');
  w('src/note.txt', 'n');
  fs.mkdirSync(path.join(base, 'target'));
  files.paste('copy', [path.join(base, 'src', 'Game'), path.join(base, 'src', 'note.txt')], path.join(base, 'target'));
  await files.wait();
  files.paste('copy', [path.join(base, 'src', 'Game'), path.join(base, 'src', 'note.txt')], path.join(base, 'target'));
  await files.wait();
  assert.deepStrictEqual(fs.readdirSync(path.join(base, 'target')).sort(), ['Game', 'Game (2)', 'note (2).txt', 'note.txt']);
  assert.strictEqual(fs.readFileSync(path.join(base, 'target', 'Game (2)', 'save.dat'), 'utf8'), 'one');
  assert.strictEqual(states[states.length - 1].state, 'done');
  assert.throws(() => files.paste('copy', [path.join(base, 'src')], path.join(base, 'src', 'Game')), /into itself/);
});

test('moving: the source is gone; system folders cannot be moved, deleted or renamed', async () => {
  const { base, files, w, trashed } = setup();
  const f = w('a/f.txt');
  fs.mkdirSync(path.join(base, 'b'));
  w('win/sys.dll');
  fs.mkdirSync(path.join(base, 'home'));
  files.paste('cut', [f], path.join(base, 'b'));
  await files.wait();
  assert.ok(!fs.existsSync(f) && fs.existsSync(path.join(base, 'b', 'f.txt')));
  assert.throws(() => files.paste('cut', [path.join(base, 'win', 'sys.dll')], path.join(base, 'b')), /system folder/);
  await assert.rejects(files.remove([path.join(base, 'win', 'sys.dll')]), /system folder/);
  await assert.rejects(files.remove([path.join(base, 'home')]), /needed by Windows/);
  await assert.rejects(files.remove([path.parse(base).root]), /drive/);
  assert.throws(() => files.rename(path.join(base, 'home'), 'x'), /needed by Windows/);
  assert.throws(() => files.mkdir(path.join(base, 'win'), 'new'), /system folder/);
  await files.remove([path.join(base, 'b', 'f.txt')]);
  assert.deepStrictEqual(trashed, [path.join(base, 'b', 'f.txt')]);
});

test('rename and new folder: names are checked, nothing is overwritten', () => {
  const { base, files, w } = setup();
  const a = w('a.txt');
  w('b.txt');
  assert.throws(() => files.rename(a, 'b.txt'), /already something/);
  for (const bad of ['', '..', 'x/y', 'con', 'a:b', 'ends.']) assert.throws(() => files.rename(a, bad), /not allowed/);
  assert.strictEqual(files.rename(a, 'c.txt').path, path.join(base, 'c.txt'));
  assert.ok(files.mkdir(base, 'new').path.endsWith('new'));
  assert.throws(() => files.mkdir(base, 'new'), /already something/);
});

test('too little space is reported, half copies do not stay behind', async () => {
  const { base, files, w, states } = setup({ freeBytes: () => 1 });
  w('src/big.bin', 'x'.repeat(1000));
  fs.mkdirSync(path.join(base, 'target'));
  files.paste('copy', [path.join(base, 'src', 'big.bin')], path.join(base, 'target'));
  await files.wait();
  assert.strictEqual(states[states.length - 1].state, 'error');
  assert.match(states[states.length - 1].error, /Not enough space/);
  assert.deepStrictEqual(fs.readdirSync(path.join(base, 'target')), []);
});
