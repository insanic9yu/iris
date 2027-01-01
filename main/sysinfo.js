// System values and process list for the phone remote (CPU, RAM, graphics card, ending processes).
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const WIN = process.platform === 'win32';
// These processes are never ended (system, shell, Iris itself)
const PROTECTED =
  /^(system|system idle process|registry|smss|csrss|wininit|winlogon|services|lsass|svchost|dwm|explorer|fontdrvhost|memcompression|memory compression|secure system|sihost|ctfmon|runtimebroker|taskhostw|searchhost|startmenuexperiencehost|shellexperiencehost|textinputhost|audiodg|spoolsv|wudfhost|conhost|init|systemd|kthreadd|sshd|xorg|xwayland|gnome-shell|plasmashell|kwin_wayland|kwin_x11)(\.exe)?$/i;
const OWN = path
  .basename(process.execPath)
  .replace(/\.exe$/i, '')
  .toLowerCase(); // Electron processes of Iris

const run = (cmd, args, ms) =>
  new Promise(res =>
    execFile(cmd, args, { windowsHide: true, timeout: ms || 6000, maxBuffer: 8e6 }, (e, out) => res(e ? '' : String(out)))
  );

// ---------- CPU ----------
let lastCpu = null,
  cpuPct = 0;
function cpuSample() {
  const t = os.cpus().reduce(
    (a, c) => {
      for (const k in c.times) a.total += c.times[k];
      a.idle += c.times.idle;
      return a;
    },
    { idle: 0, total: 0 }
  );
  if (lastCpu && t.total > lastCpu.total) cpuPct = Math.round(100 * (1 - (t.idle - lastCpu.idle) / (t.total - lastCpu.total)));
  lastCpu = t;
}
let cpuTimer = null;
function startCpu() {
  if (!cpuTimer) {
    cpuSample();
    cpuTimer = setInterval(cpuSample, 1500);
    if (cpuTimer.unref) cpuTimer.unref();
  }
}
function stopCpu() {
  if (cpuTimer) {
    clearInterval(cpuTimer);
    cpuTimer = null;
    lastCpu = null;
  }
}

// ---------- Graphics card (nvidia-smi, if present) ----------
let gpuCache = { at: 0, v: null },
  gpuMissing = false;
async function gpu() {
  if (gpuMissing) return null;
  if (Date.now() - gpuCache.at < 1500) return gpuCache.v;
  const out = await run(
    'nvidia-smi',
    ['--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu', '--format=csv,noheader,nounits'],
    4000
  );
  if (!out) {
    gpuMissing = true;
    return null;
  }
  const p = out
    .split(/\r?\n/)[0]
    .split(',')
    .map(s => s.trim());
  const n = i => (isFinite(+p[i]) ? +p[i] : null);
  gpuCache = { at: Date.now(), v: p.length >= 5 ? { name: p[0], util: n(1), memUsed: n(2), memTotal: n(3), temp: n(4) } : null };
  return gpuCache.v;
}

async function stats() {
  startCpu();
  const total = os.totalmem(),
    free = os.freemem();
  return {
    cpu: cpuPct,
    cpuName: (os.cpus()[0] || {}).model || '',
    cores: os.cpus().length,
    ramUsed: Math.round((total - free) / 1048576),
    ramTotal: Math.round(total / 1048576),
    gpu: await gpu(),
    uptime: Math.round(os.uptime())
  };
}

// ---------- Processes ----------
async function rawList() {
  const rows = [];
  if (WIN) {
    const out = await run('tasklist', ['/fo', 'csv', '/nh']);
    for (const line of out.split(/\r?\n/)) {
      const m = line.match(/^"([^"]+)","(\d+)","[^"]*","[^"]*","([\d.,\s ]+)\s*K"/);
      if (m) rows.push({ pid: +m[2], name: m[1], kb: +m[3].replace(/\D/g, '') });
    }
  } else {
    const out = await run('ps', ['-eo', 'pid=,rss=,comm=']);
    for (const line of out.split('\n')) {
      const m = line.trim().match(/^(\d+)\s+(\d+)\s+(.+)$/);
      if (m) rows.push({ pid: +m[1], name: m[3], kb: +m[2] });
    }
  }
  return rows;
}
const base = n => n.replace(/\.exe$/i, '');
const isProtected = n => PROTECTED.test(n) || base(n).toLowerCase() === OWN || /^(iris|irius)$/i.test(base(n));

// Grouped by program name, largest memory use first
async function procs() {
  const g = new Map();
  for (const r of await rawList()) {
    const k = r.name.toLowerCase();
    const e = g.get(k) || { name: base(r.name), key: r.name, count: 0, mb: 0, locked: isProtected(r.name) };
    e.count++;
    e.mb += r.kb / 1024;
    g.set(k, e);
  }
  return [...g.values()]
    .sort((a, b) => b.mb - a.mb)
    .slice(0, 60)
    .map(e => ({ name: e.name, count: e.count, mb: Math.round(e.mb), locked: e.locked }));
}

// End all processes of a program; the list is read fresh, protected ones stay off limits
async function kill(name) {
  name = String(name || '').slice(0, 120);
  if (!name) return { ok: false, error: 'No name' };
  const want = base(name).toLowerCase();
  const pids = (await rawList()).filter(r => base(r.name).toLowerCase() === want);
  if (!pids.length) return { ok: false, error: 'Not running' };
  if (pids.some(r => isProtected(r.name))) return { ok: false, error: 'Protected' };
  for (const r of pids) {
    if (WIN) await run('taskkill', ['/F', '/T', '/PID', String(r.pid)], 8000);
    else {
      try {
        process.kill(r.pid, 'SIGKILL');
      } catch (e) {}
    }
  }
  await new Promise(r => setTimeout(r, 600));
  const left = (await rawList()).filter(r => base(r.name).toLowerCase() === want).length;
  return { ok: left === 0, left };
}

module.exports = {
  _test: { isProtected },
  stats,
  procs,
  kill,
  startCpu,
  stopCpu
};
