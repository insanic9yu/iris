// programs.js: detect programs that qualify as a game (command lines, rating, main program in the folder)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { splitArgs, isLikely, makeKnown, isKnown, parseDesktop, bestExe } = require('../main/programs');

test('splitArgs splits at spaces and respects quotes', () => {
  assert.deepStrictEqual(splitArgs('a "b c" d'), ['a', 'b c', 'd']);
  assert.deepStrictEqual(splitArgs("-x 'y z'"), ['-x', 'y z']);
  assert.deepStrictEqual(splitArgs(''), []);
  assert.deepStrictEqual(splitArgs('   '), []);
  assert.deepStrictEqual(splitArgs('"" x'), ['', 'x']); // an empty argument in quotes is kept
});

test('isLikely: launchers never, game folders, menu and publisher yes', () => {
  assert.strictEqual(isLikely({ name: 'Steam', exe: 'C:/Program Files/Steam/steam.exe' }), false);
  assert.strictEqual(isLikely({ name: 'Epic Games Launcher', exe: 'C:/Games/epic.exe' }), false); // launcher name beats game folder
  assert.strictEqual(isLikely({ name: 'Foo', exe: 'D:/Games/Foo/foo.exe', dir: 'D:/Games/Foo' }), true);
  assert.strictEqual(isLikely({ name: 'Foo', exe: 'C:/x/foo.exe', menu: 'Games' }), true);
  assert.strictEqual(isLikely({ name: 'Foo', exe: 'C:/Tools/foo.exe', publisher: 'Ubisoft Entertainment' }), true);
  assert.strictEqual(isLikely({ name: 'Foo', exe: 'C:/Tools/foo.exe', likely: true }), true);
  assert.strictEqual(isLikely({ name: 'Notepad', exe: 'C:/Windows/notepad.exe' }), false);
});

test('isKnown detects existing games by program, name and folder', () => {
  const known = makeKnown([
    { id: 'steam:1', name: 'Alpha', exe: 'C:/Games/A/a.exe', dir: 'C:/Games/A' },
    { id: 'custom:1', name: 'Own', exe: 'C:/Own/o.exe', dir: 'C:/Own', custom: true }
  ]);
  assert.strictEqual(isKnown({ name: 'Other', exe: 'c:/games/a/a.exe' }, known), true); // same program, different spelling
  assert.strictEqual(isKnown({ name: 'ALPHA!', exe: 'D:/x.exe' }, known), true); // same name
  assert.strictEqual(isKnown({ name: 'Other', exe: 'C:/Games/A/sub/tool.exe' }, known), true); // lies in the folder of a known game
  assert.strictEqual(isKnown({ name: 'Other', exe: 'C:/Own/other.exe' }, known), false); // the folder of own programs does not count
  assert.strictEqual(isKnown({ name: 'New', exe: 'C:/New/n.exe' }, known), false);
});

test('parseDesktop only reads the section [Desktop Entry] and takes the unlocalized name', () => {
  const kv = parseDesktop(
    '# Comment\n[Desktop Entry]\nType=Application\nName=Foo\nName[de]=Fuu\nExec=foo %U\nTerminal=false\n\n[Desktop Action x]\nName=Bar\nExec=bar\n'
  );
  assert.strictEqual(kv.Name, 'Foo');
  assert.strictEqual(kv.Exec, 'foo %U');
  assert.strictEqual(kv.Type, 'Application');
  assert.strictEqual(kv['Name[de]'], 'Fuu');
});

function makeGameDir(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-prog-'));
  for (const [rel, kb] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), Buffer.alloc(kb * 1024));
  }
  return dir;
}

test('bestExe prefers the program with the name of the folder and skips setup/uninstall/helpers', () => {
  const dir = makeGameDir({
    'Foo.exe': 1000,
    'setup.exe': 5000,
    'unins000.exe': 3000,
    'helper.exe': 4000,
    'bin/engine.exe': 50000,
    'redist/vc.exe': 9000
  });
  assert.strictEqual(path.basename(bestExe(dir, 'Foo')), 'Foo.exe');
});

test('bestExe takes the largest program without a name match and finds nothing in empty folders', () => {
  const dir = makeGameDir({ 'a.exe': 1000, 'b.exe': 9000 });
  assert.strictEqual(path.basename(bestExe(dir, 'Zed')), 'b.exe');
  assert.strictEqual(bestExe(makeGameDir({ 'readme.txt': 1 }), 'Zed'), null);
});
