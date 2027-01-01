// Providers and modules: parts of Iris connected through a small, shared interface.
// The core only queries this list and does not know the single parts by name. First stage: only built-in parts,
// in the same process, no third-party plugins. Description: docs/DEVELOPMENT.md, section "Providers and modules".
//
// An entry is an object { id, api, kinds, ... } with:
//   id        unique name (lower case, e.g. 'steam')
//   api       version of the interface it expects (now 1)
//   kinds     list of kinds it serves (may be empty if it has activate)
//   activate  optional, (ctx) => { start?, stop?, downloader?, exports? }: module with its own IPC commands (e.g. modules/spotify);
//             ctx see main.js. If activate throws, only this module is missing, Iris keeps running.
// Kinds (api 1):
//   'library'     scan(): Promise<Game[]>  installed games in the format of docs/DEVELOPMENT.md, section 3
//   'downloader'  only as a module: activate returns downloader = { busy(), keyForExe(exe), uninstall(key) }
//                 busy: is downloading or unpacking something right now; keyForExe: key if the game (path of the .exe) was installed
//                 through this downloader, otherwise empty; uninstall: remove this game again;
//                 optional forgetFiles(dir): the download folder was cleared (jobs forget their files);
//                 optional argsFor(exe): launch arguments for an installed game (Recomps: ['--rom', file]), otherwise []
const API = 1;
const KINDS = ['library', 'downloader'];
const DL_FNS = ['busy', 'keyForExe', 'uninstall'];

const list_ = [];

function register(p) {
  if (!p || typeof p.id !== 'string' || !/^[a-z][a-z0-9-]*$/.test(p.id)) throw new Error('provider: invalid id');
  if (p.api !== API) throw new Error('provider ' + p.id + ': api ' + p.api + ' not supported');
  if (p.activate !== undefined && typeof p.activate !== 'function') throw new Error('provider ' + p.id + ': activate is not a function');
  if (!Array.isArray(p.kinds) || (!p.kinds.length && !p.activate) || p.kinds.some(k => KINDS.indexOf(k) < 0))
    throw new Error('provider ' + p.id + ': unknown kind');
  if (p.kinds.indexOf('library') >= 0 && typeof p.scan !== 'function') throw new Error('provider ' + p.id + ': scan missing');
  if (p.kinds.indexOf('downloader') >= 0 && !p.activate) throw new Error('provider ' + p.id + ': downloader needs activate');
  if (list_.some(x => x.id === p.id)) throw new Error('provider ' + p.id + ': already registered');
  list_.push(p);
}

// Built-in providers and modules, registered in a fixed order on first access
let builtinDone = false;
function builtins() {
  if (builtinDone) return;
  builtinDone = true;
  for (const p of require('./scanner').providers) register(p);
  register(require('./modules/steam-online/index')); // first: sign-in resumes and Steam disconnects before the other modules, as formerly in main.js
  register(require('./modules/altstore/index')); // first downloader: games into the library and ending the scraper process as formerly in main.js; asks first for installed games
  register(require('./modules/discord/index')); // starts and stops before Spotify as formerly in main.js
  register(require('./modules/spotify/index'));
  register(require('./modules/itch/index'));
  register(require('./modules/recomps/index')); // after itch.io: asks for installed games after the others (as before)
  register(require('./modules/apps/index')); // Iris Apps: last downloader
}

function list(kind) {
  builtins();
  return list_.filter(p => !kind || p.kinds.indexOf(kind) >= 0);
}

// Query all library providers at the same time. An error of a provider gives its empty list.
// Duplicate IDs: the provider registered first wins. Sorted by last played, then name.
async function scanLibrary() {
  const parts = await Promise.all(
    list('library').map(p =>
      Promise.resolve()
        .then(() => p.scan())
        .then(r => (Array.isArray(r) ? r : []))
        .catch(() => [])
    )
  );
  const seen = new Set();
  return parts
    .flat()
    .filter(g => g && g.id && !seen.has(g.id) && seen.add(g.id))
    .sort((a, b) => (b.lastPlayed || 0) - (a.lastPlayed || 0) || String(a.name).localeCompare(String(b.name)));
}

// Activate all modules (once, in main.js). Returns { active, start(), stop(), downloaders(), get(id) }; get returns
// what a module gives the core under exports (e.g. Discord for the phone server), otherwise null. Errors of a module
// land in the log and only affect this module. A downloader without the needed functions is missing from downloaders().
function activate(ctx) {
  const log = (ctx && ctx.log) || (() => {});
  const err = e => String((e && e.message) || e);
  const active = [];
  for (const p of list()) {
    if (!p.activate) continue;
    try {
      active.push({ id: p.id, h: p.activate(ctx) || {} });
    } catch (e) {
      log('module ' + p.id + ' failed to activate', err(e));
    }
  }
  const each = (what, fn) => {
    for (const m of active) {
      if (typeof m.h[what] !== 'function') continue;
      try {
        fn(m);
      } catch (e) {
        log('module ' + m.id + ' ' + what + ' failed', err(e));
      }
    }
  };
  const dls = [];
  for (const m of active) {
    const p = list_.find(x => x.id === m.id);
    if (p.kinds.indexOf('downloader') < 0) continue;
    const d = m.h.downloader;
    // busy/keyForExe: an error counts as "no" (in the log); uninstall passes its error on (message to the user)
    const safe = (f, none) => x => {
      try {
        return d[f](x);
      } catch (e) {
        log('module ' + m.id + ' ' + f + ' failed', err(e));
        return none;
      }
    };
    if (d && DL_FNS.every(f => typeof d[f] === 'function'))
      dls.push({
        id: m.id,
        busy: safe('busy', false),
        keyForExe: safe('keyForExe', null),
        uninstall: k => d.uninstall(k),
        forgetFiles: typeof d.forgetFiles === 'function' ? safe('forgetFiles', null) : () => null,
        argsFor: typeof d.argsFor === 'function' ? safe('argsFor', []) : () => []
      });
    else log('module ' + m.id + ' failed to activate', 'downloader: ' + DL_FNS.join(', ') + ' needed');
  }
  return {
    active: active.map(m => m.id),
    start: () => each('start', m => m.h.start()),
    stop: () => each('stop', m => m.h.stop()),
    downloaders: () => dls.slice(),
    get: id => {
      const m = active.find(x => x.id === id);
      return (m && m.h.exports) || null;
    }
  };
}

module.exports = { API, KINDS, register, list, scanLibrary, activate };
