// Iris – start, watch and quit games (from main.js): start only by ID from the library, watching via the
// game folder (launchers, store games), process tree of the game, polite and hard quit, play time.
// deps: { log, send, library, popup, overlay, bringToFront, lostFocus() (Iris lost the focus), syncFrontMode,
//         shell, app, launchArgs(exe) (start arguments of a game installed through Iris, e.g. recomps),
//         beforeClose() }
const { spawn, execFile } = require('child_process');
const path = require('path');
const fs = require('fs');
const { helperRequest } = require('./guide');
const LIM = require('./limits');
const { processList, pidsByPath, closure, killPids, forceKill, stillAlive, steamAppRunning, exeNamesIn } = require('./processes');

function create(deps) {
  const { log, send, library, popup, overlay, bringToFront, syncFrontMode, shell, app } = deps;
  let runningName = ''; // name of the game started through Iris (for the phone)
  let game = null; // directly started game (.exe)
  let lastGameDir = '';
  let lastExeName = '';
  let watch = null; // watched game (started via Steam/Epic/Xbox)
  let session = null; // { id, start, seen } – for play time and "Last played"

  // Minimize / restore the window of the running game (Windows only). A minimized game cannot take the focus
  // from Iris, and "Resume game" brings it to the front again.
  function gamePids() {
    const pids = [];
    if (game && game.pid) pids.push(game.pid);
    if (watch && watch.pids) pids.push(...watch.pids);
    return [...new Set(pids)].filter(p => p && p !== process.pid);
  }
  async function gameWindow(action) {
    const pids = gamePids();
    if (process.platform !== 'win32' || !pids.length) return;
    await helperRequest('window ' + (action === 'restore' ? 'restore ' : 'min ') + pids.join(','));
  }

  // ================= Play time =================
  function startSession(id) {
    session = id ? { id, start: Date.now(), seen: false } : null;
    if (id) send('played', library.markPlayed(id, 0));
  }
  function endSession() {
    const s = session;
    session = null;
    if (!s || !s.seen) return;
    const mins = (Date.now() - s.start) / 60000;
    if (mins >= LIM.PLAYTIME_MIN_MINUTES) send('played', library.markPlayed(s.id, mins));
  }

  // ================= Watching games (started via a launcher) =================
  // .exe names in the game folder, read once per folder: lets Iris also find games that run with admin rights
  // (Windows then does not reveal the path, only the name; see pidsByPath)
  let exeCache = { dir: '', names: new Set() };
  function gameExes(dir) {
    if (!dir) return null;
    if (exeCache.dir !== dir) exeCache = { dir, names: exeNamesIn(dir) };
    return exeCache.names;
  }
  function pidsInDir(dir, maxAge) {
    return new Promise(resolve => {
      if (process.platform === 'win32') {
        // Process list from the Rust helper (request "ps"): name, PID and program path of all processes
        processList(maxAge).then(list => resolve(pidsByPath(list, dir, lastExeName, gameExes(dir))));
      } else {
        execFile('ps', ['-eo', 'pid=,args='], { maxBuffer: 16 * 1024 * 1024 }, (e, out) => {
          if (e) return resolve([]);
          const pids = [];
          for (const l of out.split('\n')) {
            const m = l.match(/^\s*(\d+)\s+(.*)$/);
            if (m && +m[1] !== process.pid && m[2].includes(dir + '/')) pids.push(+m[1]);
          }
          resolve(pids);
        });
      }
    });
  }

  // ================= Process tree of the game =================
  // Many games start more processes (launcher, anti-cheat, crash handler) and some parent processes end,
  // so the children become "orphans". That is why the tree is remembered continuously and cleared completely on quit.
  const tracked = new Set();
  let trackTimer = null;

  const POLL_MS = LIM.GAME_POLL_MS,
    POLL_SHARE_MS = LIM.GAME_POLL_SHARE_MS;

  async function updateTracked() {
    if (!game && !watch) return;
    const list = await processList(POLL_SHARE_MS);
    if (!list.length) return;
    const roots = new Set([...gamePids(), ...tracked]);
    for (const d of [watch && watch.dir, lastGameDir]) for (const p of pidsByPath(list, d, lastExeName, gameExes(d))) roots.add(p);
    if (!roots.size) return;
    const now = closure(list, [...roots], game && game.pid ? [game.pid] : []);
    tracked.clear();
    for (const p of now) tracked.add(p);
  }
  function startTracking() {
    tracked.clear();
    if (trackTimer) clearInterval(trackTimer);
    trackTimer = setInterval(() => {
      updateTracked().catch(() => {});
    }, POLL_MS);
    updateTracked().catch(() => {});
    setTimeout(syncFrontMode, 0); // game/watch are set then
  }
  function stopTracking() {
    if (trackTimer) {
      clearInterval(trackTimer);
      trackTimer = null;
    }
    tracked.clear();
    setTimeout(syncFrontMode, 0);
  }
  // Last resort for processes with admin rights: iris-elevate.exe kill (Windows asks via UAC).
  // Returns false if the prompt was declined or it did not work.
  async function killAsAdmin(pids) {
    if (process.platform !== 'win32' || !pids.length) return false;
    log('kill: asking for admin rights', pids.join(','));
    try {
      const r = await require('./elevate').adminKill(pids); // iris-elevate.exe
      log('kill as admin: exit', r.code, r.err || '');
      return r.code !== 1223;
    } catch (e) {
      log('kill as admin failed', String((e && e.message) || e));
      return false;
    }
  }

  // Quit the game with its process tree. After quitting it checks whether the processes are really gone;
  // survivors are ended again with ever harder means. New processes (launchers/watchdogs) are caught too.
  // opts.noAdmin: no UAC prompt (after a clean end of the game: remaining helper processes with admin rights are left alone)
  async function killGameTree(extra) {
    const failed = new Set();
    let askedAdmin = false;
    for (let round = 0; round < 4; round++) {
      const roots = new Set([...gamePids(), ...tracked, ...(extra || [])]);
      if (watch && watch.dir) for (const p of await pidsInDir(watch.dir)) roots.add(p);
      let list = await processList();
      const dirs = [watch && watch.dir, lastGameDir].filter(Boolean);
      for (const d of dirs) for (const p of pidsByPath(list, d, null, gameExes(d))) roots.add(p);
      const all = closure(list, [...roots], extra);
      log('kill scan', 'round', round, 'roots', [...roots].join(',') || '-', 'processes', list.length, 'found', all.size);
      if (!all.size && lastExeName) {
        const stem = lastExeName
          .replace(/\.exe$/i, '')
          .toLowerCase()
          .slice(0, 6);
        log(
          'kill scan candidates',
          list
            .filter(p => (p.name + ' ' + p.path).toLowerCase().includes(stem))
            .slice(0, 12)
            .map(p => p.pid + ':' + p.name + ':' + p.path)
            .join(' | ') || '-'
        );
      }
      if (!all.size) {
        // Emergency: list empty or nothing found – end the known PIDs directly
        if (round === 0 && roots.size) {
          await killPids(roots);
          await forceKill(roots, 1);
        }
        failed.clear();
        break;
      }
      const names = new Map(list.filter(x => all.has(x.pid)).map(x => [x.pid, x.name]));
      log('kill tree', round, [...all].join(','));
      await killPids(all);
      // check and escalate
      let alive = [];
      for (let level = 0; level <= 3; level++) {
        await new Promise(r => setTimeout(r, level === 0 ? 600 : 400));
        alive = await stillAlive(all, names);
        if (!alive.length) break;
        log('still alive after level', level, alive.map(p => p + ':' + names.get(p)).join(','));
        if (level < 3) await forceKill(alive, level + 1);
      }
      // if the game runs with admin rights, only a taskkill with the same rights helps (ask once, not per round)
      if (alive.length && !askedAdmin) {
        askedAdmin = true;
        if (await killAsAdmin(alive)) {
          await new Promise(r => setTimeout(r, 800));
          alive = await stillAlive(all, names);
        }
      }
      failed.clear();
      for (const p of alive) failed.add(p + ':' + (names.get(p) || '?'));
      if (!alive.length && round >= 1) break;
    }
    if (failed.size) log('could NOT kill', [...failed].join(','));
    return [...failed];
  }

  function stopWatch() {
    if (watch) {
      clearTimeout(watch.timer);
      watch = null;
    }
  }

  function gameExited() {
    stopWatch();
    stopTracking();
    game = null;
    endSession();
    overlay.hide();
    send('game-exited');
    bringToFront();
  }

  // appid (Steam games only): Steam's own "Running" flag counts as well, in case Iris cannot see the processes (game as administrator)
  function watchGame(dir, appid) {
    stopWatch();
    const w = { dir, timer: null, pids: [] };
    lastGameDir = dir;
    startTracking();
    const started = Date.now();
    let seen = false,
      misses = 0;
    const tick = async () => {
      if (watch !== w) return;
      const pids = await pidsInDir(dir, POLL_SHARE_MS);
      if (watch !== w) return;
      w.pids = pids;
      let alive = pids.length > 0;
      if (!alive && appid) {
        alive = await steamAppRunning(appid);
        if (watch !== w) return;
        if (alive && !w.viaSteam) {
          w.viaSteam = true;
          log('watch: no process visible in the game folder, but Steam reports the game as running', appid);
        }
      }
      if (alive) {
        if (!seen && session && !session.seen) {
          session.seen = true;
          session.start = Date.now();
        }
        seen = true;
        misses = 0;
      } else if (seen) {
        if (++misses >= LIM.GAME_EXIT_MISSES) return gameExited();
      } else if (Date.now() - started > LIM.GAME_NEVER_STARTED_MS) {
        // game never started
        log('watch: no process found in', dir);
        stopWatch();
        session = null;
        send('game-failed');
        return;
      }
      w.timer = setTimeout(tick, POLL_MS);
    };
    watch = w;
    tick();
  }

  // Find the Store/Xbox package for an .exe: reads MicrosoftGame.config or AppxManifest.xml
  // and asks Windows for the package family name → AUMID "Family!AppId".
  function storePackage(exe) {
    let dir = path.dirname(exe),
      cfg = null,
      file = null;
    for (let i = 0; i < 4 && !cfg; i++, dir = path.dirname(dir)) {
      for (const n of ['MicrosoftGame.config', 'AppxManifest.xml']) {
        const f = path.join(dir, n);
        if (fs.existsSync(f)) {
          cfg = fs.readFileSync(f, 'utf8');
          file = f;
          break;
        }
      }
      if (path.dirname(dir) === dir) break;
    }
    if (!cfg) return Promise.resolve(null);
    const name = (cfg.match(/<Identity[^>]*\bName="([^"]+)"/i) || [])[1];
    if (!name || !/^[\w.\-]+$/.test(name)) return Promise.resolve(null);
    const exeName = path.basename(exe).toLowerCase();
    let appId = 'Game';
    for (const m of cfg.matchAll(/<(?:Executable|Application)\b[^>]*>/gi)) {
      const t = m[0];
      const en = (t.match(/\b(?:Name|Executable)="([^"]+)"/i) || [])[1];
      const id = (t.match(/\bId="([^"]+)"/i) || [])[1];
      if (id && en && path.basename(en).toLowerCase() === exeName) {
        appId = id;
        break;
      }
      if (id && !en && appId === 'Game') appId = id;
    }
    return new Promise(resolve => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', "(Get-AppxPackage -Name '" + name + "' | Select-Object -First 1).PackageFamilyName"],
        { windowsHide: true, encoding: 'utf8' },
        (e, out) => {
          const fam = String(out || '').trim();
          resolve(!e && /^[\w.\-]+$/.test(fam) ? { aumid: fam + '!' + appId, dir: path.dirname(file) } : null);
        }
      );
    });
  }

  // Start directly via the .exe; resolves as soon as the process runs
  function spawnExe(exe, args) {
    return new Promise((resolve, reject) => {
      let child;
      try {
        child = spawn(exe, args || [], { cwd: path.isAbsolute(exe) ? path.dirname(exe) : undefined, stdio: 'ignore' });
      } catch (err) {
        return reject(err);
      }
      game = child;
      lastGameDir = path.isAbsolute(exe) ? path.dirname(exe) : '';
      startTracking();
      child.once('spawn', () => {
        if (session) session.seen = true;
        resolve();
      });
      child.once('error', err => {
        if (game === child) game = null;
        session = null;
        reject(err);
      });
      child.once('exit', async code => {
        log('exit', code);
        if (game !== child) return;
        // Starter programs often end right away while the actual game keeps running:
        // if something is still running in the game folder, watch it like store games from now on
        let rest = [];
        if (lastGameDir) {
          try {
            rest = await pidsInDir(lastGameDir);
          } catch (e) {}
        }
        if (game !== child) return;
        if (rest.length) {
          log('exit handoff to watch', lastGameDir, rest.join(','));
          game = null;
          watchGame(lastGameDir);
        } else gameExited();
      });
    });
  }

  // ================= IPC: games =================
  // The UI only sends the ID. Start command, arguments and folder come from the library (library.find), so that
  // a hole in the window cannot start arbitrary programs.
  async function launch(a) {
    if (game || watch) throw new Error('A game is already running');
    const g = await library.find(a && a.id);
    if (!g) throw new Error('This game is not in the library any more');
    const id = g.id,
      uri = g.uri,
      dir = g.dir,
      name = g.origName || g.name;
    const exe = g.exe;
    let args = g.args;
    log('launch', { id, exe, args, uri, dir });
    lastExeName = exe ? path.basename(exe) : '';
    runningName = String(name || (exe ? path.basename(exe, path.extname(exe)) : '') || '');
    startSession(id);

    // Steam / Epic: start via the protocol
    if (uri) {
      if (!/^(steam|uplay|com\.epicgames\.launcher):\/\//i.test(String(uri))) throw new Error('Address not allowed');
      if (/^steam:\/\/rungameid\//i.test(String(uri))) popup.arm([name, path.basename(dir || '')]); // arm the guard for the "game is starting…" window (windows with the game name stay)
      await shell.openExternal(uri);
      const appid = (String(uri).match(/^steam:\/\/rungameid\/(\d+)/i) || [])[1];
      if (dir) watchGame(dir, appid);
      else session = null;
      return {};
    }

    // Xbox app / Microsoft Store (e.g. Halo Infinite): only starts via the package identity
    if (process.platform === 'win32' && /\\(xboxgames|windowsapps)\\/i.test(exe || '')) {
      const pkg = await storePackage(exe);
      log('store package', pkg);
      if (pkg) {
        const child = spawn('explorer.exe', ['shell:AppsFolder\\' + pkg.aumid], { stdio: 'ignore', detached: true });
        child.on('error', e => log('explorer error', String((e && e.message) || e)));
        child.unref();
        watchGame(pkg.dir);
        return {};
      }
    }

    if (!exe) throw new Error('No start command');
    // Recomps that get the player's copy as a start argument (e.g. --rom <file>): only append at start,
    // so the library ID (exe + args) stays the same even if a different file is picked later
    if (!(Array.isArray(args) && args.length)) {
      const extra = deps.launchArgs(exe);
      if (extra.length) args = extra;
    }
    // Games under C:\Games without own parameters: take those of the shortcut the installer created (e.g. -savetouserdir)
    if (
      !(Array.isArray(args) && args.length) &&
      process.platform === 'win32' &&
      String(exe)
        .toLowerCase()
        .startsWith(((process.env.SystemDrive || 'C:') + '\\Games\\').toLowerCase())
    ) {
      const extra = shortcuts.argsFor(exe, shortcutFolders(), lnk => shell.readShortcutLink(lnk));
      if (extra.length) {
        args = extra;
        log('launch args from shortcut', extra.join(' '));
      }
    }
    try {
      await spawnExe(exe, args);
    } catch (e) {
      // EACCES = the game requires admin rights ("Run as administrator", e.g. set by a repack setup).
      // spawn cannot trigger a UAC prompt, the Windows shell can (like a double click). It is then watched via the folder.
      if (!(e && e.code === 'EACCES' && process.platform === 'win32' && path.isAbsolute(exe))) throw e;
      log('launch needs admin rights, starting through the Windows shell', exe);
      startSession(id);
      try {
        await shellStart(exe, args);
      } catch (e2) {
        session = null;
        throw e2;
      }
      watchGame(path.dirname(exe));
    }
    return {};
  }

  const shortcuts = require('./shortcuts');
  // Desktop and Start menu, for all users and for you
  function shortcutFolders() {
    const sm = path.join('Microsoft', 'Windows', 'Start Menu', 'Programs');
    return [
      app.getPath('desktop'),
      path.join(process.env.PUBLIC || 'C:\\Users\\Public', 'Desktop'),
      path.join(app.getPath('appData'), sm),
      path.join(process.env.ProgramData || 'C:\\ProgramData', sm)
    ];
  }

  // Start a program via the Windows shell (ShellExecute): respects "Run as administrator" and then shows the UAC prompt.
  // Only waits for the decision in the UAC prompt, not for the program to end. Paths go to PowerShell via environment variables.
  function shellStart(exe, args) {
    const quote = a => (/[\s"]/.test(a) ? '"' + String(a).replace(/"/g, '\\"') + '"' : String(a));
    const ps = [
      '$i = New-Object System.Diagnostics.ProcessStartInfo',
      '$i.FileName = $env:IRIS_EXE',
      '$i.WorkingDirectory = $env:IRIS_DIR',
      '$i.Arguments = $env:IRIS_ARGS',
      '$i.UseShellExecute = $true',
      'try { [void][System.Diagnostics.Process]::Start($i); exit 0 }',
      'catch { $e = $_.Exception; while ($e) { if ($e.NativeErrorCode -eq 1223) { exit 1223 }; $e = $e.InnerException }; [Console]::Error.WriteLine($_.Exception.Message); exit 1 }'
    ].join('\n');
    return new Promise((resolve, reject) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', ps],
        {
          windowsHide: true,
          env: Object.assign({}, process.env, { IRIS_EXE: exe, IRIS_DIR: path.dirname(exe), IRIS_ARGS: (args || []).map(quote).join(' ') })
        },
        (e, _out, err) => {
          if (!e) return resolve();
          if (e.code === 1223) return reject(new Error('The game needs admin rights and the prompt was declined'));
          reject(
            new Error(
              String(err || e.message)
                .trim()
                .split(/\r?\n/)
                .pop() || 'Could not start the game'
            )
          );
        }
      );
    });
  }

  // First close politely (WM_CLOSE to the game windows, like Alt+F4): the game can save and end cleanly. Games ended hard
  // think they crashed; Call of Duty then asks for safe mode on the next start.
  // Only waits until the processes with a window are gone (at most 8 s). The rest (crash handlers, launchers) is cleaned up
  // by cleanupLeftovers afterwards in the background, without "Quit game" waiting for it.
  // true = the game ended itself; false = killGameTree has to step in.
  async function closeGently(pids) {
    if (process.platform !== 'win32' || !pids.length) return false;
    const r = await helperRequest('window close ' + pids.join(','));
    const owners = r ? r.rows.map(Number).filter(Boolean) : [];
    if (!owners.length) return false;
    log('close: asked the game to close', owners.join(','));
    const t0 = Date.now();
    while (Date.now() - t0 < LIM.CLOSE_GENTLE_MS) {
      await new Promise(res => setTimeout(res, 150));
      const list = await processList();
      if (list.length && !owners.some(p => list.some(x => x.pid === p))) {
        log('close: game closed by itself after', Date.now() - t0, 'ms');
        return true;
      }
    }
    log('close: game still running after', LIM.CLOSE_GENTLE_MS / 1000, 's, ending it');
    return false;
  }

  // After a clean end: pin down the remaining game processes now (only these, so a game started again in the meantime
  // is never hit) and wait in the background up to 10 s whether they end by themselves. When ended hard, Call of
  // Duty's crash handler started a new one plus a crash report (dxdiag). Whatever still runs then is ended without UAC or left alone.
  async function snapshotLeftovers(extra) {
    const list = await processList();
    const roots = new Set([...gamePids(), ...tracked, ...(extra || [])]);
    for (const d of [watch && watch.dir, lastGameDir].filter(Boolean)) for (const p of pidsByPath(list, d, null, gameExes(d))) roots.add(p);
    const all = closure(list, [...roots], extra);
    return { all, names: new Map(list.filter(x => all.has(x.pid)).map(x => [x.pid, x.name])) };
  }
  async function cleanupLeftovers({ all, names }) {
    if (!all.size) {
      log('close: no other game processes left');
      return;
    }
    const t0 = Date.now();
    let alive = [...all];
    while (Date.now() - t0 < LIM.CLOSE_LEFTOVERS_MS) {
      alive = await stillAlive(all, names);
      if (!alive.length) {
        log('close: all game processes ended by themselves after', Date.now() - t0, 'ms');
        return;
      }
      await new Promise(res => setTimeout(res, 500));
    }
    log('close: still running after', LIM.CLOSE_LEFTOVERS_MS / 1000, 's, ending', alive.map(p => p + ':' + names.get(p)).join(','));
    await killPids(alive);
    await new Promise(res => setTimeout(res, 600));
    alive = await stillAlive(alive, names);
    if (alive.length) log('left running (game ended cleanly, no admin prompt)', alive.map(p => p + ':' + names.get(p)).join(','));
  }

  async function closeGame() {
    if (deps.beforeClose) deps.beforeClose();
    const g = game;
    log(
      'close_game',
      'game',
      (g && g.pid) || '-',
      'watch',
      watch ? watch.dir : '-',
      'watchPids',
      watch ? watch.pids.join(',') : '-',
      'tracked',
      [...tracked].join(',') || '-'
    );
    game = null; // prevents the exit event from reporting "Game closed"
    let clean = false;
    try {
      clean = await closeGently(
        [...new Set([...(g && g.pid ? [g.pid] : []), ...(watch ? watch.pids : []), ...tracked])].filter(p => p && p !== process.pid)
      );
    } catch (e) {
      log('close gently failed', String((e && e.message) || e));
    }
    let failed = [];
    const extra = g && g.pid ? [g.pid] : [];
    if (clean) {
      // do not wait for crash handlers & co.: Iris is usable again right away, the rest runs in the background
      try {
        const left = await snapshotLeftovers(extra);
        cleanupLeftovers(left).catch(e => log('cleanup error', String((e && e.message) || e)));
      } catch (e) {
        log('cleanup error', String((e && e.message) || e));
      }
    } else {
      try {
        failed = await killGameTree(extra);
      } catch (e) {
        log('kill error', String((e && e.message) || e));
      }
    }
    stopWatch();
    stopTracking();
    endSession();
    // After the game closes, Windows passes the focus on to the next window (e.g. a terminal) – bring Iris to the front again
    // Only follow up if Windows passed the focus on after all (otherwise the window flickers needlessly)
    if (deps.lostFocus()) bringToFront();
    for (const ms of [700, 2000])
      setTimeout(() => {
        if (deps.lostFocus()) bringToFront();
      }, ms);
    return { failed };
  }

  return {
    launch,
    closeGame,
    gameWindow,
    gamePids,
    endSession,
    active: () => !!(game || watch), // is Iris tracking a game right now?
    state: () => ({ game: !!game, watch: !!watch }),
    trackedPids: () => [...tracked],
    runningName: () => runningName
  };
}

module.exports = { create };
