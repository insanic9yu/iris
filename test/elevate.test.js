// Really run iris-elevate.exe (Windows only, once built). EVERY call here sets IRIS_ELEVATE_NO_UAC=1:
// then the job runs with the rights of the test, without a UAC prompt (which nobody could confirm).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const R = require('../main/elevate');

const EXE = R.elevateExe();
const skip = process.platform !== 'win32' || !EXE;

function elevate(op, ...args) {
  return new Promise(resolve => {
    let err = '';
    const ch = spawn(EXE, [op].concat(args.map(R.hexArg)), {
      windowsHide: true,
      env: Object.assign({}, process.env, { IRIS_ELEVATE_NO_UAC: '1' })
    });
    ch.stderr.on('data', d => {
      err += d;
    });
    ch.on('close', code => resolve({ code, err }));
  });
}

test('refuses dangerous or broken jobs (9997) without doing anything', { skip, timeout: 20000 }, async () => {
  assert.strictEqual((await elevate('rm')).code, 9997);
  for (const dir of ['C:\\', 'C:\\Windows\\System32', 'C:\\Users', process.env.USERPROFILE, 'Games\\X']) {
    assert.strictEqual((await elevate('uninstall', dir, '')).code, 9997, dir);
  }
  assert.strictEqual((await elevate('uninstall', 'C:\\Games\\G', 'C:\\Games\\G\\evil.exe')).code, 9997);
  assert.strictEqual((await elevate('kill', '4')).code, 9997);
  assert.strictEqual((await elevate('layers', 'C:\\Games\\G\\g.exe', 'x" & calc')).code, 9997);
  assert.strictEqual((await elevate('setup', 'C:\\x\\setup.cmd', 'C:\\x', '', 'C:\\s', 'C:\\c', '', '', '')).code, 9997);
  const r = await new Promise(res => {
    const c = spawn(EXE, ['kill', '31;32'], { env: Object.assign({}, process.env, { IRIS_ELEVATE_NO_UAC: '1' }) });
    c.on('close', res);
  });
  assert.strictEqual(r, 9997, 'arguments must be hex');
});

test('kill: ends the processes', { skip, timeout: 20000 }, async () => {
  const victim = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  const gone = new Promise(r => victim.once('exit', r));
  assert.strictEqual((await elevate('kill', String(victim.pid))).code, 0);
  await gone;
});

test('uninstall: embedded script deletes the game folder (without an uninstaller)', { skip, timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-elev-game-'));
  fs.mkdirSync(path.join(dir, 'bin'));
  fs.writeFileSync(path.join(dir, 'bin', 'game.exe'), 'x');
  fs.writeFileSync(path.join(dir, 'savegame ä.txt'), 'x');
  const r = await elevate('uninstall', dir, '');
  assert.strictEqual(r.code, 0, r.err);
  assert.ok(!fs.existsSync(dir), 'folder gone');
});

test(
  'setup: embedded script starts the file, reports via the named pipe and passes the exit code through',
  { skip, timeout: 90000 },
  async () => {
    const run = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-elev-run-'));
    const name = 'iris-setup-' + require('crypto').randomBytes(16).toString('hex');
    const lines = [];
    const server = require('net').createServer(s => {
      let rest = '';
      s.setEncoding('utf8');
      s.on('error', () => {});
      s.on('data', d => {
        rest += d;
        const l = rest.split('\n');
        rest = l.pop();
        lines.push(...l.filter(Boolean));
      });
    });
    await new Promise(r => server.listen('\\\\.\\pipe\\' + name, r));
    // "Setup" = node.exe: with these arguments it ends with code 1 (cannot find the script "/SILENT")
    const r = await elevate('setup', process.execPath, run, '/SILENT /NORESTART', name, '', '', 'hide,mute');
    server.close();
    assert.strictEqual(r.code, 1, r.err);
    const st = JSON.parse(lines[lines.length - 1]);
    assert.strictEqual(st.done, true);
    assert.strictEqual(st.code, 1);
    assert.deepStrictEqual(fs.readdirSync(run), [], 'nothing written to the folder');
    fs.rmSync(run, { recursive: true, force: true });
  }
);

test('setup: a wrong pipe name is refused (9997)', { skip, timeout: 20000 }, async () => {
  for (const bad of ['\\\\.\\pipe\\evil', 'iris-setup-zz', 'C:\\x\\status.json']) {
    assert.strictEqual((await elevate('setup', process.execPath, os.tmpdir(), '', bad, '', '', '')).code, 9997, bad);
  }
});

test('layers: changes HKLM only with admin rights (without: access denied)', { skip, timeout: 20000 }, async () => {
  // Delete a value that does not exist: without admin rights 5 (denied), with admin rights 0 (nothing to do)
  const r = await elevate('layers', 'C:\\iris-test-does-not-exist\\x.exe', '');
  assert.ok(r.code === 5 || r.code === 0, String(r.code));
});
