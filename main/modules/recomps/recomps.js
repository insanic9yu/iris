// Recomps: native PC versions of console games, listed, installed and started directly in Iris.
// Catalog: https://recomplauncher.com/pc-catalog.json (source of the list, no sign-in). The web version pc-catalog-web.json
// is stripped down ("lite": without assets, files, boot, support, needs) and is no good for installing. This is not an officially
// documented API: everything here is built defensively (fields may be missing, types may differ, catalogVersion is checked).
// The games themselves come from the GitHub releases of the respective projects; Iris never downloads ROMs or game copies.
// Windows only. Own code based on the data format (nothing taken from the RecompLauncher).
'use strict';
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const CATALOG_URL = 'https://recomplauncher.com/pc-catalog.json';
const MEDIA_BASE = 'https://recompstore.com'; // relative image paths (/media/…) in the catalog
const CATALOG_VERSIONS = [1]; // formats this code knows
const REFRESH_MS = 60 * 60e3; // ask at most once per hour
const GH = 'https://github.com/';

/**
 * @typedef {Object} RecompFiles   How the game gets the player's copy (boot.files)
 * @property {'self'|'flag'|'folder'|'none'|string} how   self: asks in its own menu · flag: launch argument · folder: put a file into a folder
 * @property {string} flag      e.g. "--rom" (for how = flag)
 * @property {string} folder    folder relative to the install (for how = folder; "." = install folder)
 * @property {string} accepts   file | iso | folder …
 * @property {string} what      text for the player: which file
 * @property {string[]} contains  expected file names (for folder: the file must have this name)
 * @property {boolean} extract  must be unpacked/converted first (xdvdfs …)
 * @property {boolean} env      is passed through an environment variable
 */
/**
 * @typedef {Object} RecompApp     One entry, as Iris uses it (normApp)
 * @property {string} id
 * @property {string} game        name of the original game (title in Iris)
 * @property {string} project     project name (subtitle, e.g. "Zelda 64: Recompiled")
 * @property {string} origin      console of origin (n64, gc …)
 * @property {string} repo        owner/name on GitHub
 * @property {string} version
 * @property {string} tag
 * @property {string} released
 * @property {string} size
 * @property {string} needs
 * @property {string} author
 * @property {string} license
 * @property {string} blurb
 * @property {string[]} tags
 * @property {string} genre
 * @property {{igdb:number, name:string, url:string, summary:string, series:string, platforms:string[], released:string}|null} about
 * @property {{cover:string, hero:string, logo:string, icon:string}} art   images from the catalog (fallback only)
 * @property {string[]} systems
 * @property {{pattern:string, name:string, sha256:string, scan:string}|null} win   Windows download
 * @property {{start:string, startIs:string, kind:string, files:RecompFiles|null, note:string, settings:Object|null, prepare:string}} boot
 * @property {{easy:string, prepare:string}} support
 * @property {boolean} archived
 */

const str = (v, max) => (typeof v === 'string' ? v : v == null ? '' : typeof v === 'number' ? String(v) : '').slice(0, max || 500);
const arr = v => (Array.isArray(v) ? v : []);
const obj = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);
const okId = id => /^[A-Za-z0-9][A-Za-z0-9_.\-]{0,99}$/.test(id);
const okRepo = r => /^[A-Za-z0-9_.\-]{1,100}\/[A-Za-z0-9_.\-]{1,100}$/.test(r);
const okImg = u => {
  try {
    const x = new URL(u);
    return x.protocol === 'https:';
  } catch (e) {
    return false;
  }
};
// Image address: absolute (https) or relative to the catalog's image server
const img = u => {
  u = typeof u === 'string' ? u : '';
  if (/^\/[^/]/.test(u)) u = MEDIA_BASE + u;
  return okImg(u) ? u : '';
};

// ---------- Launcher recipe (catalog field "launcher") ----------
// Many entries have no "boot" but a "launcher" recipe: start program, launch arguments with placeholders and which file or
// folder the player brings. Some also have a "prepare" step: a program from the download that builds the game from the
// player's copy, once. Iris takes only recipes without setup, environment variables or more than one required file or
// folder. Programs must be an .exe inside the game folder; arguments go to it directly, never to a shell.
// Placeholders: {game} / {input:id} the player's copy, {install} the game folder, {data} <game folder>\iris-data.
const LAUNCHER_CANT = ['setup', 'files.env', 'files.contains', 'makes'];
const safeRel = p => typeof p === 'string' && p.length < 200 && !/^[\\/]|:|(^|[\\/])\.\.([\\/]|$)/.test(p);
// The preparation step of a recipe, or null if Iris will not run it. Options: only those the project switches on by
// default and that need no extra consent: none with an own license, none for one graphics card, nothing from archive.org.
function prepareStep(p, known) {
  if (!p || p.env) return null;
  const program = [].concat(p.program || []).find(x => safeRel(x) && /\.exe$/i.test(x));
  if (!program) return null;
  let args = arr(p.args);
  for (const o of arr(p.options)) {
    if (!obj(o) || !o.default || o.license || o.gpu || (o.os && !arr(o.os).includes('windows'))) continue;
    if (/archive\.org/i.test(str(o.label, 600) + str(o.note, 600))) continue;
    args = args.concat(arr(o.args));
  }
  const done = arr(p.done);
  const bad = x => typeof x !== 'string' || x.length > 300 || (x.match(/\{[^{}]*\}/g) || []).some(h => !known.includes(h));
  if (args.length > 60 || args.some(bad) || done.length > 20 || done.some(x => bad(x) || !/^\{(install|data)\}/.test(x))) return null;
  const seconds = Number(p.timeout) > 0 ? Math.min(Number(p.timeout), 6 * 3600) : 3 * 3600;
  return { program: program.replace(/\\/g, '/'), args, done, label: str(p.label, 200), timeout: seconds };
}
/** @returns {Object|null} boot data like normApp makes it from "boot", or null if Iris cannot use the recipe */
function launcherBoot(a) {
  const l = obj(a.launcher);
  if (!l || l.games || a.setup_required) return null;
  if (arr(l.requires).some(r => LAUNCHER_CANT.includes(r))) return null;
  const s = obj(l.start);
  if (!s || s.env) return null;
  const start = [].concat(s.program || []).find(p => safeRel(p) && /\.exe$/i.test(p));
  if (!start) return null;
  const args = arr(s.args);
  if (args.length > 40 || args.some(x => typeof x !== 'string' || x.length > 300)) return null;
  const game = obj(l.game);
  const inputs = arr(l.inputs).filter(i => obj(i) && typeof i.id === 'string');
  const required = inputs.filter(i => !i.optional);
  if (required.length > 1 || (!game && !required.length && inputs.length > 1)) return null; // several files
  const main = required[0] || (game ? null : inputs[0]);
  // the argument names that stand for the player's copy
  const copy = ['{game}'].concat(main ? ['{input:' + main.id + '}'] : []);
  const known = copy.concat(
    ['{install}', '{data}'],
    inputs.filter(i => i !== main).map(i => '{input:' + i.id + '}')
  );
  if (args.some(x => (x.match(/\{[^{}]*\}/g) || []).some(h => !known.includes(h)))) return null;
  let prep = null;
  if (l.prepare) {
    prep = prepareStep(obj(l.prepare), known);
    if (!prep) return null;
  }
  const wanted = args.concat(prep ? prep.args : []).some(x => copy.some(h => x.includes(h)));
  const types = main ? arr(main.formats).map(f => f && f.type) : [];
  const kind = game ? str(game.kind, 20) : types.includes('folder') ? (types.includes('file') ? 'iso_or_folder' : 'folder') : 'file';
  const accepts = kind === 'folder' ? 'folder' : kind === 'iso_or_folder' ? 'iso or folder' : kind === 'iso' ? 'iso' : 'file';
  const what = str((game && game.label) || (main && main.label), 600);
  return {
    start: start.replace(/\\/g, '/'),
    startIs: '',
    kind: '',
    note: '',
    settings: null,
    prepare: '',
    prep,
    args,
    copy,
    launcher: true,
    files: {
      how: wanted ? 'args' : game || main ? 'self' : 'none',
      flag: '',
      folder: '',
      accepts,
      what,
      contains: [],
      extract: false,
      env: false
    }
  };
}
// The catalog lists "Controller", "Controller support" … as a feature. "Controller Pak saves" is a memory card.
const padNamed = a =>
  arr(a.features)
    .concat(arr(a.tags))
    .some(t => typeof t === 'string' && /controller(?! pak)|gamepad/i.test(t));

// Launch arguments from a template: placeholders filled in. An argument whose file is not there is left out, together
// with the option right before it ("--disc2", "{input:disc2}").
function fillArgs(args, copy, values) {
  const out = [];
  for (const x of args) {
    let missing = false;
    const y = x.replace(/\{[^{}]*\}/g, h => {
      const v = copy.includes(h) ? values.rom : h === '{install}' ? values.install : h === '{data}' ? values.data : '';
      if (!v) missing = true;
      return v || '';
    });
    if (!missing) out.push(y);
    else if (/^\{[^{}]*\}$/.test(x) && out.length && /^-[^=]*$/.test(out[out.length - 1])) out.pop();
  }
  return out;
}

/** @returns {RecompApp|null} */
function normApp(a) {
  a = obj(a);
  if (!a) return null;
  const id = str(a.id, 100);
  if (!okId(id)) return null;
  const assets = obj(a.assets) || {};
  const files = obj(a.files) || {};
  const wf = obj(files.windows);
  const b = obj(a.boot) || {};
  const f = obj(b.files);
  const sup = obj(a.support) || {};
  const ab = obj(a.about);
  const pattern = str(assets.windows, 300);
  // "launcher" is used without "boot", and where "boot" only says that the developer's preparation step is needed
  const recipe = !b.start || (sup.prepare && obj(a.launcher) && a.launcher.prepare) ? launcherBoot(a) : null;
  if (recipe) recipe.note = str(b.player_note, 600);
  return {
    controller: padNamed(a),
    id,
    game: str(a.game, 200) || str(a.name, 200) || id,
    project: str(a.name, 200),
    origin: str(a.origin, 20).toLowerCase(),
    repo: okRepo(str(a.repo, 220)) ? str(a.repo, 220) : '',
    version: str(a.version, 80),
    tag: str(a.tag, 120),
    released: str(a.released, 40),
    size: str(a.size, 40),
    needs: str(a.needs, 600),
    author: str(a.author, 120),
    license: str(a.license, 80),
    blurb: str(a.blurb, 600),
    tags: arr(a.tags)
      .filter(t => typeof t === 'string')
      .slice(0, 12),
    genre: str(a.genre, 60),
    about: ab
      ? {
          igdb: Number.isInteger(ab.igdb) && ab.igdb > 0 ? ab.igdb : 0,
          name: str(ab.name, 200),
          url: str(ab.url, 300),
          summary: str(ab.summary, 2000),
          series: str(ab.series, 120),
          platforms: arr(ab.platforms)
            .filter(p => typeof p === 'string')
            .slice(0, 12),
          released: str(ab.released, 40)
        }
      : null,
    art: { cover: img(a.cover), hero: img(a.hero), logo: img(a.logo), icon: img(a.icon) },
    systems: arr(a.systems).filter(s => typeof s === 'string'),
    win:
      pattern || (wf && wf.name)
        ? {
            pattern,
            name: wf ? str(wf.name, 300) : '',
            sha256: wf && /^[0-9a-f]{64}$/i.test(str(wf.sha256)) ? str(wf.sha256).toLowerCase() : '',
            scan: wf ? str(wf.scan, 20) : ''
          }
        : null,
    boot: recipe || {
      start: str(b.start, 200),
      startIs: str(b.start_is, 20),
      kind: str(b.kind, 20),
      note: str(b.player_note, 600),
      settings: obj(b.settings),
      prepare: b.setup || b.installer ? 'setup' : '',
      files: f
        ? {
            how: str(f.how, 20),
            flag: str(f.flag, 40),
            folder: str(f.folder, 120),
            accepts: str(f.accepts, 40),
            what: str(f.what, 600),
            contains: arr(f.contains)
              .filter(c => typeof c === 'string')
              .slice(0, 8),
            extract: !!f.extract,
            env: !!f.env
          }
        : null
    },
    support: { easy: str(sup.easy_setup, 20), prepare: str(sup.prepare, 20) },
    archived: !!(a.archived || a.soon)
  };
}

/**
 * Catalog file (text or object) → { version, updated, apps: RecompApp[], warning }
 * Unknown catalogVersion: try anyway, but with a notice. No apps field: error.
 */
function parseCatalog(input) {
  let j = input;
  if (typeof input === 'string' || Buffer.isBuffer(input)) {
    try {
      j = JSON.parse(String(input).replace(/^﻿/, ''));
    } catch (e) {
      throw new Error('The recomp catalog could not be read');
    }
  }
  j = obj(j);
  if (!j || !Array.isArray(j.apps)) throw new Error('The recomp catalog has an unknown format');
  // stripped-down version (display only): useless without download and launch data
  const full = j.apps.some(a => a && typeof a === 'object' && (a.assets || a.boot || a.files));
  if (j.apps.length && !full) throw new Error('The recomp catalog came without download data (slim version)');
  const version = Number(j.catalogVersion);
  const warning = CATALOG_VERSIONS.includes(version)
    ? ''
    : 'The recomp catalog has a new format (version ' +
      (j.catalogVersion == null ? '?' : str(j.catalogVersion, 10)) +
      '); some games may be missing';
  const seen = new Set(),
    apps = [];
  for (const raw of j.apps) {
    const a = normApp(raw);
    if (!a || seen.has(a.id)) continue;
    seen.add(a.id);
    apps.push(a);
  }
  return { version: Number.isFinite(version) ? version : 0, platform: str(j.platform, 20), updated: str(j.updated, 40), apps, warning };
}

// ---------------- Filter: only games that are easy to install ("Easy Setup") ----------------
// Adjust here. Returns '' (fits) or the reason why not. Version 1:
//  - Windows download as .zip and a launch .exe (boot.start)
//  - no preparation step (support.prepare) and no setup/installer/script
//  - the player's copy is at most a single file (ROM or disc image), nothing to convert,
//    no multiple discs, no keys, no BIOS, no license file
const MULTI =
  /\b(two|three|four|five|both|all|\d)\b[^.]{0,40}\b(discs?|disc images|isos?|images|cartridges|roms|files)\b|\bdiscs\b|\bmulti-?disc/i;
const KEYS = /\b(key|keys|license file|licen[cs]e|firmware|bios|prod\.keys|title\.keys|dump of|save file)\b/i;
/** @param {RecompApp} a */
function easyReason(a) {
  if (!a) return 'no entry';
  if (a.archived) return 'archived or not released yet';
  if (!a.systems.includes('windows')) return 'no Windows version';
  if (!a.win || !(a.win.name || a.win.pattern)) return 'no Windows download';
  if (!/\.zip$/i.test(a.win.name || a.win.pattern)) return 'download is not a zip';
  if (!a.repo || !(a.tag || a.version)) return 'no GitHub release';
  if (!a.boot.start || !/\.exe$/i.test(a.boot.start)) return 'no start program';
  // for the launcher recipe, launcherBoot has already left out everything with a preparation step
  if (a.support.prepare && !a.boot.launcher) return 'needs a preparation step';
  if (a.boot.prepare || a.boot.kind === 'installer' || a.boot.kind === 'not-a-game' || a.boot.kind === 'source') return 'needs a setup';
  if (a.boot.startIs === 'script') return 'starts through a script';
  const f = a.boot.files;
  if (!f || !['self', 'flag', 'folder', 'none', 'args'].includes(f.how)) return 'unclear how the game gets your copy';
  // a folder as the player's copy: fine if the game asks for it itself or gets its path; Iris does not copy folders
  const dir = takesFolder(f.accepts);
  if (f.how !== 'none' && !['file', 'iso'].includes(f.accepts) && !(dir && f.how !== 'folder')) return 'needs a folder or several files';
  if (f.extract || f.env) return 'needs a special format';
  if ((f.how === 'flag' && !f.flag) || (f.how === 'folder' && !f.folder)) return 'incomplete boot data';
  // a folder holds all the files the game wants, so "files" in its description is no reason
  if (!dir && (MULTI.test(f.what) || MULTI.test(a.needs))) return 'needs several discs or files';
  if (KEYS.test(f.what) || KEYS.test(a.needs)) return 'needs keys, a BIOS or a license file';
  return '';
}
const isEasy = a => easyReason(a) === '';
function takesFolder(accepts) {
  return /^(folder|(folder|iso|file) or (folder|iso|file))$/.test(accepts || '') && /folder/.test(accepts);
}

// ---------------- Download address ----------------
// GitHub release: https://github.com/<repo>/releases/download/<tag>/<file>. Checked against the real catalog:
//  - files.windows.name is the real file name of the current version (first)
//  - in the pattern (assets.windows) * sometimes stands for the version (1.2.2), sometimes for the tag (v1.2.2): try both
// Direct release links (no API) → no API rate limit.
/** @param {RecompApp} a @returns {string[]} */
function downloadUrls(a) {
  if (!a || !a.repo || !a.win) return [];
  const tag = a.tag || a.version;
  if (!tag) return [];
  const names = [];
  const add = n => {
    n = String(n || '');
    if (n && !n.includes('*') && !/[\\/]/.test(n) && !names.includes(n)) names.push(n);
  };
  add(a.win.name);
  if (a.win.pattern) {
    if (a.version) add(a.win.pattern.replace(/\*/g, a.version));
    if (a.tag) add(a.win.pattern.replace(/\*/g, a.tag));
    if (a.version && !a.version.startsWith('v')) add(a.win.pattern.replace(/\*/g, 'v' + a.version));
    if (!a.win.pattern.includes('*')) add(a.win.pattern);
  }
  return names.map(n => GH + a.repo + '/releases/download/' + encodeURIComponent(tag) + '/' + encodeURIComponent(n));
}

// ---------------- Loading the catalog (cache, at most once per hour) ----------------
// deps: { dir() → data folder, fetch?, log?, now? }
function createCatalog(deps) {
  const log = deps.log || (() => {});
  const fetchImpl = deps.fetch || fetch;
  const now = deps.now || Date.now;
  const file = () => path.join(deps.dir(), 'recomps-catalog.json');
  const metaFile = () => path.join(deps.dir(), 'recomps-catalog.meta.json');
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
      return parseCatalog(fs.readFileSync(file(), 'utf8'));
    } catch (e) {
      return null;
    }
  }
  // ~10 MB: ask with ETag; unchanged (304) → keep using the stored file
  async function fromNet(have) {
    const meta = readMeta(),
      headers = { 'User-Agent': 'Iris', Accept: 'application/json' };
    if (have && meta.etag) headers['If-None-Match'] = meta.etag;
    let res;
    try {
      res = await fetchImpl(CATALOG_URL, { headers, signal: AbortSignal.timeout(60000) });
    } catch (e) {
      throw new Error('No connection to recomplauncher.com');
    }
    const etag = res.headers && res.headers.get ? res.headers.get('etag') || '' : '';
    if (res.status === 304 && have) {
      try {
        fs.writeFileSync(metaFile(), JSON.stringify(Object.assign(meta, { fetched: now() })));
      } catch (e) {}
      return have;
    }
    if (!res.ok) throw new Error('The recomp catalog is not reachable right now (' + res.status + ')');
    const txt = await res.text();
    const cat = parseCatalog(txt); // check first, then store
    try {
      fs.mkdirSync(deps.dir(), { recursive: true });
      fs.writeFileSync(file() + '.tmp', txt);
      fs.renameSync(file() + '.tmp', file());
      fs.writeFileSync(metaFile(), JSON.stringify({ fetched: now(), updated: cat.updated, etag }));
    } catch (e) {
      log('recomps cache', String((e && e.message) || e));
    }
    return cat;
  }
  // { cat, from: net|cache, stale, error }  force: ask despite a fresh cache (at most every 60 s)
  function get(force) {
    if (loading) return loading;
    loading = (async () => {
      const meta = readMeta(),
        age = now() - (meta.fetched || 0);
      if (!mem) mem = fromDisk();
      const fresh = mem && age < REFRESH_MS && !(force && age > 60e3);
      if (fresh) return { cat: mem, from: 'cache', stale: false, error: '' };
      try {
        mem = await fromNet(mem);
        log('recomps catalog', mem.apps.length, 'apps', mem.updated);
        return { cat: mem, from: 'net', stale: false, error: '' };
      } catch (e) {
        log('recomps catalog failed', e.message);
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
// Flow: resolve the download address (direct release links, the first that answers) → check space → download (dl.js: resume,
// retry, cancel) → check SHA-256 (if the catalog names one) → unpack into a temp folder with an ASCII name
// (tar.exe fails on folders with special characters) → check paths (nothing outside, no links) → move into place.
// Updating copies the new files over the old install: saves and settings in the game folder stay.
// State per game in recomps.json: { id: { version, tag, dir, exe, rom, game, installed } }.
const crypto = require('crypto');
const dl = require('../../dl');

// Folder name from the game name: readable, without characters Windows forbids
function folderName(game, id) {
  const n = String(game || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '');
  return (n && !/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(n) ? n : String(id)).slice(0, 80);
}
function parseSize(s) {
  const m = /([\d.,]+)\s*(KB|MB|GB|TB)/i.exec(String(s || ''));
  if (!m) return 0;
  return Math.round(parseFloat(m[1].replace(',', '.')) * { KB: 1024, MB: 1048576, GB: 1073741824, TB: 1099511627776 }[m[2].toUpperCase()]);
}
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
// Check everything below dir: no symbolic links/junctions, everything inside dir
function checkTree(dir) {
  const root = fs.realpathSync(dir);
  const walk = d => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      const st = fs.lstatSync(p);
      if (st.isSymbolicLink()) throw new Error('The download contains a link, it was not installed');
      const rel = path.relative(root, fs.realpathSync(p));
      if (!rel || rel.startsWith('..') || path.isAbsolute(rel))
        throw new Error('The download contains files outside its folder, it was not installed');
      if (st.isDirectory()) walk(p);
    }
  };
  walk(root);
}
// Is everything in one single subfolder (zip with a main folder)? Then that is the real root
function rootOf(dir, start) {
  if (fs.existsSync(path.join(dir, start))) return dir;
  const ents = fs.readdirSync(dir, { withFileTypes: true });
  if (ents.length === 1 && ents[0].isDirectory() && fs.existsSync(path.join(dir, ents[0].name, start))) return path.join(dir, ents[0].name);
  return '';
}
function copyOver(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name),
      d = path.join(dst, e.name);
    if (e.isDirectory()) copyOver(s, d);
    else fs.copyFileSync(s, d);
  }
}
function rmrf(p) {
  try {
    fs.rmSync(p, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 });
  } catch (e) {}
}
function errText(e) {
  const c = e && e.code;
  if (c === 'EACCES' || c === 'EPERM')
    return 'Iris may not write there (missing permission). Close the game if it is running and try again';
  if (c === 'ENOSPC') return 'The drive is full';
  if (c === 'EBUSY') return 'A file is in use. Close the game and try again';
  return String((e && e.message) || e).slice(0, 300);
}

const BUSY = /^(resolving|downloading|verifying|extracting|preparing)$/;
// Runs a program without a shell and without a console window; resolves on exit code 0. Cancel and timeout end the
// whole process tree. onLine: the last line it printed, at most twice a second (progress and the reason of an error).
function runProgram(program, args, { cwd, signal, timeout, onLine }) {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let last = '',
      sent = 0,
      why = null;
    const read = chunk => {
      const lines = String(chunk)
        .split(/[\r\n]+/)
        .filter(l => l.trim());
      if (!lines.length) return;
      last = lines[lines.length - 1].trim().slice(0, 200);
      if (Date.now() - sent > 500) {
        sent = Date.now();
        onLine(last);
      }
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    const stop = reason => {
      why = reason;
      if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true });
      else child.kill();
    };
    const onAbort = () => stop(Object.assign(new Error('Canceled'), { name: 'AbortError' }));
    const timer = setTimeout(() => stop(new Error('The preparation took too long and was stopped')), timeout);
    signal.addEventListener('abort', onAbort, { once: true });
    const end = err => {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      if (err) reject(err);
      else resolve();
    };
    child.on('error', e => end(why || e));
    child.on('close', code =>
      end(why || (code === 0 ? null : new Error('Preparation failed' + (last ? ': ' + last : ' (code ' + code + ')'))))
    );
  });
}

// deps: { dir() data folder, gamesDir() e.g. C:\Games\Recomps, log, emit(state), extract(zip, dest), addGame(g) → id,
//         removeGame(exe), fetch?, freeBytes?, download? (dl.download), retryDelay? }
function createInstaller(deps) {
  const log = deps.log || (() => {});
  const emit = deps.emit || (() => {});
  const fetchImpl = deps.fetch || fetch;
  const download = deps.download || dl.download;
  const file = () => path.join(deps.dir(), 'recomps.json');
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
      log('recomps save', e.message);
    }
  }
  // installed? (folder and launch file must still be there)
  function installed(id) {
    const r = load()[id];
    if (!r || !r.exe) return null;
    // before the preparation step the start program may not exist yet
    return fs.existsSync(r.needsPrep ? r.dir : r.exe) ? r : null;
  }
  function pub(id) {
    const j = jobs.get(id),
      r = installed(id);
    return Object.assign(
      {
        id,
        installed: !!r,
        version: r ? r.version : '',
        tag: r ? r.tag : '',
        dir: r ? r.dir : '',
        exe: r ? r.exe : '',
        rom: r ? r.rom || '' : '',
        needsPrep: !!(r && r.needsPrep)
      },
      j
        ? {
            phase: j.phase,
            p: j.p || 0,
            got: j.got || 0,
            total: j.total || 0,
            speed: j.speed || 0,
            eta: j.eta || 0,
            error: j.error || '',
            step: j.step || '',
            line: j.line || ''
          }
        : { phase: r ? 'installed' : 'none' }
    );
  }
  function set(id, patch) {
    const j = Object.assign(jobs.get(id) || {}, patch);
    jobs.set(id, j);
    emit(pub(id));
  }
  // new version in the catalog? (version or tag differs from the installed one)
  function updateFor(app) {
    const r = installed(app.id);
    return !!(r && ((app.version && app.version !== r.version) || (app.tag && app.tag !== r.tag)));
  }

  // first address that really delivers a file (HEAD, GitHub redirects to its file server)
  async function resolveUrl(app, signal) {
    const urls = downloadUrls(app);
    if (!urls.length) throw new Error('This recomp has no Windows download');
    let net = false;
    for (const u of urls) {
      try {
        const r = await fetchImpl(u, { method: 'HEAD', redirect: 'follow', headers: { 'User-Agent': 'Iris' }, signal });
        net = true;
        if (r.ok) return { url: u, size: Number(r.headers.get('content-length') || 0), name: decodeURIComponent(u.split('/').pop()) };
      } catch (e) {
        if (signal && signal.aborted) throw e;
      }
    }
    throw new Error(
      net ? 'The release for version ' + (app.version || app.tag) + ' was not found on GitHub' : 'GitHub is not reachable right now'
    );
  }

  /** Install or update. app: RecompApp from the catalog. Runs in the background; state via emit*/
  function install(app) {
    if (!app || !isEasy(app)) throw new Error('This recomp can not be installed here');
    const cur = jobs.get(app.id);
    if (cur && BUSY.test(cur.phase)) return pub(app.id);
    const ctrl = new AbortController();
    const prev = installed(app.id);
    jobs.set(app.id, { phase: 'resolving', p: 0, error: '', ctrl });
    emit(pub(app.id));
    const work = path.join(deps.gamesDir(), '.iris-' + app.id); // ASCII name (tar.exe), same drive as the target
    const zip = path.join(work, 'download.zip.part'),
      stage = path.join(work, 'files');
    (async () => {
      try {
        fs.mkdirSync(work, { recursive: true });
        const rel = await resolveUrl(app, ctrl.signal);
        const size = rel.size || parseSize(app.size);
        // Space: the archive plus about two and a half times that unpacked (both on the games drive)
        dl.ensureSpace([{ dir: work, bytes: Math.round(size * 3.5) }], deps.freeBytes);
        set(app.id, { phase: 'downloading', p: 0, total: size });
        log('recomps download', app.id, rel.url);
        await download({
          getUrl: () => rel.url,
          part: zip,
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
        if (app.win.sha256 && rel.name === app.win.name) {
          set(app.id, { phase: 'verifying', p: 1 });
          const sha = await sha256File(zip, ctrl.signal);
          if (sha !== app.win.sha256) {
            rmrf(zip);
            throw new Error('The download is damaged (checksum does not match). It was deleted, please try again');
          }
        }
        set(app.id, { phase: 'extracting', p: 1 });
        rmrf(stage);
        const z2 = path.join(work, 'download.zip');
        fs.renameSync(zip, z2);
        await deps.extract(z2, stage);
        if (ctrl.signal.aborted) throw Object.assign(new Error('Canceled'), { name: 'AbortError' });
        checkTree(stage);
        const prep = app.boot.prep;
        const need = prep ? prep.program : app.boot.start;
        const src = rootOf(stage, need);
        if (!src) throw new Error('The download does not contain ' + need);
        const dest = prev ? prev.dir : path.join(deps.gamesDir(), folderName(app.game, app.id));
        if (prev)
          copyOver(src, dest); // update: saves/settings stay
        else {
          if (fs.existsSync(dest) && fs.readdirSync(dest).length)
            throw new Error('The folder ' + dest + ' already exists. Remove it first');
          rmrf(dest);
          fs.renameSync(src, dest);
        }
        const exe = path.join(dest, app.boot.start);
        const f = app.boot.files || {};
        const rec = Object.assign({}, prev || {}, {
          version: app.version,
          tag: app.tag,
          dir: dest,
          exe,
          game: app.game,
          flag: f.how === 'flag' ? f.flag : '',
          args: app.boot.args || null,
          copy: app.boot.copy || null,
          needsPrep: !!prep, // (again after an update: the game is built from the new version)
          installed: Date.now()
        });
        load()[app.id] = rec;
        save();
        let added = false;
        if (!prev && !prep) added = toLibrary(rec);
        rmrf(work);
        log('recomps installed', app.id, app.version, dest);
        set(app.id, { phase: 'installed', p: 1, added, update: !!prev });
        jobs.delete(app.id);
        emit(Object.assign(pub(app.id), { done: prev ? 'updated' : 'installed', added }));
      } catch (e) {
        const canceled = e && e.name === 'AbortError';
        if (canceled) rmrf(work);
        else rmrf(stage); // .part stays: the next attempt resumes
        log('recomps install failed', app.id, canceled ? 'canceled' : e && e.message);
        set(app.id, { phase: canceled ? 'canceled' : 'error', error: canceled ? '' : errText(e) });
      }
    })();
    return pub(app.id);
  }
  function toLibrary(r) {
    if (!deps.addGame) return false;
    try {
      return !!deps.addGame({ name: r.game, exe: r.exe, dir: r.dir, store: 'Recomp' });
    } catch (e) {
      log('recomps library', e.message);
      return false;
    }
  }

  // ---------- Preparation step: the project's own program builds the game from the player's copy ----------
  /** Runs in the background after the user asked for it; state via emit */
  function prepare(app) {
    const r = installed(app.id),
      prep = app.boot.prep;
    if (!r) throw new Error('Install the game first');
    if (!prep) throw new Error('This game needs no preparation');
    const cur = jobs.get(app.id);
    if (cur && BUSY.test(cur.phase)) return pub(app.id);
    const copy = app.boot.copy || [];
    const rom = r.rom && fs.existsSync(r.rom) ? r.rom : '';
    if (!rom && prep.args.some(x => copy.some(h => x.includes(h)))) throw new Error('Pick your own copy of the game first');
    const values = { rom, install: r.dir, data: path.join(r.dir, 'iris-data') };
    const inside = p => {
      const rel = path.relative(path.resolve(r.dir), path.resolve(p));
      return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
    };
    const program = path.resolve(r.dir, prep.program);
    if (!inside(program) || !fs.existsSync(program)) throw new Error('The preparation program is missing, install the game again');
    fs.mkdirSync(values.data, { recursive: true });
    const ctrl = new AbortController();
    jobs.set(app.id, { phase: 'preparing', step: 'prepare', p: 0, error: '', line: prep.label, ctrl });
    emit(pub(app.id));
    log('recomps prepare', app.id, prep.program);
    const run = deps.run || runProgram;
    run(program, fillArgs(prep.args, copy, values), {
      cwd: r.dir,
      signal: ctrl.signal,
      timeout: prep.timeout * 1000,
      onLine: line => set(app.id, { line })
    })
      .then(() => {
        const made = fillArgs(prep.done, [], values);
        if (made.some(p => !fs.existsSync(p)) || !fs.existsSync(r.exe)) throw new Error('The preparation ended without building the game');
        r.needsPrep = false;
        save();
        const added = toLibrary(r);
        log('recomps prepared', app.id);
        jobs.delete(app.id);
        emit(Object.assign(pub(app.id), { done: 'installed', added }));
      })
      .catch(e => {
        const canceled = e && e.name === 'AbortError';
        log('recomps prepare failed', app.id, canceled ? 'canceled' : e && e.message);
        set(app.id, { phase: canceled ? 'canceled' : 'error', error: canceled ? '' : errText(e) });
      });
    return pub(app.id);
  }

  function cancel(id) {
    const j = jobs.get(id);
    if (!j || !j.ctrl) throw new Error('Nothing to cancel');
    j.ctrl.abort();
    return { ok: true };
  }
  // Remove: delete the game folder (only below gamesDir), take it out of the library
  function uninstall(id) {
    const r = load()[id];
    if (!r) throw new Error('This recomp is not installed');
    const root = path.resolve(deps.gamesDir()),
      dir = path.resolve(r.dir || '');
    const rel = path.relative(root, dir);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel))
      throw new Error('The game folder is not inside ' + root + ', remove it yourself');
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch (e) {
      throw new Error(errText(e));
    }
    if (deps.removeGame && r.exe) {
      try {
        deps.removeGame(r.exe);
      } catch (e) {}
    }
    delete db[id];
    save();
    jobs.delete(id);
    log('recomps uninstalled', id);
    emit(pub(id));
    return pub(id);
  }

  // ---------- The player's copy (ROM/disc) ----------
  // how = flag: remember the path, append it as <flag> <path> at launch (argsFor) · how = folder: copy the file into the folder
  // (name from contains, otherwise as the file is named; same drive: hard link instead of copy). Iris never downloads ROMs itself.
  function setRom(app, src) {
    const r = installed(app.id);
    if (!r) throw new Error('Install the game first');
    const f = app.boot.files || {};
    src = path.resolve(String(src || ''));
    let st;
    try {
      st = fs.statSync(src);
    } catch (e) {
      throw new Error('The file is not there any more');
    }
    if (st.isDirectory()) {
      if (!takesFolder(f.accepts)) throw new Error('Pick a file, not a folder');
    } else if (!st.isFile() || f.accepts === 'folder') throw new Error('Pick the folder with your game files');
    if (f.how === 'flag' || f.how === 'args') {
      r.rom = src;
    } else if (f.how === 'folder') {
      const into = path.resolve(r.dir, f.folder || '.');
      const rel = path.relative(path.resolve(r.dir), into);
      if (rel.startsWith('..') || path.isAbsolute(rel))
        throw new Error('The game asks for a folder outside its install, this is not supported');
      const name = f.contains && f.contains.length === 1 && !/[\\/]/.test(f.contains[0]) ? f.contains[0] : path.basename(src);
      const dest = path.join(into, name);
      fs.mkdirSync(into, { recursive: true });
      try {
        fs.rmSync(dest, { force: true });
      } catch (e) {}
      try {
        fs.linkSync(src, dest);
      } catch (e) {
        try {
          fs.copyFileSync(src, dest);
        } catch (e2) {
          throw new Error(errText(e2));
        }
      }
      r.rom = dest;
    } else throw new Error('This game asks for your copy in its own menu');
    save();
    log('recomps rom', app.id, f.how);
    return pub(app.id);
  }
  // Launch arguments for a game from Iris (launch_game): for how = flag append the remembered file
  function argsFor(exe) {
    const want = path.resolve(String(exe || '')).toLowerCase();
    for (const id of Object.keys(load())) {
      const r = db[id];
      if (!r.exe || path.resolve(r.exe).toLowerCase() !== want) continue;
      const rom = r.rom && fs.existsSync(r.rom) ? r.rom : '';
      if (Array.isArray(r.args)) {
        const data = path.join(r.dir, 'iris-data');
        if (r.args.some(x => x.includes('{data}'))) fs.mkdirSync(data, { recursive: true });
        return fillArgs(r.args, r.copy || [], { rom, install: r.dir, data });
      }
      if (r.flag && rom) return [r.flag, rom];
    }
    return [];
  }
  // Remember the flag for the game (from the catalog), so argsFor works without the catalog
  function remember(app) {
    const r = installed(app.id);
    if (!r) return;
    const f = app.boot.files || {};
    const flag = f.how === 'flag' ? f.flag : '';
    const args = app.boot.args || null;
    if (r.flag !== flag || JSON.stringify(r.args || null) !== JSON.stringify(args)) {
      r.flag = flag;
      r.args = args;
      r.copy = app.boot.copy || null;
      save();
    }
  }

  // Which installed recomp belongs to this launch file? (Library → "Uninstall game")
  function idForExe(exe) {
    if (!exe) return '';
    const want = path.resolve(String(exe)).toLowerCase();
    return Object.keys(load()).find(id => db[id].exe && path.resolve(db[id].exe).toLowerCase() === want) || '';
  }
  function list() {
    return Object.keys(load()).map(pub);
  }
  return { install, prepare, cancel, uninstall, setRom, argsFor, idForExe, remember, state: pub, list, updateFor, installed };
}

module.exports = {
  CATALOG_URL,
  CATALOG_VERSIONS,
  parseCatalog,
  normApp,
  easyReason,
  isEasy,
  downloadUrls,
  createCatalog,
  createInstaller,
  folderName,
  parseSize,
  checkTree,
  fillArgs,
  takesFolder,
  runProgram
};
