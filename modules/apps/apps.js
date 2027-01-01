// Iris Apps: hand-picked open source apps that work with a controller out of the box (YouTube TV client …).
// Catalog: catalog.json in the repository insanic9yu/iris-apps (one entry per app, images next to it). Iris downloads the
// installer the entry names, from the GitHub release of the app's own project only, checks its SHA-256 against the
// catalog and runs it silently, like the Altstore runs repacks. The installed app goes into the library (store "App").
//
// Safety: the catalog may only name an installer of the app's own GitHub repository, with a fixed checksum (a new
// version of an app is a change to the catalog, reviewed like any other). The silent arguments are fixed per
// installer type here, never taken from the catalog. Apps that install for all users run through iris-elevate.exe
// (UAC), the others with the rights of the user.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const dl = require('../../dl');

const CATALOG_URL = 'https://raw.githubusercontent.com/insanic9yu/iris-apps/main/catalog.json';
const CATALOG_VERSIONS = [1]; // formats this code knows
const REFRESH_MS = 60 * 60e3; // ask at most once per hour
const CATEGORIES = ['video', 'music', 'streaming', 'social', 'tools'];

// Installer types: how Iris runs them silently and how they are removed again. scope "user": installs into the
// user's profile without admin rights; "machine": for all users, needs admin rights (UAC via iris-elevate.exe), only Inno.
const TYPES = {
  // NSIS, e.g. electron-builder ("VacuumTube-Setup.exe"); uninstaller "Uninstall <name>.exe" in the app folder
  nsis: { args: ['/S'], uninstallArgs: ['/S'], uninstaller: /^uninstall .+\.exe$/i },
  // Inno Setup; uninstaller unins000.exe in the app folder
  inno: {
    args: ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/SP-'],
    uninstallArgs: ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART'],
    uninstaller: /^unins\d+\.exe$/i
  }
};

// Where an app may put its program: only these roots, written as %NAME% at the start of "exe" in the catalog
const ROOTS = {
  LOCALAPPDATA: () => process.env.LOCALAPPDATA || '',
  PROGRAMFILES: () => process.env.ProgramFiles || '',
  'PROGRAMFILES(X86)': () => process.env['ProgramFiles(x86)'] || ''
};

const str = (v, max) => (typeof v === 'string' ? v : v == null ? '' : typeof v === 'number' ? String(v) : '').slice(0, max || 500);
const arr = v => (Array.isArray(v) ? v : []);
const obj = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);
const okId = id => /^[a-z0-9][a-z0-9-]{0,59}$/.test(id);
const okRepo = r => /^[A-Za-z0-9_.\-]{1,100}\/[A-Za-z0-9_.\-]{1,100}$/.test(r);
const okColor = c => /^#[0-9a-f]{6}$/i.test(c);

/**
 * Program path from the catalog ("%LOCALAPPDATA%\Programs\vacuumtube\VacuumTube.exe") → { root, rel } or null.
 * Only a known root, then a relative path to an .exe without "..", ":" or empty parts.
 */
function parseExe(s) {
  const m = /^%([A-Z()0-9]+)%[\\/](.+)$/i.exec(str(s, 300));
  if (!m) return null;
  const root = m[1].toUpperCase();
  if (!ROOTS[root]) return null;
  const parts = m[2].split(/[\\/]/);
  if (parts.some(p => !p || p === '.' || p === '..' || /[:*?"<>|]/.test(p))) return null;
  if (!/\.exe$/i.test(parts[parts.length - 1])) return null;
  return { root, rel: parts.join('\\') };
}
// Real path on this PC ('' if the root is unknown here)
function exePath(e) {
  const base = e && ROOTS[e.root] ? ROOTS[e.root]() : '';
  return base ? path.join(base, e.rel) : '';
}

// Installer address: only a release file of the app's own GitHub repository
function okInstallerUrl(u, repo) {
  let x;
  try {
    x = new URL(u);
  } catch (e) {
    return false;
  }
  if (x.protocol !== 'https:' || x.hostname !== 'github.com' || x.search || x.hash) return false;
  const p = x.pathname.split('/');
  // ['', owner, name, 'releases', 'download', tag, file]
  return (
    p.length === 7 &&
    (p[1] + '/' + p[2]).toLowerCase() === repo.toLowerCase() &&
    p[3] === 'releases' &&
    p[4] === 'download' &&
    !!p[5] &&
    /\.exe$/i.test(p[6])
  );
}

/**
 * @typedef {Object} IrisApp   One entry, as Iris uses it (normApp)
 * @property {string} id
 * @property {string} name
 * @property {string} category    one of CATEGORIES
 * @property {string} tagline     one sentence for the tile
 * @property {string} description
 * @property {string} color       brand color #rrggbb (tile)
 * @property {string} icon        image address (https)
 * @property {string[]} screenshots
 * @property {string} license
 * @property {string} repo        owner/name on GitHub (source code and releases)
 * @property {string} website
 * @property {string} version
 * @property {{url:string, sha256:string, size:number, type:string, scope:string}} installer
 * @property {{root:string, rel:string}} exe   program after the install
 */

/** Catalog entry → IrisApp, or null if it is incomplete or not allowed. base: address the relative images hang on */
function normApp(a, base) {
  a = obj(a);
  if (!a) return null;
  const id = str(a.id, 60);
  const repo = str(a.repo, 220);
  const ins = obj(a.installer);
  const exe = parseExe(a.exe);
  if (!okId(id) || !okRepo(repo) || !ins || !exe) return null;
  const type = str(ins.type, 20);
  const scope = str(ins.scope, 20);
  const url = str(ins.url, 600);
  const sha256 = str(ins.sha256, 64).toLowerCase();
  if (!TYPES[type] || !['user', 'machine'].includes(scope) || !okInstallerUrl(url, repo) || !/^[0-9a-f]{64}$/.test(sha256)) return null;
  // for all users only with Inno Setup: iris-elevate.exe only runs Inno's uninstaller (unins000.exe) with admin rights
  if (scope === 'machine' && type !== 'inno') return null;
  const img = u => {
    u = str(u, 400);
    if (!u) return '';
    try {
      const x = new URL(u, base || undefined);
      return x.protocol === 'https:' ? x.href : '';
    } catch (e) {
      return '';
    }
  };
  const site = str(a.website, 300);
  return {
    id,
    name: str(a.name, 80) || id,
    category: CATEGORIES.includes(a.category) ? a.category : 'tools',
    tagline: str(a.tagline, 120),
    description: str(a.description, 2000),
    color: okColor(str(a.color, 7)) ? a.color.toLowerCase() : '',
    icon: img(a.icon),
    screenshots: arr(a.screenshots).map(img).filter(Boolean).slice(0, 8),
    license: str(a.license, 60),
    repo,
    website: /^https:\/\//.test(site) ? site : '',
    version: str(a.version, 60),
    installer: { url, sha256, size: Number.isFinite(ins.size) && ins.size > 0 ? Math.round(ins.size) : 0, type, scope },
    exe
  };
}

/** Catalog file (text or object) → { version, updated, apps: IrisApp[], warning, skipped } */
function parseCatalog(input, base) {
  let j = input;
  if (typeof input === 'string' || Buffer.isBuffer(input)) {
    try {
      j = JSON.parse(String(input).replace(/^﻿/, ''));
    } catch (e) {
      throw new Error('The app catalog could not be read');
    }
  }
  j = obj(j);
  if (!j || !Array.isArray(j.apps)) throw new Error('The app catalog has an unknown format');
  const version = Number(j.catalogVersion);
  const warning = CATALOG_VERSIONS.includes(version)
    ? ''
    : 'The app catalog has a new format (version ' + (j.catalogVersion == null ? '?' : str(j.catalogVersion, 10)) + '); update Iris';
  const seen = new Set(),
    apps = [];
  let skipped = 0;
  for (const raw of j.apps) {
    const a = normApp(raw, base);
    if (!a || seen.has(a.id)) {
      skipped++;
      continue;
    }
    seen.add(a.id);
    apps.push(a);
  }
  return { version: Number.isFinite(version) ? version : 0, updated: str(j.updated, 40), apps, warning, skipped };
}

// ---------------- Loading the catalog (cache, at most once per hour) ----------------
// deps: { dir() → data folder, url? (address or local file path, for testing a catalog before it is published), fetch?, log?, now? }
function createCatalog(deps) {
  const log = deps.log || (() => {});
  const fetchImpl = deps.fetch || fetch;
  const now = deps.now || Date.now;
  const url = deps.url || CATALOG_URL;
  const local = !/^https:\/\//.test(url);
  const base = local ? '' : url;
  const file = () => path.join(deps.dir(), 'apps-catalog.json');
  const metaFile = () => path.join(deps.dir(), 'apps-catalog.meta.json');
  let mem = null,
    loading = null;

  function readMeta() {
    try {
      return JSON.parse(fs.readFileSync(metaFile(), 'utf8')) || {};
    } catch (e) {
      return {};
    }
  }
  function fromDisk() {
    try {
      return parseCatalog(fs.readFileSync(file(), 'utf8'), base);
    } catch (e) {
      return null;
    }
  }
  async function fromNet(have) {
    if (local) return parseCatalog(fs.readFileSync(url, 'utf8'), base);
    const meta = readMeta(),
      headers = { 'User-Agent': 'Iris', Accept: 'application/json' };
    if (have && meta.etag) headers['If-None-Match'] = meta.etag;
    let res;
    try {
      res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(30000) });
    } catch (e) {
      throw new Error('No connection to GitHub');
    }
    const etag = res.headers && res.headers.get ? res.headers.get('etag') || '' : '';
    if (res.status === 304 && have) {
      try {
        fs.writeFileSync(metaFile(), JSON.stringify(Object.assign(meta, { fetched: now() })));
      } catch (e) {}
      return have;
    }
    if (!res.ok) throw new Error('The app catalog is not reachable right now (' + res.status + ')');
    const txt = await res.text();
    const cat = parseCatalog(txt, base); // check first, then store
    try {
      fs.mkdirSync(deps.dir(), { recursive: true });
      fs.writeFileSync(file() + '.tmp', txt);
      fs.renameSync(file() + '.tmp', file());
      fs.writeFileSync(metaFile(), JSON.stringify({ fetched: now(), updated: cat.updated, etag }));
    } catch (e) {
      log('apps cache', String((e && e.message) || e));
    }
    return cat;
  }
  // { cat, from: net|cache, stale, error }  force: ask despite a fresh cache (at most every 60 s)
  function get(force) {
    if (loading) return loading;
    loading = (async () => {
      const meta = readMeta(),
        age = now() - (meta.fetched || 0);
      if (!mem && !local) mem = fromDisk();
      const fresh = !local && mem && age < REFRESH_MS && !(force && age > 60e3);
      if (fresh) return { cat: mem, from: 'cache', stale: false, error: '' };
      try {
        mem = await fromNet(mem);
        log('apps catalog', mem.apps.length, 'apps', mem.skipped ? mem.skipped + ' skipped' : '', local ? '(local file)' : '');
        return { cat: mem, from: 'net', stale: false, error: '' };
      } catch (e) {
        log('apps catalog failed', e.message);
        if (mem) return { cat: mem, from: 'cache', stale: true, error: e.message }; // an old state is better than none
        throw e;
      }
    })().finally(() => {
      loading = null;
    });
    return loading;
  }
  return { get };
}

// ---------------- Installing, updating, removing ----------------
// Flow: download the installer (dl.js: resume, retry, cancel) → check SHA-256 → run it silently (user: directly,
// machine: iris-elevate.exe) → the program must now exist → into the library. Updating runs the new installer over the old one.
// State per app in apps.json: { id: { version, exe, type, scope, installed } }.
function sha256File(file, signal) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256'),
      s = fs.createReadStream(file);
    const stop = () => {
      s.destroy();
      reject(Object.assign(new Error('Canceled'), { name: 'AbortError' }));
    };
    if (signal) signal.addEventListener('abort', stop, { once: true });
    s.on('data', d => h.update(d));
    s.on('error', reject);
    s.on('end', () => {
      if (signal) signal.removeEventListener('abort', stop);
      resolve(h.digest('hex'));
    });
  });
}
function rmrf(p) {
  try {
    fs.rmSync(p, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 });
  } catch (e) {}
}
// Run a program and wait for it (no window of its own: the installers run silently). Resolves with the exit code.
function runProgram(file, args, signal, timeoutMs) {
  return new Promise((resolve, reject) => {
    let done = false;
    const ch = spawn(file, args, { windowsHide: true, cwd: path.dirname(file) });
    const end = (fn, v) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', stop);
      fn(v);
    };
    const stop = () => {
      try {
        ch.kill();
      } catch (e) {}
      end(reject, Object.assign(new Error('Canceled'), { name: 'AbortError' }));
    };
    const timer = setTimeout(() => {
      try {
        ch.kill();
      } catch (e) {}
      end(reject, new Error('The installer did not finish within ' + Math.round(timeoutMs / 60000) + ' minutes'));
    }, timeoutMs);
    if (signal) signal.addEventListener('abort', stop, { once: true });
    ch.on('error', e => end(reject, e));
    ch.on('close', code => end(resolve, code));
  });
}
function errText(e) {
  const c = e && e.code;
  if (c === 'EACCES' || c === 'EPERM') return 'Iris may not write there (missing permission)';
  if (c === 'ENOSPC') return 'The drive is full';
  if (c === 'EBUSY') return 'A file is in use. Close the app and try again';
  return String((e && e.message) || e).slice(0, 300);
}

// deps: { dir() data folder, workDir() where installers are downloaded to, log, emit(state), addGame(g) → bool, removeGame(exe),
//         runElevated?(op, args) → {code} (iris-elevate.exe), run?(file, args, signal) → exit code, download? (dl.download), fetch?,
//         freeBytes?, exists?(file) }
function createInstaller(deps) {
  const log = deps.log || (() => {});
  const emit = deps.emit || (() => {});
  const download = deps.download || dl.download;
  const run = deps.run || ((file, args, signal) => runProgram(file, args, signal, 15 * 60e3));
  const exists = deps.exists || (f => fs.existsSync(f));
  const file = () => path.join(deps.dir(), 'apps.json');
  let db = null;
  const jobs = new Map(); // id → { phase, p, …, ctrl }

  function load() {
    if (db) return db;
    try {
      db = JSON.parse(fs.readFileSync(file(), 'utf8')) || {};
    } catch (e) {
      db = {};
    }
    if (typeof db !== 'object' || Array.isArray(db)) db = {};
    return db;
  }
  function save() {
    try {
      fs.mkdirSync(deps.dir(), { recursive: true });
      fs.writeFileSync(file() + '.tmp', JSON.stringify(db, null, 1));
      fs.renameSync(file() + '.tmp', file());
    } catch (e) {
      log('apps save', e.message);
    }
  }
  // installed through Iris? (the program must still be there)
  function installed(id) {
    const r = load()[id];
    return r && r.exe && exists(r.exe) ? r : null;
  }
  function pub(id) {
    const j = jobs.get(id),
      r = installed(id);
    return Object.assign(
      { id, installed: !!r, version: r ? r.version : '', exe: r ? r.exe : '' },
      j
        ? { phase: j.phase, p: j.p || 0, got: j.got || 0, total: j.total || 0, speed: j.speed || 0, eta: j.eta || 0, error: j.error || '' }
        : { phase: r ? 'installed' : 'none' }
    );
  }
  function set(id, patch) {
    const j = Object.assign(jobs.get(id) || {}, patch);
    jobs.set(id, j);
    emit(pub(id));
  }
  // new version in the catalog?
  function updateFor(app) {
    const r = installed(app.id);
    return !!(r && app.version && app.version !== r.version);
  }
  const busy = id => {
    const j = jobs.get(id);
    return !!(j && /^(downloading|verifying|installing)$/.test(j.phase));
  };

  // Run the installer silently; machine-wide ones through iris-elevate.exe (UAC). Returns the exit code.
  async function runInstaller(app, setup, signal) {
    const t = TYPES[app.installer.type];
    if (app.installer.scope === 'user') return run(setup, t.args, signal);
    if (!deps.runElevated) throw new Error('This app installs for all users, that needs iris-elevate.exe');
    const r = await deps.runElevated('setup', [setup, path.dirname(setup), t.args.join(' '), '', '', '', '']);
    if (r.code === 1223) throw new Error('Windows did not allow the install (admin rights declined)');
    if (r.code === 9997) throw new Error('Iris refused to run this installer');
    return r.code;
  }

  /** Install or update. app: IrisApp from the catalog. Runs in the background; state via emit */
  function install(app) {
    if (!app || !TYPES[app.installer.type]) throw new Error('This app can not be installed here');
    if (busy(app.id)) return pub(app.id);
    const exe = exePath(app.exe);
    if (!exe) throw new Error('This app can not be installed on this PC');
    const ctrl = new AbortController();
    const prev = installed(app.id);
    jobs.set(app.id, { phase: 'downloading', p: 0, error: '', ctrl });
    emit(pub(app.id));
    const work = path.join(deps.workDir(), app.id);
    const part = path.join(work, 'setup.exe.part'),
      setup = path.join(work, 'setup.exe');
    (async () => {
      try {
        fs.mkdirSync(work, { recursive: true });
        // Space: the installer plus about three times that installed
        dl.ensureSpace([{ dir: work, bytes: Math.round((app.installer.size || 200 * 1048576) * 4) }], deps.freeBytes);
        log('apps download', app.id, app.installer.url);
        await download({
          getUrl: () => app.installer.url,
          part,
          signal: ctrl.signal,
          headers: { 'User-Agent': 'Iris' },
          fetch: deps.fetch,
          lookup: deps.lookup,
          delay: deps.retryDelay ? () => deps.retryDelay : undefined,
          onProgress: x =>
            set(app.id, {
              phase: 'downloading',
              p: x.total ? Math.min(0.99, x.got / x.total) : 0,
              got: x.got,
              total: x.total,
              speed: x.speed,
              eta: x.eta
            })
        });
        set(app.id, { phase: 'verifying', p: 1 });
        const sha = await sha256File(part, ctrl.signal);
        if (sha !== app.installer.sha256) {
          rmrf(part);
          throw new Error('The download does not match the catalog (checksum). It was deleted, please try again');
        }
        rmrf(setup);
        fs.renameSync(part, setup);
        set(app.id, { phase: 'installing', p: 1 });
        log('apps install', app.id, app.version, app.installer.type, app.installer.scope);
        const code = await runInstaller(app, setup, ctrl.signal);
        if (code !== 0) throw new Error('The installer stopped with code ' + code);
        if (!exists(exe)) throw new Error('The install finished, but ' + path.basename(exe) + ' is not where the catalog says');
        load()[app.id] = {
          version: app.version,
          exe,
          type: app.installer.type,
          scope: app.installer.scope,
          name: app.name,
          installed: Date.now()
        };
        save();
        let added = false;
        if (!prev && deps.addGame) {
          try {
            added = !!deps.addGame({ name: app.name, exe, dir: path.dirname(exe), store: 'App' });
          } catch (e) {
            log('apps library', e.message);
          }
        }
        rmrf(work);
        log('apps installed', app.id, app.version, exe);
        jobs.delete(app.id);
        emit(Object.assign(pub(app.id), { done: prev ? 'updated' : 'installed', added }));
      } catch (e) {
        const canceled = e && e.name === 'AbortError';
        if (canceled || fs.existsSync(setup)) rmrf(work); // a finished download is not kept: it is quick to fetch again
        log('apps install failed', app.id, canceled ? 'canceled' : e && e.message);
        set(app.id, { phase: canceled ? 'canceled' : 'error', error: canceled ? '' : errText(e) });
      }
    })();
    return pub(app.id);
  }
  function cancel(id) {
    const j = jobs.get(id);
    if (!j || !j.ctrl) throw new Error('Nothing to cancel');
    if (j.phase === 'installing' && (load()[id] || {}).scope === 'machine') throw new Error('The install is already running');
    j.ctrl.abort();
    return { ok: true };
  }
  // Uninstaller of an installed app: in the folder of its program, with the name its installer type uses
  function uninstallerOf(r) {
    const t = TYPES[r.type];
    if (!t) return '';
    const dir = path.dirname(r.exe);
    let names = [];
    try {
      names = fs.readdirSync(dir);
    } catch (e) {}
    const n = names.filter(x => t.uninstaller.test(x)).sort()[0];
    return n ? path.join(dir, n) : '';
  }
  /** Remove: run the app's own uninstaller silently, take it out of the library */
  async function uninstall(id) {
    const r = load()[id];
    if (!r) throw new Error('This app was not installed through Iris');
    if (busy(id)) throw new Error('The app is being installed right now');
    if (exists(r.exe)) {
      const un = uninstallerOf(r);
      if (!un) throw new Error('The uninstaller of this app was not found. Remove it in the Windows settings');
      set(id, { phase: 'removing', p: 0 });
      try {
        let code;
        if (r.scope === 'user') code = await run(un, TYPES[r.type].uninstallArgs);
        else {
          if (!deps.runElevated) throw new Error('Removing this app needs iris-elevate.exe');
          code = (await deps.runElevated('uninstall', [path.dirname(r.exe), un])).code;
          if (code === 1223) throw new Error('Windows did not allow the removal (admin rights declined)');
        }
        if (code !== 0) throw new Error('The uninstaller stopped with code ' + code);
      } catch (e) {
        jobs.delete(id);
        emit(pub(id));
        throw new Error(errText(e));
      }
    }
    if (deps.removeGame) {
      try {
        deps.removeGame(r.exe);
      } catch (e) {}
    }
    delete db[id];
    save();
    jobs.delete(id);
    log('apps uninstalled', id);
    emit(pub(id));
    return pub(id);
  }
  // Which app installed through Iris belongs to this program? (Library → "Uninstall game")
  function idForExe(exe) {
    if (!exe) return '';
    const want = path.resolve(String(exe)).toLowerCase();
    return Object.keys(load()).find(id => db[id].exe && path.resolve(db[id].exe).toLowerCase() === want) || '';
  }
  return { install, cancel, uninstall, idForExe, state: pub, updateFor, installed, busy: () => [...jobs.keys()].some(busy) };
}

module.exports = {
  CATALOG_URL,
  CATALOG_VERSIONS,
  CATEGORIES,
  TYPES,
  parseExe,
  exePath,
  okInstallerUrl,
  normApp,
  parseCatalog,
  createCatalog,
  createInstaller
};
