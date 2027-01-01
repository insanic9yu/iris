// Freeze/resume a game through the helper process from guide.js (Windows only, starts real processes)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const { spawn } = require('child_process');
const G = require('../main/guide');

const sleep = ms => new Promise(r => setTimeout(r, ms));

// Rust helper iris-helper.exe (once built)
const HELPER = G.helperPath();
async function freezeAndResume(opts, wait) {
  const stop = G.startGuideListener(() => {}, Object.assign({ hwnd: '0', log() {} }, opts));
  // Probe process: writes a line every 50 ms
  const child = spawn(process.execPath, ['-e', 'setInterval(() => process.stdout.write("t\\n"), 50)'], {
    stdio: ['ignore', 'pipe', 'ignore']
  });
  let ticks = 0;
  child.stdout.on('data', d => {
    ticks += String(d).split('\n').filter(Boolean).length;
  });
  try {
    await sleep(wait);
    assert.ok(ticks > 10, 'probe process running (' + ticks + ')');

    assert.ok(G.guideCommand('suspend ' + child.pid));
    await sleep(800); // command is read in ≤ 40 ms
    const frozen = ticks;
    await sleep(1000);
    assert.ok(ticks - frozen <= 1, 'probe process stopped (' + (ticks - frozen) + ' new lines)');

    G.guideCommand('resume');
    await sleep(1000);
    assert.ok(ticks - frozen > 8, 'probe process running again (' + (ticks - frozen) + ' new lines)');

    // a double "suspend" and system numbers (<= 4) do no harm; one "resume" is enough
    G.guideCommand('suspend ' + child.pid + ',' + child.pid + ',4');
    await sleep(600);
    G.guideCommand('suspend ' + child.pid);
    await sleep(600);
    const f2 = ticks;
    await sleep(800);
    assert.ok(ticks - f2 <= 1, 'stopped again');
    G.guideCommand('resume');
    await sleep(1000);
    assert.ok(ticks - f2 > 8, 'running again after a single resume (' + (ticks - f2) + ')');
    assert.strictEqual(G.guideCommand('suspend 1;calc'), false, 'unknown commands are dropped');
  } finally {
    child.kill();
    stop();
  }
}

test('Rust helper: freezes a process and resumes it', { skip: process.platform !== 'win32' || !HELPER, timeout: 60000 }, () =>
  freezeAndResume({ helperPath: HELPER }, 1500)
);

test(
  'Rust helper: when stdin ends (Iris gone), it resumes frozen processes and exits',
  { skip: process.platform !== 'win32' || !HELPER, timeout: 30000 },
  async () => {
    const helper = spawn(HELPER, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    const victim = spawn(process.execPath, ['-e', 'setInterval(() => process.stdout.write("t\\n"), 50)'], {
      stdio: ['ignore', 'pipe', 'ignore']
    });
    let ticks = 0;
    victim.stdout.on('data', d => {
      ticks += String(d).split('\n').filter(Boolean).length;
    });
    try {
      const ready = await new Promise(r => helper.stdout.once('data', d => r(String(d))));
      assert.match(ready, /^ready /);
      helper.stdin.write('suspend ' + victim.pid + '\n');
      await sleep(600);
      const t0 = ticks;
      await sleep(800);
      assert.ok(ticks - t0 <= 1, 'frozen');
      const exited = new Promise(r => helper.once('exit', r));
      helper.stdin.end(); // like a crash of Iris: the pipe closes
      await exited;
      const t1 = ticks;
      await sleep(1000);
      assert.ok(ticks - t1 > 8, 'resumed (' + (ticks - t1) + ' new lines)');
    } finally {
      victim.kill();
      helper.kill();
    }
  }
);

test(
  'protocol with a replacement helper: commands via stdin (overlay mode first), output becomes guide events; after a crash it restarts',
  { timeout: 20000 },
  async () => {
    const os = require('os');
    const path = require('path');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-fake-helper-'));
    const got = path.join(dir, 'got.txt');
    const fake = path.join(dir, 'fake.js');
    // writes every line from stdin to got.txt; reports, then two guide events; on "front 99" it crashes, answers "ps"
    fs.writeFileSync(
      fake,
      `const fs = require('fs');
    process.stdout.write('ready 0\\nguide 123\\n');
    setTimeout(() => process.stdout.write('guidelong 77\\nguidelongup\\n'), 100);
    require('readline').createInterface({ input: process.stdin }).on('line', l => { fs.appendFileSync(${JSON.stringify(got)}, l + '\\n'); if (l === 'front 99') process.exit(3); const m = l.match(/^ps (\\d+)$/); if (m) process.stdout.write('row ' + m[1] + '\\t7\\t1\\tx.exe\\t\\ndone ' + m[1] + '\\n'); });`
    );
    G.guideCommand('mode 1'); // before the start: waits and is sent first
    G.guideCommand('unfreeze 4321');
    const ev = [],
      logs = [];
    const stop = G.startGuideListener(fg => ev.push('guide ' + fg), {
      helperPath: [process.execPath, fake],
      restartMs: 200,
      log: (...a) => logs.push(a.join(' ')),
      onLong: fg => ev.push('long ' + fg),
      onLongEnd: () => ev.push('longup')
    });
    try {
      await sleep(600);
      G.guideCommand('front 555');
      G.guideCommand('front 0'); // invalid: is not sent
      await sleep(400);
      assert.deepStrictEqual(ev, ['guide 123', 'long 77', 'longup']);
      assert.deepStrictEqual(fs.readFileSync(got, 'utf8').trim().split('\n'), ['mode 1', 'unfreeze 4321', 'front 555']);
      G.guideCommand('front 99'); // replacement helper crashes
      await sleep(50);
      const answer = G.helperRequest('ps'); // waits for the restart instead of returning empty right away
      await sleep(800);
      assert.ok(
        logs.some(l => /stopped unexpectedly \(3\), restarting/.test(l)),
        'the crash is reported'
      );
      assert.deepStrictEqual((await answer).rows, ['7\t1\tx.exe\t'], 'a request during the restart is answered');
      const lines = fs.readFileSync(got, 'utf8').trim().split('\n');
      assert.strictEqual(lines[lines.indexOf('front 99') + 1], 'mode 1', 'the new helper gets overlay mode again');
    } finally {
      stop();
      G.guideCommand('mode 0');
    }
  }
);
