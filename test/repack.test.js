// Unpack repacks and install them silently (repack.js). tar.exe and the setup with admin rights are replaced.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const R = require('../main/modules/altstore/repack');
const K = require('../main/install-kit'); // shared helpers (unpacking, names, game .exe)
// Scripts that iris-elevate.exe embeds at build time (Windows PowerShell 5.1 reads them without BOM: ASCII only)
const script = n => fs.readFileSync(path.join(__dirname, '..', 'helper', 'ps', n), 'utf8').replace(/\r\n/g, '\n');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'iris-rp-'));
const touch = (p, size = 1) => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, Buffer.alloc(size));
};
const until = async (fn, ms = 3000) => {
  const t = Date.now();
  while (!fn()) {
    if (Date.now() - t > ms) throw new Error('timeout');
    await new Promise(r => setTimeout(r, 10));
  }
};

// A repack as it comes from the TorBox ZIP
const REPACK = 'Moonlighter 2 - The Endless Vault [FitGirl Repack]';
const fakeExtract = async (zip, dest) => {
  for (const f of ['setup.exe', 'fg-01.bin', 'fg-optional-bonus-content.bin', 'MD5/fitgirl-bins.md5'])
    touch(path.join(dest, REPACK, f), 10);
};

function mk(o = {}) {
  const base = tmp();
  const dl = path.join(base, 'Downloads', 'Iris');
  const zip = path.join(dl, REPACK + '.zip');
  touch(zip, 100);
  const calls = { elevate: [], added: [], emitted: [], done: [] };
  const rp = R.create({
    dir: path.join(base, 'user'),
    gamesDir: () => path.join(base, 'Games'),
    log() {},
    emit: s => calls.emitted.push(s),
    addGame: g => calls.added.push(g),
    done: s => calls.done.push(s),
    extract: o.extract || fakeExtract,
    elevate: async (file, cwd, args) => {
      calls.elevate.push({ file, cwd, args });
      if (o.code) {
        const m = /\/LOG="([^"]+)"/.exec(args);
        if (o.logText) fs.writeFileSync(m[1], o.logText);
        return { code: o.code, err: '' };
      }
      const dir = /\/DIR="([^"]+)"/.exec(args)[1];
      touch(path.join(dir, 'Moonlighter 2.exe'), 5e6);
      touch(path.join(dir, 'UnityCrashHandler64.exe'), 9e6);
      touch(path.join(dir, 'unins000.exe'));
      touch(path.join(dir, '_Redist', 'dxwebsetup.exe'));
      return { code: 0, err: '' };
    }
  });
  return { rp, base, zip, calls };
}

test('names: "[FitGirl Repack]" and special characters are removed', () => {
  assert.strictEqual(K.cleanName(REPACK + '.zip'), 'Moonlighter 2 - The Endless Vault');
  assert.strictEqual(K.cleanName('A: B / C? (FitGirl Repack)'), 'A B C');
  assert.ok(!/[\\/:*?"<>|]/.test(K.cleanName('..\\..\\x"y')));
});

test('setup search: setup-FIXED.exe takes precedence, the shallowest level wins', () => {
  const d = tmp();
  touch(path.join(d, 'r', 'setup.exe'));
  touch(path.join(d, 'r', 'setup-FIXED.exe'));
  touch(path.join(d, 'r', 'deep', 'x', 'setup.exe'));
  assert.strictEqual(path.basename(R.findSetup(d)), 'setup-FIXED.exe');
  assert.strictEqual(R.findSetup(path.join(d, 'empty')), null);
});

test('game .exe: helper programs are skipped, the name counts', () => {
  const d = tmp();
  touch(path.join(d, 'UnityCrashHandler64.exe'), 9e6);
  touch(path.join(d, 'unins000.exe'));
  touch(path.join(d, '_Redist', 'dxwebsetup.exe'));
  touch(path.join(d, 'Launcher.exe'), 1e6);
  touch(path.join(d, 'Moonlighter 2.exe'), 5e6);
  assert.strictEqual(path.basename(K.findGameExe(d, 'Moonlighter 2 - The Endless Vault')), 'Moonlighter 2.exe');
});

test('Inno log: the suppressed message is found', () => {
  const f = path.join(tmp(), 'x.log');
  fs.writeFileSync(
    f,
    '2026-12-01 02:36:45.710   Defaulting to OK for suppressed message box (OK):\n                          The drive or UNC share you selected does not exist or is not accessible. Please select another.\n2026-12-01 02:36:45.710   Failed to proceed\n'
  );
  assert.match(R.logMessage(f), /^The drive or UNC share/);
});

test('flow: unpack → delete ZIP → install silently → into the library', async () => {
  const { rp, base, zip, calls } = mk();
  rp.start('torrent:7', { zip, title: 'Moonlighter 2: The Endless Vault, v1.0 + Bonus' });
  await until(() => calls.done.length);
  const st = rp.state('torrent:7');
  assert.strictEqual(st.phase, 'installed', st.error);
  assert.strictEqual(st.name, 'Moonlighter 2 - The Endless Vault'); // from the repack folder, not from the Altstore title
  assert.ok(!fs.existsSync(zip), 'ZIP was deleted');
  const e = calls.elevate[0];
  assert.strictEqual(path.basename(e.file), 'setup.exe');
  assert.strictEqual(e.cwd, path.dirname(e.file)); // working folder = folder with the .bin files
  assert.match(e.args, /^\/SILENT \/SUPPRESSMSGBOXES \/NORESTART \/DIR="/);
  assert.ok(e.args.includes('/DIR="' + path.join(base, 'Games', 'Moonlighter 2 - The Endless Vault') + '"'));
  assert.ok(e.args.includes('/COMPONENTS=""')); // without DirectX/VC++
  assert.strictEqual(calls.added.length, 1);
  assert.strictEqual(path.basename(calls.added[0].exe), 'Moonlighter 2.exe');
  assert.strictEqual(calls.added[0].store, 'FitGirl'); // source for the store filter of the library
  assert.deepStrictEqual(
    rp.games().map(g => g.store),
    ['FitGirl']
  );
  assert.deepStrictEqual([...new Set(calls.emitted.map(s => s.phase))], ['queued', 'extracting', 'installing', 'installed']);
});

test('error: exit code and message from the log; a new attempt uses the unpacked folder, with DirectX', async () => {
  const log = '2026-12-01 02:36:45.710   Defaulting to OK for suppressed message box (OK):\n   Not enough disk space.\n';
  let extracts = 0;
  const { rp, zip, calls } = mk({
    code: 4,
    logText: log,
    extract: async (z, d) => {
      extracts++;
      return fakeExtract(z, d);
    }
  });
  rp.start('torrent:8', { zip, title: 'X' });
  await until(() => calls.done.length);
  const st = rp.state('torrent:8');
  assert.strictEqual(st.phase, 'error');
  assert.match(st.error, /failed while installing: Not enough disk space/);
  // second attempt: the ZIP is gone, the unpacked folder is enough
  assert.ok(!fs.existsSync(zip));
  rp.start('torrent:8', { zip: null, redist: true });
  await until(() => calls.done.length === 2);
  assert.strictEqual(calls.elevate.length, 2);
  assert.ok(!calls.elevate[1].args.includes('/COMPONENTS')); // this time with DirectX/VC++
  assert.strictEqual(extracts, 1); // unpacked only the first time
});

test('UAC declined and a broken archive give understandable errors', async () => {
  const a = mk({ code: 1223 });
  a.rp.start('torrent:9', { zip: a.zip });
  await until(() => a.calls.done.length);
  assert.match(a.rp.state('torrent:9').error, /Admin rights were declined/);

  const b = mk({
    extract: async () => {
      throw new Error('Unpacking failed: truncated');
    }
  });
  b.rp.start('torrent:10', { zip: b.zip });
  await until(() => b.calls.done.length);
  assert.match(b.rp.state('torrent:10').error, /truncated/);
  assert.ok(fs.existsSync(b.zip), 'the ZIP stays on an error');
});

test('only one job at a time; a restart of Iris in the middle of a job becomes an error', async () => {
  const { rp, base, zip, calls } = mk();
  const zip2 = zip.replace('.zip', ' 2.zip');
  fs.copyFileSync(zip, zip2);
  let running = 0,
    max = 0;
  const slow = R.create({
    dir: path.join(base, 'user2'),
    gamesDir: () => path.join(base, 'G'),
    log() {},
    extract: fakeExtract,
    elevate: async () => {
      running++;
      max = Math.max(max, running);
      await new Promise(r => setTimeout(r, 30));
      running--;
      return { code: 0 };
    },
    done: s => calls.done.push(s)
  });
  slow.start('torrent:1', { zip });
  assert.deepStrictEqual(slow.start('torrent:1', { zip }), { ok: true, already: true });
  slow.start('torrent:2', { zip: zip2 });
  await until(() => calls.done.length === 2);
  assert.strictEqual(max, 1);

  // State "installing" on disk → "error" after a restart
  const ud = path.join(base, 'user3');
  fs.mkdirSync(ud, { recursive: true });
  fs.writeFileSync(path.join(ud, 'repacks.json'), JSON.stringify({ jobs: { 'torrent:3': { phase: 'installing', name: 'X' } } }));
  const again = R.create({ dir: ud, gamesDir: () => base, log() {} });
  assert.strictEqual(again.state('torrent:3').phase, 'error');
  assert.ok(rp);
});

test('without files there is a clear message, non-ZIPs are refused', () => {
  const { rp, base } = mk();
  assert.throws(() => rp.start('torrent:11', { zip: path.join(base, 'missing.zip') }), /files are gone/);
  const iso = path.join(base, 'x.iso');
  touch(iso);
  assert.throws(() => rp.start('torrent:12', { zip: iso }), /Only ZIP/);
});

// Simulated helper: connects to Iris' named pipe like setup.ps1
const pipeClient = name =>
  new Promise((resolve, reject) => {
    const c = require('net').connect('\\\\.\\pipe\\' + name, () => resolve(c));
    c.once('error', reject);
  });

test(
  'progress comes into the job via the named pipe; cancel sends "cancel" over the pipe',
  { skip: process.platform !== 'win32' },
  async () => {
    const base = tmp();
    const zip = path.join(base, 'dl', REPACK + '.zip');
    touch(zip, 100);
    const seen = [];
    let opts = null;
    const rp = R.create({
      dir: path.join(base, 'user'),
      gamesDir: () => path.join(base, 'G'),
      log() {},
      emit: s => {
        if (s.phase === 'installing') seen.push(s.p);
      },
      extract: fakeExtract,
      elevate: async (file, cwd, args, o) => {
        opts = o;
        assert.strictEqual(o.finish, true);
        assert.match(o.firewall, /G[\\/]Moonlighter 2 - The Endless Vault$/); // rules for the game folder
        assert.match(o.log, /\.log$/);
        assert.match(o.pipe, /^iris-setup-[0-9a-f]{32}$/);
        const c = await pipeClient(o.pipe);
        // a second client is refused (only the helper)
        const other = await pipeClient(o.pipe).catch(() => null);
        if (other) await new Promise(r => other.once('close', r));
        // as in reality: the second bar stands still almost full, the first rises (pickBar takes the moving one); lines may arrive split
        c.write(JSON.stringify({ p: 0.9, bars: [0, 0.9], hidden: 1, muted: 1 }) + '\n' + '{"p":0.9,"bars":[0.2');
        setTimeout(() => c.write('5,0.9],"hidden":1,"muted":1}\nno json\n'), 300);
        const got = await new Promise(r => c.once('data', d => r(String(d)))); // waits for "cancel"
        c.end();
        return { code: got.trim() === 'cancel' ? 5 : 0 };
      }
    });
    rp.start('torrent:20', { zip });
    await until(() => seen.includes(0.25));
    assert.strictEqual(seen[0], -1); // first "unknown" (UAC prompt)
    assert.strictEqual(opts.hide, true);
    assert.strictEqual(opts.mute, true);
    rp.cancel('torrent:20');
    await until(() => rp.state('torrent:20').phase === 'error');
    assert.match(rp.state('torrent:20').error, /canceled/);
    assert.throws(() => rp.cancel('torrent:20'), /Nothing is being installed/);
    assert.ok(!fs.existsSync(path.join(base, 'user', 'setup-run')), 'no status files anymore');
  }
);

test('cancel during the UAC prompt: "cancel" comes as soon as the helper connects', { skip: process.platform !== 'win32' }, async () => {
  const base = tmp();
  const zip = path.join(base, 'dl', REPACK + '.zip');
  touch(zip, 100);
  let asked;
  const uac = new Promise(r => {
    asked = r;
  });
  let release;
  const gate = new Promise(r => {
    release = r;
  });
  const rp = R.create({
    dir: path.join(base, 'user'),
    gamesDir: () => path.join(base, 'G'),
    log() {},
    extract: fakeExtract,
    elevate: async (file, cwd, args, o) => {
      asked();
      await gate; // "UAC prompt" open, no connection yet
      const c = await pipeClient(o.pipe);
      const got = await new Promise(r => c.once('data', d => r(String(d))));
      c.end();
      return { code: got.trim() === 'cancel' ? 5 : 0 };
    }
  });
  rp.start('torrent:21', { zip });
  await uac;
  rp.cancel('torrent:21');
  release();
  await until(() => rp.state('torrent:21').phase === 'error');
  assert.match(rp.state('torrent:21').error, /canceled/);
});

test('helper script: pure ASCII, here-string closed correctly, exit codes passed through', () => {
  const s = script('setup.ps1');
  assert.ok(!/[^\x00-\x7f]/.test(s));
  assert.ok(/@'\n/.test(s) && /\n'@\n/.test(s));
  assert.match(s, /exit \$p\.ExitCode/);
  assert.match(s, /exit 5/);
  assert.match(s, /exit 9998/);
  assert.match(s, /Hide\(\$inno\)/); // only hides setup.tmp, not QuickSFV & co.
  assert.match(s, /Bars\(\$inno\)/);
  assert.match(s, /\$pv = \$bars\[1\]/);
  assert.match(s, /Named\(\$tree, 'quicksfv\.exe'\)/); // shortcut at the end
  assert.match(s, /Installation process succeeded/); // only after a successful install
  assert.match(s, /early = \$true[^\n]*\n\s*exit 0/);
  assert.match(s, /Action Allow -Profile Private, Domain/); // firewall: allow private …
  assert.match(s, /Action Block -Profile Public/); // … block public
  assert.match(s, /ExitCode -eq 0 -and \$j\.firewall/); // only after a successful install
  assert.match(s, /Remove-RunAsAdmin \$j\.firewall/); // remove "Run as administrator"
  assert.match(s, /OpenSubKey\('Software\\Microsoft\\Windows NT\\CurrentVersion\\AppCompatFlags\\Layers'/); // FitGirl: second bar = unpacking
  assert.strictEqual(R.sourceOf(REPACK), 'FitGirl');
  assert.strictEqual(R.sourceOf('Some Game'), 'Altstore');
});

test('uninstalling: uninstaller with admin rights, the game disappears from the library; only below the games folder', async () => {
  const { rp, base, zip, calls } = mk();
  const removed = [],
    runs = [];
  // same job, but with dummies for uninstalling
  const rp2 = R.create({
    dir: path.join(base, 'user'),
    gamesDir: () => path.join(base, 'Games'),
    log() {},
    removeGame: exe => removed.push(exe),
    done: s => calls.done.push(s),
    uninstallRun: async o => {
      runs.push(o);
      fs.rmSync(o.dir, { recursive: true, force: true });
      return { code: 0 };
    }
  });
  rp.start('torrent:30', { zip });
  await until(() => calls.done.length === 1);
  const target = rp.state('torrent:30').target;
  touch(path.join(target, 'unins000.exe'));
  const exe = rp.games()[0].exe;
  assert.strictEqual(rp2.keyForExe(exe.toUpperCase()), 'torrent:30'); // case does not matter (Windows)
  rp2.uninstall('torrent:30');
  assert.strictEqual(rp2.state('torrent:30').phase, 'uninstalling');
  await until(() => calls.done.length === 2);
  const st = rp2.state('torrent:30');
  assert.strictEqual(st.phase, 'uninstalled');
  assert.strictEqual(st.op, 'uninstall');
  assert.strictEqual(path.basename(runs[0].uninstaller), 'unins000.exe');
  assert.deepStrictEqual(removed, [exe]);
  assert.ok(!fs.existsSync(target));
  assert.deepStrictEqual(rp2.games(), []);
  assert.throws(() => rp2.uninstall('torrent:30'), /not installed through Iris/);

  // A target folder outside the games folder is never touched
  const ud = path.join(base, 'user4');
  fs.mkdirSync(ud, { recursive: true });
  fs.writeFileSync(
    path.join(ud, 'repacks.json'),
    JSON.stringify({ jobs: { 'torrent:31': { phase: 'installed', name: 'X', target: base, exe: path.join(base, 'x.exe') } } })
  );
  const rp3 = R.create({
    dir: ud,
    gamesDir: () => path.join(base, 'Games'),
    log() {},
    uninstallRun: async () => {
      throw new Error('must not be running');
    }
  });
  assert.throws(() => rp3.uninstall('torrent:31'), /not inside the games folder/);
});

test('uninstall declined: the game stays installed, with a message', async () => {
  const base = tmp();
  const ud = path.join(base, 'u');
  const target = path.join(base, 'Games', 'X');
  touch(path.join(target, 'x.exe'));
  fs.mkdirSync(ud, { recursive: true });
  fs.writeFileSync(
    path.join(ud, 'repacks.json'),
    JSON.stringify({ jobs: { 'torrent:40': { phase: 'installed', name: 'X', target, exe: path.join(target, 'x.exe') } } })
  );
  const done = [];
  const rp = R.create({
    dir: ud,
    gamesDir: () => path.join(base, 'Games'),
    log() {},
    done: s => done.push(s),
    uninstallRun: async () => ({ code: 1223 })
  });
  rp.uninstall('torrent:40');
  await until(() => done.length);
  assert.strictEqual(rp.state('torrent:40').phase, 'installed');
  assert.match(rp.state('torrent:40').error, /declined/);
  assert.ok(fs.existsSync(target));
});

test('download folder cleared: jobs forget the ZIP and unpacked folder in it', () => {
  const base = tmp();
  const dl = path.join(base, 'Downloads', 'Iris');
  const ud = path.join(base, 'u');
  fs.mkdirSync(ud, { recursive: true });
  fs.writeFileSync(
    path.join(ud, 'repacks.json'),
    JSON.stringify({
      jobs: {
        'torrent:50': { phase: 'error', name: 'A', zip: path.join(dl, 'a.zip'), repack: path.join(dl, 'a'), extracted: true },
        'torrent:51': { phase: 'installed', name: 'B', zip: '', repack: path.join(base, 'elsewhere'), extracted: true }
      }
    })
  );
  const rp = R.create({ dir: ud, gamesDir: () => base, log() {} });
  assert.strictEqual(rp.forgetFiles(dl), 1);
  const j = JSON.parse(fs.readFileSync(path.join(ud, 'repacks.json'), 'utf8')).jobs;
  assert.deepStrictEqual([j['torrent:50'].zip, j['torrent:50'].repack, j['torrent:50'].extracted], ['', '', false]);
  assert.strictEqual(j['torrent:51'].repack, path.join(base, 'elsewhere'));
  assert.throws(() => rp.start('torrent:50', {}), /files are gone/);
  assert.strictEqual(rp.busy(), false);
});

test('uninstall helper: pure ASCII, waits for the uninstaller to disappear, removes firewall rules', () => {
  const s = script('uninstall.ps1');
  assert.ok(!/[^\x00-\x7f]/.test(s));
  assert.match(s, /\/VERYSILENT \/SUPPRESSMSGBOXES \/NORESTART/);
  assert.match(s, /while \(\[System\.IO\.File\]::Exists\(\$un\)/);
  assert.match(s, /Remove-NetFirewallRule -Name \('Iris-' \+ \$h \+ '-allow'\)/);
  assert.match(s, /Remove-Item -LiteralPath \$dir -Recurse -Force/);
});

test('setup progress: the almost full, frozen bar (FitGirl) does not count; the real one rises, the display never goes backwards', () => {
  const { pickBar } = require('../main/modules/altstore/repack');
  const t = {};
  // Values as in the real log (SILENT HILL f): bar 1 is at 99.8 % from the first second and never moves
  assert.strictEqual(pickBar(t, []), -1); // no bars yet: unknown
  assert.strictEqual(pickBar(t, [0, 0.9978, 0, 0]), 0); // bars there, but none moving: 0 %
  assert.strictEqual(pickBar(t, [0.09, 0.9978, 0, 0]), 0.09);
  assert.strictEqual(pickBar(t, [0.35, 0.9978, 0, 0]), 0.35);
  assert.strictEqual(pickBar(t, [0.34, 0.9978, 0, 0]), 0.35); // small step back: the display stays
  // a second bar per file (keeps jumping back to 0) does not push out the total progress
  const u = {};
  pickBar(u, [0, 0.99, 0]);
  pickBar(u, [0.2, 0.99, 0.9]);
  pickBar(u, [0.3, 0.99, 0.1]);
  pickBar(u, [0.4, 0.99, 0.8]);
  assert.strictEqual(pickBar(u, [0.5, 0.99, 0.2]), 0.5);
});

test(
  'unpacking into a folder with Japanese characters (tar.exe cannot do that): via a temp folder',
  { skip: process.platform !== 'win32' },
  async () => {
    const { extractArchive } = require('../main/install-kit');
    const { execFileSync } = require('child_process');
    const base = tmp();
    const src = path.join(base, 'src');
    fs.mkdirSync(path.join(src, 'Game'), { recursive: true });
    fs.writeFileSync(path.join(src, 'Game', 'start.exe'), 'x');
    const zip = path.join(base, 'a.zip');
    execFileSync(path.join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-a', '-cf', zip, '-C', src, 'Game']);
    const dest = path.join(base, 'サイハテ (Saihate Station)');
    await extractArchive(zip, dest);
    assert.ok(fs.existsSync(path.join(dest, 'Game', 'start.exe')));
    assert.deepStrictEqual(
      fs.readdirSync(base).filter(n => n.startsWith('.iris-x-')),
      []
    );
  }
);

test('install recipes: FitGirl as a recipe, all others as before; the check refuses nonsense', () => {
  const I = require('../main/modules/altstore/installers');
  assert.deepStrictEqual(I.SETUP_NAMES, ['setup-fixed.exe', 'setup-fixed-ost.exe', 'setup.exe']); // precedence as formerly hard-coded in repack.js
  assert.strictEqual(I.recipeFor('Moonlighter 2 [FitGirl Repack]').id, 'fitgirl');
  assert.strictEqual(I.recipeFor('Some Game-DODI').id, 'inno');
  assert.strictEqual(I.recipeFor('').source, 'Altstore');
  const fg = I.recipeFor('x fitgirl');
  assert.ok(fg.nameFromFolder && fg.finish && fg.source === 'FitGirl');
  assert.strictEqual(I.DEFAULT.finish, true); // as before for every setup
  // Source markers: only with the recipes "(FitGirl)" without "Repack" is dropped
  assert.strictEqual(K.cleanName('Game (FitGirl)'), 'Game (FitGirl)');
  assert.strictEqual(K.cleanName('Game (FitGirl)', I.NAME_TAGS), 'Game');
  const ok = {
    id: 'x',
    source: 'X',
    match: /x/i,
    type: 'inno',
    setupNames: ['setup.exe'],
    nameTags: [],
    nameFromFolder: false,
    finish: false
  };
  assert.strictEqual(I.check(ok), ok);
  for (const bad of [
    { id: 'X!' },
    { source: '' },
    { match: 'x' },
    { type: 'nsis' },
    { setupNames: ['setup.bat'] },
    { setupNames: ['../evil.exe'] },
    { setupNames: ['..evil.exe'] },
    { nameTags: [/x/] },
    { finish: 'yes' }
  ])
    assert.throws(() => I.check(Object.assign({}, ok, bad)), /installer/, JSON.stringify(bad));
});
