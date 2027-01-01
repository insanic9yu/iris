// Requests to the Rust helper (guide.helperRequest): process list, Steam flag, windows. Without the helper: null (callers treat it as empty).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const G = require('../main/guide');
const P = require('../main/processes');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const HELPER = G.helperPath();

test('without a running helper: null', async () => {
  assert.strictEqual(await G.helperRequest('ps'), null);
  assert.strictEqual(await G.helperRequest('steam 440'), null);
});

test(
  'real helper: process list with paths, Steam flag, windows',
  { skip: process.platform !== 'win32' || !HELPER, timeout: 20000 },
  async () => {
    const stop = G.startGuideListener(() => {}, { helperPath: HELPER, powershell: false, hwnd: '0', log() {} });
    try {
      await sleep(300);
      // invalid requests are not even sent
      assert.strictEqual(await G.helperRequest('steam ../x'), null);
      assert.strictEqual(await G.helperRequest('window kill 12'), null);
      assert.strictEqual(await G.helperRequest('ps; calc'), null);

      const t0 = Date.now();
      const list = await P.processList();
      const ms = Date.now() - t0;
      const me = list.find(p => p.pid === process.pid);
      assert.ok(list.length > 20, 'many processes (' + list.length + ')');
      assert.ok(me, 'own process included');
      assert.strictEqual(me.path.toLowerCase(), process.execPath.toLowerCase());
      assert.strictEqual(me.ppid, process.ppid);
      assert.ok(ms < 1500, 'fast (' + ms + ' ms)');
      // Search by folder (as for games): the helper itself lies in its folder
      const helper = list.find(p => p.ppid === process.pid && /^iris-helper\.exe$/i.test(p.name));
      assert.ok(helper, 'helper as a child of Iris');
      assert.ok(P.pidsByPath(list, path.dirname(HELPER), null, null).includes(helper.pid));

      assert.strictEqual(await P.steamAppRunning('4294967295'), false); // does not exist
      const w = await G.helperRequest('window min ' + process.pid); // the test process has no window
      assert.deepStrictEqual(w && w.value, '0');
    } finally {
      stop();
    }
    assert.strictEqual(await G.helperRequest('ps'), null, 'null again after quitting');
  }
);

test('helper ends during a request: answer null instead of hanging', { timeout: 20000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-fake-helper-'));
  const fake = path.join(dir, 'fake.js');
  // answers "ps <id>" with two lines; crashes on "steam"
  fs.writeFileSync(
    fake,
    `process.stdout.write('ready 0\\n');
    require('readline').createInterface({ input: process.stdin }).on('line', l => {
      const [w, id] = l.split(' ');
      if (w === 'ps') process.stdout.write('row ' + id + '\\t10\\t1\\ta.exe\\tC:\\\\Games\\\\a.exe\\nrow ' + id + '\\t11\\t10\\tb.exe\\t\\ndone ' + id + ' 2\\n');
      if (w === 'steam') process.exit(5);
    });`
  );
  const stop = G.startGuideListener(() => {}, { helperPath: [process.execPath, fake], powershell: false, log() {} });
  try {
    await sleep(400);
    const r = await G.helperRequest('ps');
    assert.deepStrictEqual(r, { rows: ['10\t1\ta.exe\tC:\\Games\\a.exe', '11\t10\tb.exe\t'], value: '2' });
    assert.deepStrictEqual(P.parseProcessList(r.rows.join('\n')), [
      { pid: 10, ppid: 1, name: 'a.exe', path: 'C:\\Games\\a.exe' },
      { pid: 11, ppid: 10, name: 'b.exe', path: '' }
    ]);
    const t0 = Date.now();
    assert.strictEqual(await G.helperRequest('steam 440'), null);
    assert.ok(Date.now() - t0 < 3000, 'does not wait the full 5 s');
  } finally {
    stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
