// Process list, process tree and ending processes (Windows and Linux). Pure parts (parseProcessList, closure,
// pidsByPath) are tested in test/processes.test.js; querying and ending need real processes.
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { helperRequest } = require('./guide'); // Windows: Rust helper (iris-helper.exe)

const PROTECTED =
  /^(system|registry|smss|csrss|wininit|winlogon|services|lsass|svchost|dwm|explorer|fontdrvhost|sihost|taskhostw|runtimebroker|searchhost|startmenuexperiencehost|shellexperiencehost|textinputhost|ctfmon|audiodg|init|systemd|kthreadd)(\.exe)?$/i;

// Output of the process query (Windows: PID<TAB>PPID<TAB>Name<TAB>Path; otherwise "ps": PID PPID Name) into a list
function parseProcessList(out) {
  const list = [];
  for (const l of String(out).split(/\r?\n/)) {
    const t = l.split('\t');
    if (t.length >= 3 && /^\d+$/.test(t[0].trim()) && /^\d+$/.test(t[1].trim())) {
      list.push({ pid: +t[0], ppid: +t[1], name: (t[2] || '').trim(), path: (t[3] || '').trim() });
    } else {
      const m = l.trim().match(/^(\d+)\s+(\d+)\s*(.*)$/);
      if (m) list.push({ pid: +m[1], ppid: +m[2], name: (m[3] || '').trim(), path: '' });
    }
  }
  return list;
}

// Windows: from the helper (empty if it is not running); otherwise "ps"
async function queryProcessList() {
  if (process.platform === 'win32') {
    const r = await helperRequest('ps');
    return r ? parseProcessList(r.rows.join('\n')) : [];
  }
  return new Promise(resolve => {
    execFile('ps', ['-eo', 'pid=,ppid=,comm='], { maxBuffer: 16 * 1024 * 1024 }, (e, out) => resolve(e ? [] : parseProcessList(out)));
  });
}

// Watching (watchGame) and tracking (startTracking) query at almost the same rate, so queries that come shortly after each other share the result (maxAge in ms; 0 = always fresh, e.g. when ending).
let plCache = null;
function processList(maxAge) {
  if (maxAge && plCache && Date.now() - plCache.at <= maxAge) return plCache.p;
  const p = queryProcessList();
  plCache = { at: Date.now(), p };
  return p;
}

// Processes whose program file lies in the game folder (process list from the Rust helper, with program path).
// dirExes: names (lower case) of the .exe files in the game folder (exeNamesIn). If a game runs with administrator rights, Windows gives
// Iris no path, only the name: such processes (without path) count if their name occurs in the game folder.
function pidsByPath(list, dir, exeName, dirExes) {
  const out = new Set();
  if (dir) {
    const d = dir.replace(/[\\/]+$/, '').toLowerCase() + (process.platform === 'win32' ? '\\' : '/');
    for (const p of list) if (p.path && p.pid !== process.pid && p.path.toLowerCase().startsWith(d)) out.add(p.pid);
  }
  if (dirExes && dirExes.size) {
    // Do not take Windows services (e.g. an anti-cheat service from the game folder) along by name: their parent process is services.exe
    const services = new Set(list.filter(p => /^services(\.exe)?$/i.test(p.name)).map(p => p.pid));
    for (const p of list) {
      if (
        !p.path &&
        p.pid > 4 &&
        p.pid !== process.pid &&
        !services.has(p.ppid) &&
        !PROTECTED.test(p.name) &&
        dirExes.has(p.name.toLowerCase())
      )
        out.add(p.pid);
    }
  }
  // Fallback via the name of the launched program file (Store/protected games often give no path)
  if (exeName) {
    const n = exeName.toLowerCase();
    for (const p of list) if (p.pid !== process.pid && p.name.toLowerCase() === n) out.add(p.pid);
  }
  return [...out];
}

// all descendants of the roots (incl. roots) – without Iris itself, its children and system processes.
// keep: PIDs of directly launched games. They are children of Iris, but belong to the game and
// are taken along with their tree (otherwise ending would fall back to the emergency path without checks).
function closure(list, roots, keep) {
  const byParent = new Map(),
    alive = new Map();
  for (const p of list) {
    alive.set(p.pid, p);
    if (!byParent.has(p.ppid)) byParent.set(p.ppid, []);
    byParent.get(p.ppid).push(p.pid);
  }
  const keepSet = new Set(keep || []);
  const own = new Set([process.pid]);
  const stack = [process.pid];
  while (stack.length)
    for (const c of byParent.get(stack.pop()) || [])
      if (!own.has(c) && !keepSet.has(c)) {
        own.add(c);
        stack.push(c);
      }
  const out = new Set(),
    q = roots.filter(p => alive.has(p));
  while (q.length) {
    const p = q.pop();
    if (out.has(p) || own.has(p)) continue;
    const info = alive.get(p);
    if (!info || p <= 4 || PROTECTED.test(info.name)) continue;
    out.add(p);
    for (const c of byParent.get(p) || []) q.push(c);
  }
  return out;
}

function killPids(pids) {
  return new Promise(resolve => {
    pids = [...pids].filter(p => p && p !== process.pid);
    if (!pids.length) return resolve();
    if (process.platform === 'win32') {
      const args = ['/F', '/T'];
      for (const p of pids) args.push('/PID', String(p));
      execFile('taskkill', args, { windowsHide: true, timeout: 10000 }, () => resolve());
    } else {
      for (const p of pids) {
        try {
          process.kill(p, 'SIGKILL');
        } catch (e) {}
      }
      resolve();
    }
  });
}
function runPs(cmd) {
  return new Promise(resolve => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', cmd],
      { windowsHide: true, timeout: 10000 },
      () => resolve()
    );
  });
}
// Stronger means for processes that do not react to taskkill (stage 1 = taskkill itself, see killPids)
async function forceKill(pids, level) {
  pids = [...pids].filter(p => p && p !== process.pid);
  if (!pids.length) return;
  const list = pids.join(',');
  if (process.platform !== 'win32') {
    for (const p of pids) {
      try {
        process.kill(p, 'SIGKILL');
      } catch (e) {}
    }
    return;
  }
  if (level === 1) await runPs(`Stop-Process -Id ${list} -Force -ErrorAction SilentlyContinue`);
  else if (level === 2)
    await runPs(
      `foreach ($i in @(${list})) { Get-CimInstance Win32_Process -Filter "ProcessId=$i" | Invoke-CimMethod -MethodName Terminate | Out-Null }`
    );
  else {
    for (const p of pids) {
      try {
        process.kill(p, 'SIGKILL');
      } catch (e) {}
    }
  }
}
// Which of the processes are still running? (the same PID may be reused, so the name as well)
async function stillAlive(pids, names) {
  const list = await processList();
  return [...pids].filter(p => {
    const i = list.find(x => x.pid === p);
    return i && (!names.get(p) || i.name === names.get(p));
  });
}

// Names (lower case) of all .exe files in the folder and its subfolders (up to depth 4, at most 5000 entries; enough for game folders)
function exeNamesIn(dir) {
  const names = new Set();
  if (!dir) return names;
  let budget = 5000;
  const walk = (d, depth) => {
    let ents;
    try {
      ents = fs.readdirSync(d, { withFileTypes: true });
    } catch (e) {
      return;
    }
    for (const e of ents) {
      if (--budget < 0) return;
      if (e.isFile() && /\.exe$/i.test(e.name)) names.add(e.name.toLowerCase());
      else if (e.isDirectory() && depth < 4) walk(path.join(d, e.name), depth + 1);
    }
  };
  walk(dir, 0);
  return names;
}

// Steam keeps a flag "Running" in the registry for every game (HKCU\\Software\\Valve\\Steam\\Apps\\<appid>). It is right even
// when the game runs with administrator rights and Iris cannot read its program path (then it is missing from the process list).
// Queried through the Rust helper (request "steam <appid>"); without the helper: false.
async function steamAppRunning(appid) {
  if (process.platform !== 'win32' || !/^\d{1,10}$/.test(String(appid))) return false;
  const r = await helperRequest('steam ' + appid);
  return !!r && r.value === '1';
}

module.exports = {
  PROTECTED,
  exeNamesIn,
  steamAppRunning,
  parseProcessList,
  processList,
  pidsByPath,
  closure,
  killPids,
  forceKill,
  stillAlive
};
