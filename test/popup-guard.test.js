const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const PG = require('../main/popup-guard');

test('without a running helper: arm reports it in the log and does not throw', () => {
  const logs = [];
  PG.create({ log: (...a) => logs.push(a.join(' ')) }).arm(['Game']);
  assert.deepStrictEqual(logs, ['popup guard: helper not running']);
});

test(
  'with the Rust helper: arm sends "popup <names>", messages land in the log, also after a restart of the helper',
  { timeout: 20000 },
  async () => {
    const G = require('../main/guide');
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-pg-helper-'));
    const got = path.join(dir, 'got.txt'),
      fake = path.join(dir, 'fake.js');
    // Replacement helper: remembers stdin; on "popup …" it reports a hidden window; on "front 99" it crashes
    fs.writeFileSync(
      fake,
      `const fs = require('fs');
    process.stdout.write('ready 0\\n');
    require('readline').createInterface({ input: process.stdin }).on('line', l => {
      fs.appendFileSync(${JSON.stringify(got)}, l + '\\n');
      if (l.startsWith('popup')) process.stdout.write('popup HID SDL_app 320x120 [Steam]\\n');
      if (l === 'front 99') process.exit(4);
    });`
    );
    const logs = [];
    const stopGuide = G.startGuideListener(() => {}, { helperPath: [process.execPath, fake], restartMs: 100, log() {} });
    const g = PG.create({ log: (...a) => logs.push(a.join(' ')) });
    try {
      await sleep(400);
      g.start();
      g.arm(['Arknights: Endfield', 'Evil\tX\nY', '']);
      await sleep(400);
      const sent = fs
        .readFileSync(got, 'utf8')
        .split('\n')
        .filter(l => l.startsWith('popup'));
      assert.deepStrictEqual(sent, ['popup Arknights: Endfield\tEvil X Y'], 'control characters in the name become spaces');
      assert.ok(logs.includes('steam window HID SDL_app 320x120 [Steam]'), logs.join(' | '));
      G.guideCommand('front 99'); // helper crashes and is restarted
      await sleep(800);
      logs.length = 0;
      g.arm(['New']);
      await sleep(400);
      assert.ok(logs.includes('steam window HID SDL_app 320x120 [Steam]'), 'new helper guards: ' + logs.join(' | '));
    } finally {
      g.stop();
      stopGuide();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
);
