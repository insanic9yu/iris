// Unpack repacks (e.g. FitGirl) after the TorBox download and install them silently. What is special about a source (names
// of the setup file, source in the library, name markers, name from the folder, QuickSFV shortcut) is in its recipe
// (installers/fitgirl.js); without a matching recipe installers/index.js → DEFAULT applies. Below, FitGirl is the example.
//  1. Unpack: the ZIP from TorBox with Windows' own tar.exe into a folder next to it (tar rejects ".." and absolute paths).
//     Progress = bytes unpacked so far / size of the ZIP (the .bin files are already compressed, that fits well).
//  2. Look for setup.exe (setup-FIXED.exe / setup-fixed-ost.exe / setup.exe as in Fit-Launcher), then delete the ZIP.
//  3. Install: iris-elevate.exe runs helper/ps/setup.ps1 with admin rights (one UAC prompt).
//     It starts setup.exe with /SILENT /SUPPRESSMSGBOXES /NORESTART /DIR="<games>\<name>" /LOG="…" /COMPONENTS="" (without DirectX/VC++)
//     and, while the setup runs, takes care of three things every 0.7 s:
//       - hide the setup's windows (it runs invisibly in the background). Only setup.tmp (the actual Inno setup):
//         programs the setup starts at the end (QuickSFV checks the files) stay visible – hidden, they would
//         wait for a click nobody can give, and the setup would never end,
//       - mute its sound (FitGirl plays music; only the audio session of the setup, not Windows),
//       - read the setup's progress bar and report it over the named pipe (Iris shows it in the downloader).
//         FitGirl has several bars: the first is Inno's own (copying files, quickly at 100 %), the second the
//         actual unpacking of the .bin files – we take the second one if it exists.
//     Only a helper with admin rights may read the windows of a setup with admin rights (Windows blocks it otherwise).
//     Named pipe: before the start Iris opens \\.\pipe\iris-setup-<32 hex characters, random> (openStatusPipe), the helper connects
//     to it and sends its state as JSON lines; cancel: Iris sends "cancel", the helper then ends the setup
//     including child processes (exit code 5). A cancel during the UAC prompt is remembered and sent on connect.
//     Shortcut at the end: after the actual install FitGirl starts QuickSFV (file check, waits for a click),
//     then the FitGirl website and host.cmd. As soon as QuickSFV shows up AND the Inno log says "Installation process succeeded",
//     the helper ends the whole setup and reports success (exit code 0) – no check, no browser.
//     Firewall: after a successful install the helper creates rules for every .exe in the game folder (inbound:
//     allow private networks, block public ones – as the Windows dialog suggests). Without a rule Windows asks
//     on the game's first network access in a dialog that cannot be used with the controller.
//     Admin rights: repack setups often set "Run as administrator" (RUNASADMIN) for the game. The helper removes this
//     entry for all programs in the game folder (HKCU and HKLM). Anyone who needs it turns it back on per game (admin.js).
//     Paths go to PowerShell via environment variables (no building commands from file names).
//  4. Then: look for the game .exe in the target folder and add it to the library with the source "FitGirl".
//  Uninstall: Inno uninstaller (unins000.exe) silently with admin rights, then remove firewall rules and leftovers
//  in the game folder and take the game out of the library. Only for folders under the games folder (gamesDir).
//  Clearing the download folder (forgetFiles): after the ZIPs/unpacked folders are deleted, the jobs forget their paths.
// Only one job runs at a time (two setups with admin rights in parallel would be chaos), others wait.
// Platform-specific parts (tar.exe, PowerShell) can be replaced via deps so it can be tested without Windows.
const fs = require('fs');
const path = require('path');
const net = require('net');
const crypto = require('crypto');
const { runElevated } = require('../../elevate'); // helper with admin rights (iris-elevate.exe)
const kit = require('../../install-kit'); // unpacking, names, game .exe (also for itch.io and recomps)
const { findGameExe, extractArchive: extractWin, inside } = kit;
const { recipeFor, SETUP_NAMES, NAME_TAGS } = require('./installers'); // what is special about a source (FitGirl …)
const { dirSize } = require('../../dl');

// Inno Setup exit codes (plus 1223 = admin rights declined)
const EXIT = {
  1: 'Setup could not start',
  2: 'Setup was canceled',
  3: 'Setup failed before installing',
  4: 'Setup failed while installing',
  5: 'Setup was canceled',
  6: 'Setup was stopped',
  7: 'Setup could not prepare the installation',
  8: 'Windows needs a restart before this can be installed',
  1223: 'Admin rights were declined',
  9998: 'The setup helper failed'
};

// Source for the store filter of the library (from the recipe for the repack's folder)
const sourceOf = folder => recipeFor(folder).source;
// Clean names, including the markers of the sources ("[FitGirl Repack]")
const cleanName = n => kit.cleanName(n, NAME_TAGS);

// Progress from the (hidden) bars of the setup. FitGirl setups have several bars, and one of them is often
// almost full from the start (e.g. 99.8 %) and never moves; taking it made the display jump to "Finishing up" right away.
// So: bars that have not moved since the first look do not count. Of the moving ones, the one that
// falls back least often counts (overall progress instead of a bar per file), on a tie the first one. Within
// the same bar the display never goes backwards.
// t: state between calls ({} at start); returns p (0…1) or -1 as long as there is nothing meaningful.
function pickBar(t, bars) {
  if (!Array.isArray(bars) || !bars.length) return t.shown == null ? -1 : t.shown;
  t.first = t.first || [];
  t.last = t.last || [];
  t.moved = t.moved || [];
  t.drops = t.drops || [];
  bars.forEach((v, i) => {
    if (typeof v !== 'number' || !isFinite(v)) return;
    if (t.first[i] == null) t.first[i] = v;
    if (Math.abs(v - t.first[i]) > 0.002) t.moved[i] = true;
    if (t.last[i] != null && v < t.last[i] - 0.002) t.drops[i] = (t.drops[i] || 0) + 1;
    t.last[i] = v;
  });
  let best = -1;
  bars.forEach((v, i) => {
    if (!t.moved[i] || typeof v !== 'number') return;
    if (best < 0 || (t.drops[i] || 0) < (t.drops[best] || 0)) best = i; // on a tie the first one (with FitGirl the real one)
  });
  const p = best < 0 ? 0 : Math.max(0, Math.min(1, bars[best])); // bars there, but none moved yet: 0 %
  // never backwards, but only within the same bar (if the choice changes, the new value applies)
  t.shown = t.bar === best && t.shown != null ? Math.max(t.shown, p) : p;
  t.bar = best;
  return t.shown;
}

// Folder containing a setup file (up to 3 levels deep, the shallowest wins)
function findSetup(root, depth = 3) {
  let best = null;
  const walk = (dir, d) => {
    let ents = [];
    try {
      ents = fs.readdirSync(dir, { withFileTypes: true });
    } catch (e) {
      return;
    }
    for (const e of ents) {
      if (!e.isFile()) continue;
      const rank = SETUP_NAMES.indexOf(e.name.toLowerCase());
      if (rank > -1 && (!best || d < best.d || (d === best.d && rank < best.rank))) best = { file: path.join(dir, e.name), d, rank };
    }
    if (d < depth) for (const e of ents) if (e.isDirectory()) walk(path.join(dir, e.name), d + 1);
  };
  walk(root, 0);
  return best ? best.file : null;
}

// Last suppressed message from the Inno log ("Defaulting to OK for suppressed message box (OK):\n   <text>")
function logMessage(file) {
  let txt = '';
  try {
    txt = fs.readFileSync(file, 'utf8');
  } catch (e) {
    return '';
  }
  const lines = txt.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (/suppressed message box/i.test(lines[i])) {
      const next = (lines[i + 1] || '').trim();
      return next.replace(/^\d{4}-\d\d-\d\d [\d:.]+\s*/, '').slice(0, 200);
    }
  }
  return '';
}

function uniqueDir(p) {
  let q = p;
  for (let i = 2; fs.existsSync(q); i++) q = p + ' (' + i + ')';
  return q;
}

// ---------- Windows: tar.exe and setup with admin rights ----------
// o: { pipe (name from openStatusPipe), hide, mute, finish, log, firewall }
async function elevateWin(file, cwd, args, o) {
  if (process.platform !== 'win32') throw new Error('Installing is only built for Windows');
  o = o || {};
  const flags = [o.hide !== false && 'hide', o.mute !== false && 'mute', o.finish && 'finish'].filter(Boolean).join(',');
  return runElevated('setup', [file, cwd, args, o.pipe, o.log, o.firewall, flags]);
}

// Named pipe for a setup: the helper with admin rights connects (only one connection) and sends its state as
// JSON lines (onStatus); cancel() sends "cancel" (even if it connects only later). The name is random so no
// other program can take it first.
function openStatusPipe(onStatus) {
  const name = 'iris-setup-' + crypto.randomBytes(16).toString('hex');
  let conn = null,
    cancelWanted = false;
  const server = net.createServer(sock => {
    if (conn) {
      sock.destroy();
      return;
    }
    conn = sock;
    sock.setEncoding('utf8');
    sock.on('error', () => {
      /* helper gone; the result comes via the exit code*/
    });
    if (cancelWanted) sock.write('cancel\n');
    let rest = '';
    sock.on('data', d => {
      rest += d;
      if (rest.length > 1000000) rest = '';
      const lines = rest.split('\n');
      rest = lines.pop();
      for (const l of lines) {
        let st;
        try {
          st = JSON.parse(l.replace(/^\uFEFF/, ''));
        } catch (e) {
          continue;
        }
        if (st && typeof st === 'object') onStatus(st);
      }
    });
  });
  server.maxConnections = 1;
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen('\\\\.\\pipe\\' + name, () =>
      resolve({
        name,
        cancel() {
          cancelWanted = true;
          if (conn) conn.write('cancel\n');
        },
        close() {
          try {
            if (conn) conn.destroy();
          } catch (e) {
            /* already closed*/
          }
          server.close();
        }
      })
    );
  });
}

// Uninstall: iris-elevate.exe runs helper/ps/uninstall.ps1 with admin rights (job: { dir, uninstaller }).
// When uninstalling, Inno starts a copy in the temp folder and ends right away; it is done when unins000.exe is gone.
// Then: remove the programs' firewall rules (same IDs as Add-Firewall) and delete leftovers in the game folder.
// Exit codes: 0 = everything gone, 3 = folder could not be deleted completely, 9998 = error in the helper
async function uninstallWin(o) {
  if (process.platform !== 'win32') throw new Error('Uninstalling is only built for Windows');
  return runElevated('uninstall', [o.dir, o.uninstaller]);
}

// ---------- Jobs ----------
// deps: { dir: userData, gamesDir: () => 'C:\\Games', log, emit(state), addGame({ name, exe, dir, store }), removeGame(exe), done(state),
//         extract?, elevate?, uninstallRun? }
function create(deps) {
  const log = deps.log || (() => {});
  const emit = deps.emit || (() => {});
  const extract = deps.extract || extractWin;
  const elevate = deps.elevate || elevateWin;
  const pipes = new Map(); // job → named pipe of the running setup (openStatusPipe)
  const dir = () => (typeof deps.dir === 'function' ? deps.dir() : deps.dir);
  const stateFile = () => path.join(dir(), 'repacks.json');
  const logDir = () => path.join(dir(), 'setup-logs');
  let jobs = null; // key → { phase, p, name, error, zip, repack, target, exe, added, t }
  let queue = Promise.resolve();

  function load() {
    if (jobs) return jobs;
    jobs = {};
    try {
      jobs = JSON.parse(fs.readFileSync(stateFile(), 'utf8')).jobs || {};
    } catch (e) {
      jobs = {};
    }
    // Iris was quit in the middle of a job: mark it as an error (can be restarted)
    for (const j of Object.values(jobs)) {
      if (j.phase === 'queued' || j.phase === 'extracting' || j.phase === 'installing') {
        j.phase = 'error';
        j.error = 'Iris was closed during setup';
      }
      if (j.phase === 'uninstalling') {
        j.phase = 'installed';
        j.error = 'Iris was closed while uninstalling';
      }
    }
    return jobs;
  }
  function save() {
    try {
      fs.mkdirSync(dir(), { recursive: true });
      const keys = Object.keys(jobs);
      for (const k of keys.slice(0, Math.max(0, keys.length - 200))) delete jobs[k];
      fs.writeFileSync(stateFile(), JSON.stringify({ v: 1, jobs }));
    } catch (e) {}
  }
  const pub = (key, j) => ({
    key,
    phase: j.phase,
    p: j.p || 0,
    name: j.name,
    error: j.error || '',
    target: j.target || '',
    added: !!j.added,
    op: j.op || 'install',
    exe: j.exe || ''
  });
  function set(key, patch) {
    const j = Object.assign(load()[key] || {}, patch, { t: Date.now() });
    jobs[key] = j;
    save();
    emit(pub(key, j));
    return j;
  }
  function state(key) {
    const j = load()[key];
    return j ? pub(key, j) : null;
  }
  const busy = key => {
    const j = load()[key];
    return !!(j && /^(queued|extracting|installing|uninstalling)$/.test(j.phase));
  };
  const anyBusy = () => Object.keys(load()).some(busy);

  // key: e.g. "torrent:12"; zip: finished file from TorBox or a folder with the files (may be missing if already unpacked); title: name from the Altstore
  function start(key, o) {
    o = o || {};
    if (busy(key)) return { ok: true, already: true };
    const prev = load()[key] || {};
    // Folder instead of ZIP (TorBox loads repacks file by file, torbox.js): counts as already unpacked
    let isDir = false;
    try {
      isDir = !!o.zip && fs.statSync(o.zip).isDirectory();
    } catch (e) {}
    if (isDir) {
      set(key, {
        phase: 'queued',
        p: 0,
        error: '',
        op: 'install',
        name: prev.name || cleanName(o.title) || cleanName(path.basename(o.zip)),
        zip: '',
        repack: o.zip,
        extracted: true,
        redist: !!o.redist
      });
      queue = queue.then(() => work(key)).catch(e => log('repack queue', String((e && e.message) || e)));
      return { ok: true };
    }
    const zip = o.zip && fs.existsSync(o.zip) ? o.zip : prev.zip && fs.existsSync(prev.zip) ? prev.zip : '';
    const repack = prev.repack && fs.existsSync(prev.repack) ? prev.repack : '';
    if (!zip && !(repack && prev.extracted)) throw new Error('The downloaded files are gone. Save the download to this PC again.');
    if (zip && !/\.zip$/i.test(zip)) throw new Error('Only ZIP downloads can be installed');
    set(key, {
      phase: 'queued',
      p: 0,
      error: '',
      op: 'install',
      name: prev.name || cleanName(o.title) || cleanName(path.basename(zip)),
      zip,
      repack,
      redist: !!o.redist
    });
    queue = queue.then(() => work(key)).catch(e => log('repack queue', String((e && e.message) || e)));
    return { ok: true };
  }

  async function work(key) {
    const j = load()[key];
    try {
      // 1. Unpack (skipped if the folder from an earlier attempt is still there)
      // (only a completely unpacked folder counts; a half unpacked one is overwritten with the same ZIP)
      let setupFile = j.repack && j.extracted ? findSetup(j.repack) : null;
      if (!setupFile) {
        if (!j.zip || !fs.existsSync(j.zip)) throw new Error('The downloaded files are gone. Save the download to this PC again.');
        const zipSize = fs.statSync(j.zip).size || 1;
        const dest = j.repack || uniqueDir(j.zip.replace(/\.zip$/i, ''));
        set(key, { phase: 'extracting', p: 0, repack: dest, extracted: false });
        log('repack extract', key, j.zip, '→', dest);
        const tick = setInterval(() => set(key, { p: Math.min(0.99, dirSize(dest) / zipSize) }), 1500);
        try {
          await extract(j.zip, dest);
        } finally {
          clearInterval(tick);
        }
        setupFile = findSetup(dest);
        if (!setupFile) throw new Error('No setup.exe found in this download');
        try {
          fs.unlinkSync(j.zip);
        } catch (e) {} // unpacked and checked: the ZIP is no longer needed
        set(key, { zip: '', extracted: true });
      }
      // Recipe of the source; depending on the recipe, prefer the name from the repack folder ("… [FitGirl Repack]") over the Altstore title
      const recipe = recipeFor(path.basename(path.dirname(setupFile)));
      const folderName = cleanName(path.basename(path.dirname(setupFile)));
      const name = recipe.nameFromFolder && folderName ? folderName : j.name || folderName || 'Game';
      const target = path.join(deps.gamesDir(), name);
      fs.mkdirSync(logDir(), { recursive: true });
      const logFile = path.join(logDir(), cleanName(name) + '.log');
      try {
        fs.unlinkSync(logFile);
      } catch (e) {}

      // 2. Install (p = -1: progress not known yet, e.g. during the UAC prompt)
      set(key, { phase: 'installing', p: -1, name, target });
      const args = ['/SILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/DIR="' + target + '"', '/LOG="' + logFile + '"'];
      if (!j.redist) args.push('/COMPONENTS=""');
      log('repack install', key, setupFile, args.join(' '));
      let last = {},
        logged = '';
      const barState = {};
      const pipe = await openStatusPipe(st => {
        last = st;
        const sig = [Array.isArray(st.bars) ? st.bars.length : 0, st.hidden, st.muted, st.err || ''].join('|');
        if (sig !== logged) {
          logged = sig;
          log('repack helper', key, JSON.stringify(st));
        } // for fine-tuning after the first test
        if (st.done) return;
        const pv = Array.isArray(st.bars) && st.bars.length ? pickBar(barState, st.bars) : st.p; // choice of the bar: pickBar
        if (typeof pv === 'number' && pv >= 0) set(key, { p: Math.min(0.999, pv) });
      });
      pipes.set(key, pipe);
      let r;
      try {
        r = await elevate(setupFile, path.dirname(setupFile), args.join(' '), {
          pipe: pipe.name,
          hide: true,
          mute: true,
          log: logFile,
          finish: recipe.finish, // FitGirl: skip the QuickSFV follow-up
          firewall: target
        });
      } finally {
        pipes.delete(key);
        pipe.close();
      }
      log('repack setup exit', key, r.code, r.err || '');
      if (r.code !== 0) {
        const msg = logMessage(logFile);
        const extra = msg || (r.code === 9998 && last.err) || (r.code === 9999 && r.err) || '';
        throw new Error((EXIT[r.code] || 'Setup ended with code ' + r.code) + (extra ? ': ' + extra : ''));
      }

      // 3. Into the library
      const exe = findGameExe(target, name);
      let added = false;
      if (exe && deps.addGame) {
        try {
          deps.addGame({ name, exe, dir: path.dirname(exe), store: recipe.source });
          added = true;
        } catch (e) {
          log('repack add game', String((e && e.message) || e));
        }
      }
      const fin = set(key, {
        phase: 'installed',
        p: 1,
        exe: exe || '',
        added,
        error: '',
        store: recipe.source
      });
      log('repack installed', key, target, exe || '(no exe found)');
      if (deps.done) deps.done(pub(key, fin));
    } catch (e) {
      const fin = set(key, { phase: 'error', error: String((e && e.message) || e).slice(0, 240) });
      log('repack failed', key, fin.error);
      if (deps.done) deps.done(pub(key, fin));
    }
  }

  function folderOf(key) {
    const j = load()[key];
    return j && j.target && fs.existsSync(j.target) ? j.target : null;
  }

  // Cancel a running install (over the named pipe; the helper with admin rights ends the setup)
  function cancel(key) {
    const j = load()[key];
    const pipe = pipes.get(key);
    if (!j || j.phase !== 'installing' || !pipe) throw new Error('Nothing is being installed');
    pipe.cancel();
    log('repack cancel', key);
    return { ok: true };
  }

  // Installed games (for the library at start, e.g. to assign older entries to their source)
  function games() {
    return Object.values(load())
      .filter(j => j.phase === 'installed' && j.exe && fs.existsSync(j.exe))
      .map(j => ({ name: j.name, exe: j.exe, dir: path.dirname(j.exe), store: j.store || sourceOf(j.repack) }));
  }

  // ---------- Uninstalling ----------
  function keyForExe(exe) {
    const want = String(exe || '').toLowerCase();
    if (!want) return null;
    for (const [k, j] of Object.entries(load())) if (j.phase === 'installed' && j.exe && j.exe.toLowerCase() === want) return k;
    return null;
  }
  function uninstall(key) {
    const j = load()[key];
    if (!j || j.phase !== 'installed') throw new Error('This game was not installed through Iris');
    if (!j.target || !inside(deps.gamesDir(), j.target)) throw new Error('The game folder is not inside the games folder');
    if (!fs.existsSync(j.target)) {
      // already deleted by hand: only clean up
      if (j.exe && deps.removeGame) {
        try {
          deps.removeGame(j.exe);
        } catch (e) {}
      }
      set(key, { phase: 'uninstalled', op: 'uninstall', error: '', added: false });
      return { ok: true };
    }
    set(key, { phase: 'uninstalling', op: 'uninstall', p: -1, error: '' });
    queue = queue.then(() => unwork(key)).catch(e => log('repack queue', String((e && e.message) || e)));
    return { ok: true };
  }
  async function unwork(key) {
    const j = load()[key];
    try {
      let uninstaller = '';
      try {
        uninstaller =
          fs
            .readdirSync(j.target)
            .filter(n => /^unins\d+\.exe$/i.test(n))
            .sort()
            .pop() || '';
      } catch (e) {}
      if (uninstaller) uninstaller = path.join(j.target, uninstaller);
      log('repack uninstall', key, j.target, uninstaller || '(no uninstaller, deleting the folder)');
      const r = await (deps.uninstallRun || uninstallWin)({ runDir: path.join(dir(), 'setup-run'), dir: j.target, uninstaller });
      log('repack uninstall exit', key, r.code, r.err || '');
      if (r.code === 1223) throw new Error('Admin rights were declined');
      if (r.code !== 0 && r.code !== 3)
        throw new Error('Uninstalling failed (' + r.code + ')' + (r.err ? ': ' + r.err.split(/\r?\n/).pop() : ''));
      if (j.exe && deps.removeGame) {
        try {
          deps.removeGame(j.exe);
        } catch (e) {
          log('repack remove game', String((e && e.message) || e));
        }
      }
      const fin = set(key, {
        phase: 'uninstalled',
        added: false,
        error: r.code === 3 ? 'Some files in ' + j.target + ' could not be deleted' : ''
      });
      if (deps.done) deps.done(pub(key, fin));
    } catch (e) {
      const fin = set(key, { phase: 'installed', error: String((e && e.message) || e).slice(0, 240) }); // game is still there
      log('repack uninstall failed', key, fin.error);
      if (deps.done) deps.done(pub(key, fin));
    }
  }

  // ---------- Clearing the download folder ----------
  // After deleting: jobs forget their ZIP and unpacked folder if they were in the download folder
  function forgetFiles(downloads) {
    let n = 0;
    for (const [k, j] of Object.entries(load())) {
      const zipGone = j.zip && inside(downloads, j.zip),
        repGone = j.repack && inside(downloads, j.repack);
      if (zipGone || repGone) {
        jobs[k] = Object.assign(j, zipGone ? { zip: '' } : {}, repGone ? { repack: '', extracted: false } : {});
        n++;
      }
    }
    if (n) save();
    return n;
  }

  return { start, state, folderOf, cancel, games, uninstall, keyForExe, forgetFiles, busy: anyBusy };
}

module.exports = {
  create,
  pickBar,
  findSetup,
  logMessage,
  sourceOf,
  EXIT
};
