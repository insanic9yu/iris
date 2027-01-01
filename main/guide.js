// Listens system-wide for the Guide/Home button of the controller – even when a game runs in the foreground.
//  - Windows: XInput (Xbox controllers and anything that reports as XInput, e.g. via Steam Input / DS4Windows)
//  - Linux:   /dev/input/js* (joystick API, Guide = button 8 with the xpad driver)
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const LIM = require('./limits');
// From this hold time on the Guide button counts as "long press" (power menu). Linux here; on Windows the Rust helper measures it.
const LONG_MS = LIM.GUIDE_LONG_MS;

// ---------- Commands to the helper process ----------
// Iris sends lines like "front <hwnd>", "mode 1|0", "suspend 12,34", "resume", "unfreeze 12,34", "cursor park|back".
// They go over stdin to iris-helper.exe (Rust, helper/src/main.rs). While it is (re)starting they wait in queue.
let sendLine = null; // current way; null = no helper process yet (commands wait in queue)
const queue = [];
let mode = '0'; // last chosen overlay mode, sent again after a restart of the helper
function guideCommand(line) {
  line = String(line || '').trim();
  if (!/^(front [1-9]\d*|mode [01]|suspend [\d,]+|resume|unfreeze [\d,]+|cursor (park|back))$/.test(line)) return false;
  if (line.startsWith('mode ')) {
    // only remember it; useWay sends it on start, otherwise only on a change
    const changed = line.slice(5) !== mode;
    mode = line.slice(5);
    if (changed && sendLine) sendLine(line);
    return true;
  }
  if (sendLine) sendLine(line);
  else if (process.platform === 'win32') {
    queue.push(line);
    if (queue.length > 50) queue.shift();
  }
  return true;
}
function useWay(fn) {
  sendLine = fn;
  if (!fn) return;
  fn('mode ' + mode);
  while (queue.length) fn(queue.shift());
}
// Where is iris-helper.exe? Packaged: next to app.asar (extraResources), in development: helper/target/release
function helperPath() {
  const list = [];
  if (process.resourcesPath) list.push(path.join(process.resourcesPath, 'iris-helper.exe'));
  list.push(path.join(__dirname, '..', 'helper', 'target', 'release', 'iris-helper.exe'));
  return (
    list.find(f => {
      try {
        return fs.statSync(f).isFile();
      } catch (e) {
        return false;
      }
    }) || ''
  );
}

// Requests to the Rust helper: "ps", "steam <appid>", "window min|restore <pids>". Returns { rows, value } or null
// if the helper is not running, does not answer (5 s) or ends meanwhile. If it is restarting, the request waits up to 3 s for it.
let helperWay = null; // write side of the running Rust helper
let restarting = false; // helper crashed, restart in progress
let nextId = 1;
const pending = new Map(); // id -> { rows, done, timer }
const readyWaiters = []; // requests waiting for a (re)starting helper
function whenReady(ms) {
  if (helperWay) return Promise.resolve(true);
  if (!restarting) return Promise.resolve(false);
  return new Promise(resolve => {
    const w = ok => {
      clearTimeout(t);
      resolve(ok);
    };
    const t = setTimeout(() => {
      const i = readyWaiters.indexOf(w);
      if (i >= 0) readyWaiters.splice(i, 1);
      resolve(false);
    }, ms);
    readyWaiters.push(w);
  });
}
function wakeWaiters(ok) {
  while (readyWaiters.length) readyWaiters.shift()(ok);
}
async function helperRequest(req) {
  req = String(req || '').trim();
  if (!/^(ps|steam \d{1,10}|window (min|restore|close) [1-9][\d,]*)$/.test(req)) return null;
  // If the helper crashes exactly during the request, it goes once to the restarted one
  for (let attempt = 0; attempt < 2; attempt++) {
    if (!(await whenReady(LIM.HELPER_READY_WAIT_MS)) || !helperWay) return null;
    const r = await askHelper(req);
    if (r || !restarting) return r;
  }
  return null;
}
function askHelper(req) {
  const id = nextId++;
  const [word, ...rest] = req.split(' ');
  return new Promise(resolve => {
    const timer = setTimeout(() => {
      pending.delete(id);
      resolve(null);
    }, LIM.HELPER_REQUEST_MS);
    if (timer.unref) timer.unref();
    pending.set(id, {
      rows: [],
      done: r => {
        clearTimeout(timer);
        pending.delete(id);
        resolve(r);
      }
    });
    helperWay([word, id, ...rest].join(' '));
  });
}
function failPending() {
  for (const p of [...pending.values()]) p.done(null);
}

// Popup guard in the Rust helper (popup-guard.js)
let popupLog = null; // gets the messages "HID …", "KEEP …", "BIG …"
function setPopupLog(fn) {
  popupLog = fn;
}
// armed for 25 s; names: game names whose dialogs stay. false = no helper
function helperPopup(names) {
  if (!helperWay) return false;
  const list = (names || [])
    .map(n =>
      String(n || '')
        .replace(/[\x00-\x1f\x7f]+/g, ' ')
        .trim()
        .slice(0, 120)
    )
    .filter(Boolean)
    .slice(0, 5);
  helperWay(['popup'].concat(list.join('\t')).join(' ').trim());
  return true;
}

function onAnswer(line) {
  if (line.startsWith('popup ')) {
    if (popupLog) popupLog(line.slice(6));
    return true;
  }
  if (line.startsWith('row ')) {
    const tab = line.indexOf('\t');
    const p = pending.get(Number(line.slice(4, tab)));
    if (p && tab > 0) p.rows.push(line.slice(tab + 1));
    return true;
  }
  const m = line.match(/^done (\d+) ?(.*)$/);
  if (!m) return false;
  const p = pending.get(Number(m[1]));
  if (p) p.done({ rows: p.rows, value: m[2] });
  return true;
}

// Helper output: "guide <window in front>", "guidelong <window in front>", "guidelongup";
// plus the answers to requests ("row …", "done …") and hints for the log ("note …")
function onOutput(onGuide, onLong, onLongEnd, onNote) {
  let rest = '';
  return d => {
    rest += String(d);
    const lines = rest.split(/\r?\n/);
    rest = lines.pop();
    for (const line of lines) {
      if (onAnswer(line)) continue;
      if (line.startsWith('note ')) {
        if (onNote) onNote(line.slice(5));
        continue;
      }
      const [w, fg] = line.trim().split(/\s+/);
      if (w === 'guide') onGuide(fg);
      else if (w === 'guidelong' && onLong) onLong(fg);
      else if (w === 'guidelongup' && onLongEnd) onLongEnd();
    }
  };
}

// Start the Rust helper. If it ends unexpectedly, onFail restarts it (see startGuideListener).
function startHelper(exe, onGuide, procs, hwnd, onLong, onLongEnd, onFail, log) {
  const [cmd, ...args] = Array.isArray(exe) ? exe : [exe]; // list: command with arguments (tests: Node script as a stand-in helper)
  const child = spawn(cmd, args, {
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: Object.assign({}, process.env, { IRIS_HWND: String(hwnd || ''), IRIS_PID: String(process.pid) })
  });
  let stopping = false,
    err = '';
  procs.push({
    kill: () => {
      stopping = true;
      try {
        child.stdin.end('quit\n');
      } catch (e) {
        /* already closed*/
      } // the helper resumes frozen processes and ends by itself
      const t = setTimeout(() => {
        try {
          child.kill();
        } catch (e) {
          /* gone*/
        }
      }, LIM.HELPER_QUIT_MS);
      if (t.unref) t.unref();
    }
  });
  child.stdout.on(
    'data',
    onOutput(onGuide, onLong, onLongEnd, l => log('[guide helper]', l))
  );
  child.stderr.on('data', d => {
    err = (err + d).slice(-500);
    log('[guide helper]', String(d).trim());
  });
  child.stdin.on('error', () => {
    /* helper gone; exit reports it*/
  });
  const way = line => {
    try {
      child.stdin.write(line + '\n');
    } catch (e) {
      /* exit reports it */
    }
  };
  child.on('error', e => {
    log('[guide helper] not startable:', e.message);
  });
  child.on('exit', code => {
    if (helperWay === way) {
      helperWay = null;
      failPending();
    }
    if (stopping) return;
    log('[guide helper] stopped unexpectedly (' + code + '), restarting', err.trim().split(/\r?\n/).pop() || '');
    if (sendLine === way) useWay(null);
    onFail();
  });
  useWay(way);
  helperWay = way;
  restarting = false;
  wakeWaiters(true);
  return child;
}

function startLinux(onGuide, streams, devices, onLong, onLongEnd) {
  let holdTimer = null,
    longFired = false;
  const open = new Set();
  const scan = () => {
    for (const dev of devices) {
      if (open.has(dev) || !fs.existsSync(dev)) continue;
      open.add(dev);
      let rest = Buffer.alloc(0);
      const st = fs.createReadStream(dev);
      streams.push(st);
      st.on('data', chunk => {
        rest = Buffer.concat([rest, chunk]);
        while (rest.length >= 8) {
          const value = rest.readInt16LE(4);
          const init = rest[6] & 0x80; // ignore init events when opening
          const type = rest[6] & 0x7f;
          const number = rest[7];
          if (!init && type === 1 && number === 8) {
            if (value === 1) {
              longFired = false;
              clearTimeout(holdTimer);
              holdTimer = setTimeout(() => {
                longFired = true;
                if (onLong) onLong();
              }, LONG_MS);
            } else {
              clearTimeout(holdTimer);
              if (!longFired) onGuide();
              else if (onLongEnd) onLongEnd();
            }
          }
          rest = rest.subarray(8);
        }
      });
      const done = () => open.delete(dev);
      st.on('error', done);
      st.on('close', done);
    }
  };
  scan();
  return setInterval(scan, 5000); // controllers plugged in later
}

function startGuideListener(onGuide, opts) {
  opts = opts || {};
  const procs = [],
    streams = [];
  let timer = null,
    last = 0,
    stopped = false;
  const fire = fg => {
    // debounce
    const now = Date.now();
    if (now - last < LIM.GUIDE_DEBOUNCE_MS) return;
    last = now;
    onGuide(fg);
  };
  let lastLong = 0;
  const fireLong = fg => {
    const now = Date.now();
    if (now - lastLong < LIM.GUIDE_LONG_DEBOUNCE_MS) return;
    lastLong = now;
    if (opts.onLong) opts.onLong(fg);
  };
  try {
    if (process.platform === 'win32' || opts.helperPath) {
      const log = opts.log || ((...a) => console.error(...a));
      const exe = opts.helperPath !== undefined ? opts.helperPath : helperPath();
      // Crash: restart after a short pause, but not endlessly (limits in limits.js; otherwise something is fundamentally wrong)
      const starts = [];
      const launch = () => {
        if (stopped) return;
        const now = Date.now();
        while (starts.length && now - starts[0] > LIM.HELPER_RESTART_WINDOW_MS) starts.shift();
        if (starts.length > LIM.HELPER_MAX_RESTARTS) {
          restarting = false;
          wakeWaiters(false);
          log('[guide helper] crashed too often, giving up');
          return;
        }
        starts.push(now);
        startHelper(
          exe,
          fire,
          procs,
          opts.hwnd,
          fireLong,
          opts.onLongEnd,
          () => {
            restarting = true;
            const t = setTimeout(launch, opts.restartMs || LIM.HELPER_RESTART_MS);
            if (t.unref) t.unref();
          },
          log
        );
      };
      if (exe) {
        log('[guide] using native helper', exe);
        launch();
      } else
        log(
          '[guide] iris-helper.exe not found: build it with build.bat (needs Rust); guide button, overlay and game control will not work'
        );
    } else if (process.platform === 'linux') {
      const devices = opts.devices || [0, 1, 2, 3].map(i => '/dev/input/js' + i);
      timer = startLinux(fire, streams, devices, fireLong, opts.onLongEnd);
    }
  } catch (e) {
    console.error('[guide]', e);
  }
  return () => {
    stopped = true;
    restarting = false;
    wakeWaiters(false);
    useWay(null);
    helperWay = null;
    failPending();
    procs.forEach(p => {
      try {
        p.kill();
      } catch (e) {}
    });
    streams.forEach(s => {
      try {
        s.destroy();
      } catch (e) {}
    });
    if (timer) clearInterval(timer);
  };
}

module.exports = { startGuideListener, guideCommand, helperRequest, helperPopup, setPopupLog, helperPath };
