// Library = automatically detected games (library providers in providers.js, e.g. scanner.js) + programs added by hand
// + personal changes (name, image crop, hidden games).
// Everything lives in <userData>/games.json.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { scanLibrary } = require('./providers');

let file = null;
let cache = null;

const DEF_FIT = { grid: { z: 1, x: 50, y: 50 }, hero: { z: 1, x: 50, y: 0 } };

function init(userDataDir) {
  file = path.join(userDataDir, 'games.json');
  cache = null;
}

// Reads games.json. If it is unreadable, the last backup (games.json.bak) is tried. A broken file is set aside
// (games.json.broken-<time>) instead of being overwritten on the next save, so something can still be rescued from it.
function readState() {
  for (const f of [file, file + '.bak']) {
    let txt;
    try {
      txt = fs.readFileSync(f, 'utf8');
    } catch (e) {
      continue;
    } // missing: next source
    try {
      return JSON.parse(txt) || {};
    } catch (e) {
      if (f === file) {
        try {
          fs.renameSync(file, file + '.broken-' + Date.now());
        } catch (e2) {}
      }
    }
  }
  return {};
}

function load() {
  if (cache) return cache;
  const j = readState();
  cache = {
    custom: Array.isArray(j.custom) ? j.custom : [],
    overrides: j.overrides && typeof j.overrides === 'object' ? j.overrides : {},
    hidden: Array.isArray(j.hidden) ? j.hidden : [],
    played: j.played && typeof j.played === 'object' ? j.played : {} // id → { last: ms, mins: play time }
  };
  return cache;
}

function save() {
  const tmp = file + '.tmp';
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    if (fs.existsSync(file)) fs.copyFileSync(file, file + '.bak');
  } catch (e) {} // last good state
  fs.writeFileSync(tmp, JSON.stringify(cache, null, 2));
  fs.renameSync(tmp, file); // atomic, so an interruption does not destroy the file
}

const num = (v, lo, hi, d) => (typeof v === 'number' && isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);

function cleanFit(f) {
  const out = {};
  for (const k of ['grid', 'hero']) {
    const s = f && f[k];
    if (!s) continue;
    const v = {
      z: Math.round(num(s.z, 1, 4, DEF_FIT[k].z) * 100) / 100,
      x: Math.round(num(s.x, 0, 100, DEF_FIT[k].x) * 10) / 10,
      y: Math.round(num(s.y, 0, 100, DEF_FIT[k].y) * 10) / 10
    };
    const d = DEF_FIT[k];
    if (v.z !== d.z || v.x !== d.x || v.y !== d.y) out[k] = v; // only store differences
  }
  return out;
}

function customId(exe, args) {
  return (
    'custom:' +
    crypto
      .createHash('sha1')
      .update(String(exe).toLowerCase() + '\n' + (args || []).join('\u0001'))
      .digest('hex')
      .slice(0, 10)
  );
}

// All games (including hidden ones) – used by the program scan to sort out known games.
let lastFound = null; // result of the last store scan (for find, so starting a game does not need a new scan)
async function everything() {
  const st = load();
  const found = await scanLibrary();
  lastFound = found;
  const custom = st.custom.map(c => ({
    id: c.id,
    name: c.name,
    store: c.store || 'Custom',
    exe: c.exe,
    args: c.args || [],
    dir: c.dir || path.dirname(c.exe),
    lastPlayed: 0,
    custom: true
  }));
  return found.concat(custom);
}

async function list() {
  const st = load();
  const hidden = new Set(st.hidden);
  return (await everything())
    .filter(g => !hidden.has(g.id))
    .map(g => {
      const o = st.overrides[g.id] || {};
      const p = st.played[g.id] || {};
      return Object.assign({}, g, {
        name: o.name || g.name,
        origName: g.name,
        fit: o.fit || {},
        lastPlayed: Math.max(g.lastPlayed || 0, p.last || 0),
        mins: p.mins || 0
      });
    });
}

function edit(id, patch) {
  const st = load();
  const o = Object.assign({}, st.overrides[id]);
  if ('name' in patch) {
    const n = String(patch.name || '')
      .trim()
      .slice(0, 120);
    if (n) o.name = n;
    else delete o.name;
  }
  if ('fit' in patch) {
    const f = cleanFit(patch.fit);
    if (Object.keys(f).length) o.fit = f;
    else delete o.fit;
  }
  if (Object.keys(o).length) st.overrides[id] = o;
  else delete st.overrides[id];
  save();
  return { name: o.name || null, fit: o.fit || {} };
}

// it.store: source for the store filter of the library (e.g. 'FitGirl' for games from the Altstore), otherwise 'Custom'
function addCustom(items) {
  const st = load();
  const added = [];
  let changed = false;
  for (const it of items || []) {
    if (!it || typeof it.exe !== 'string' || !it.exe) continue;
    const args = Array.isArray(it.args) ? it.args.map(String) : [];
    const id = customId(it.exe, args);
    const name = String(it.name || path.basename(it.exe, path.extname(it.exe)))
      .trim()
      .slice(0, 120);
    const store = typeof it.store === 'string' && it.store.trim() ? it.store.trim().slice(0, 30) : '';
    const rec = { id, name, exe: it.exe, args, dir: it.dir || (path.isAbsolute(it.exe) ? path.dirname(it.exe) : '') };
    if (store) rec.store = store;
    const i = st.custom.findIndex(c => c.id === id);
    if (i > -1) {
      // already there: only take over a new source
      if (store && st.custom[i].store !== store) {
        st.custom[i].store = store;
        changed = true;
      }
      continue;
    }
    st.custom.push(rec);
    added.push(rec);
  }
  if (added.length || changed) save();
  return added.map(c => ({
    id: c.id,
    name: c.name,
    store: c.store || 'Custom',
    exe: c.exe,
    args: c.args,
    dir: c.dir,
    lastPlayed: 0,
    custom: true,
    origName: c.name,
    fit: {}
  }));
}

// Programs added by hand are deleted, automatically detected games are only hidden.
function remove(id) {
  const st = load();
  const i = st.custom.findIndex(c => c.id === id);
  let how;
  if (i > -1) {
    st.custom.splice(i, 1);
    how = 'removed';
  } else {
    if (!st.hidden.includes(id)) st.hidden.push(id);
    how = 'hidden';
  }
  delete st.overrides[id];
  if (how === 'removed') delete st.played[id];
  save();
  return how;
}

// Remove own programs that pred(entry) matches (e.g. old entries that started via the RecompLauncher app).
// Returns the IDs of the removed entries.
function removeCustomWhere(pred) {
  const st = load();
  const gone = st.custom
    .filter(c => {
      try {
        return !!pred(c);
      } catch (e) {
        return false;
      }
    })
    .map(c => c.id);
  if (!gone.length) return [];
  st.custom = st.custom.filter(c => gone.indexOf(c.id) < 0);
  for (const id of gone) {
    delete st.overrides[id];
    delete st.played[id];
  }
  save();
  return gone;
}

function restoreHidden() {
  const st = load();
  const n = st.hidden.length;
  st.hidden = [];
  if (n) save();
  return n;
}

function hiddenCount() {
  return load().hidden.length;
}

// ID of a game added by hand for its .exe (e.g. after uninstalling from the Altstore)
function customIdByExe(exe) {
  const want = String(exe || '').toLowerCase();
  const c = load().custom.find(x => String(x.exe || '').toLowerCase() === want);
  return c ? c.id : null;
}

// A game added by hand (only from games.json, without the slow store scan)
function customGame(id) {
  const c = load().custom.find(x => x.id === String(id));
  return c ? { id: c.id, name: c.name, exe: c.exe, args: c.args || [], store: c.store || 'Custom' } : null;
}

// A startable game by its ID (for launch_game): the UI only sends the ID, start command and folder
// come from here. Own programs are always fresh in games.json; detected games from the last scan; only if
// the ID is missing there, a new scan runs. Hidden and unknown games: null.
async function find(id) {
  id = String(id || '');
  if (!id) return null;
  const st = load();
  if (st.hidden.includes(id)) return null;
  const pick = g => {
    const o = st.overrides[g.id] || {};
    return {
      id: g.id,
      name: o.name || g.name,
      origName: g.name,
      store: g.store || 'Custom',
      exe: g.exe || '',
      args: Array.isArray(g.args) ? g.args.map(String) : [],
      uri: g.uri || '',
      dir: g.dir || ''
    };
  };
  const c = st.custom.find(x => x.id === id);
  if (c)
    return pick({
      id: c.id,
      name: c.name,
      store: c.store,
      exe: c.exe,
      args: c.args,
      dir: c.dir || (path.isAbsolute(c.exe) ? path.dirname(c.exe) : '')
    });
  if (id.startsWith('custom:')) return null; // own program that no longer exists
  let g = lastFound && lastFound.find(x => x.id === id);
  if (!g) {
    lastFound = await scanLibrary();
    g = lastFound.find(x => x.id === id);
  }
  return g ? pick(g) : null;
}

// Remember game start/end: "Last played" and own play time (for games without Steam data)
function markPlayed(id, mins) {
  if (!id) return null;
  const st = load();
  const p = Object.assign({ last: 0, mins: 0 }, st.played[id]);
  p.last = Date.now();
  if (mins > 0) p.mins = Math.round((p.mins + mins) * 10) / 10;
  st.played[id] = p;
  save();
  return { id, last: p.last, mins: p.mins };
}

module.exports = {
  init,
  list,
  find,
  everything,
  edit,
  addCustom,
  remove,
  removeCustomWhere,
  restoreHidden,
  hiddenCount,
  markPlayed,
  cleanFit,
  DEF_FIT,
  customId,
  customGame,
  customIdByExe
};
