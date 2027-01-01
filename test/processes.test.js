const test = require('node:test');
const assert = require('node:assert');
const P = require('../main/processes');

const list = [
  { pid: 1, ppid: 0, name: 'init', path: '' },
  { pid: 10, ppid: 1, name: 'launcher.exe', path: 'C:\\Games\\X\\launcher.exe' },
  { pid: 11, ppid: 10, name: 'game.exe', path: 'C:\\Games\\X\\game.exe' },
  { pid: 12, ppid: 11, name: 'crash.exe', path: 'C:\\Games\\X\\bin\\crash.exe' },
  { pid: 13, ppid: 11, name: 'svchost.exe', path: 'C:\\Windows\\svchost.exe' },
  { pid: 20, ppid: 1, name: 'other.exe', path: 'C:\\Other\\other.exe' },
  { pid: process.pid, ppid: 1, name: 'iris', path: '' },
  { pid: 900, ppid: process.pid, name: 'child-of-iris', path: '' },
  { pid: 901, ppid: process.pid, name: 'direct-game', path: '' },
  { pid: 902, ppid: 901, name: 'direct-game-child', path: '' }
];

test('parseProcessList: Windows lines with tabs and ps lines', () => {
  const out = '4\t0\tSystem\t\r\n100\t4\tgame.exe\tC:\\G\\game.exe\r\nmuell\r\n  200  100 bash\n';
  assert.deepStrictEqual(P.parseProcessList(out), [
    { pid: 4, ppid: 0, name: 'System', path: '' },
    { pid: 100, ppid: 4, name: 'game.exe', path: 'C:\\G\\game.exe' },
    { pid: 200, ppid: 100, name: 'bash', path: '' }
  ]);
  assert.deepStrictEqual(P.parseProcessList(''), []);
});

test('closure: descendants without system processes', () => {
  const c = P.closure(list, [10], []);
  assert.deepStrictEqual(
    [...c].sort((a, b) => a - b),
    [10, 11, 12]
  ); // svchost (13) is protected
});

test('closure: never Iris itself or its children, except directly launched games (keep)', () => {
  assert.strictEqual(P.closure(list, [process.pid], []).size, 0);
  assert.strictEqual(P.closure(list, [900], []).size, 0);
  const c = P.closure(list, [901], [901]);
  assert.deepStrictEqual(
    [...c].sort((a, b) => a - b),
    [901, 902]
  );
});

test('closure: unknown and system processes (pid <= 4) are ignored', () => {
  assert.strictEqual(P.closure(list, [99999], []).size, 0);
  assert.strictEqual(P.closure([{ pid: 4, ppid: 0, name: 'x', path: '' }], [4], []).size, 0);
});

test('pidsByPath: by folder and fallback by name', { skip: process.platform !== 'win32' }, () => {
  assert.deepStrictEqual(
    P.pidsByPath(list, 'C:\\Games\\X\\').sort((a, b) => a - b),
    [10, 11, 12]
  );
  assert.deepStrictEqual(P.pidsByPath(list, 'C:\\Nope', 'OTHER.exe'), [20]);
  assert.deepStrictEqual(P.pidsByPath(list, ''), []);
});

test('PROTECTED matches system processes, not games', () => {
  assert.ok(P.PROTECTED.test('explorer.exe'));
  assert.ok(P.PROTECTED.test('SVCHOST.EXE'));
  assert.ok(!P.PROTECTED.test('game.exe'));
});

test('steamAppRunning: only digits as appid; an unknown app is "not running"', async () => {
  assert.strictEqual(await P.steamAppRunning('abc'), false);
  assert.strictEqual(await P.steamAppRunning('1 /f'), false);
  assert.strictEqual(await P.steamAppRunning('999999999'), false);
});

test('pidsByPath: game with administrator rights (no path) via the .exe names in the game folder', () => {
  const l = [
    { pid: 30, ppid: 1, name: 'Endfield.exe', path: '' }, // runs as admin: Windows gives no path
    { pid: 31, ppid: 1, name: 'Endfield.exe', path: 'C:\Elsewhere\Endfield.exe' }, // same name, but a readable path elsewhere
    { pid: 32, ppid: 1, name: 'svchost.exe', path: '' }, // system process, even if the name would match
    { pid: 33, ppid: 1, name: 'unrelated.exe', path: '' },
    { pid: 40, ppid: 1, name: 'services.exe', path: '' },
    { pid: 41, ppid: 40, name: 'ace-service64.exe', path: '' } // service from the game folder: stays
  ];
  const names = new Set(['endfield.exe', 'svchost.exe', 'ace-service64.exe']);
  assert.deepStrictEqual(P.pidsByPath(l, 'C:\Games\Endfield', null, names), [30]);
  assert.deepStrictEqual(P.pidsByPath(l, 'C:\Games\Endfield', null, new Set()), []);
  assert.deepStrictEqual(P.pidsByPath(l, 'C:\Games\Endfield'), []);
});

test('exeNamesIn: .exe files in the folder and in subfolders, lower case', () => {
  const fs = require('fs'),
    os = require('os'),
    path = require('path');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-exe-'));
  try {
    fs.mkdirSync(path.join(d, 'bin', 'x64'), { recursive: true });
    fs.writeFileSync(path.join(d, 'Game.EXE'), '');
    fs.writeFileSync(path.join(d, 'readme.txt'), '');
    fs.writeFileSync(path.join(d, 'bin', 'x64', 'Helper.exe'), '');
    assert.deepStrictEqual([...P.exeNamesIn(d)].sort(), ['game.exe', 'helper.exe']);
    assert.strictEqual(P.exeNamesIn(path.join(d, 'does-not-exist')).size, 0);
    assert.strictEqual(P.exeNamesIn('').size, 0);
  } finally {
    fs.rmSync(d, { recursive: true, force: true });
  }
});
