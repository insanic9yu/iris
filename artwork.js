// Fetches grids (covers) and heroes (banners) from SteamGridDB and stores them locally.
// Official API v2: https://www.steamgriddb.com/api/v2  (API key required)
// Also: show alternatives, take one image or use your own file,
// and set which SteamGridDB game a title belongs to.
// Fallback cover (setFallback): for some games Iris knows a cover itself (e.g. the one from itch.io). fallback(id) returns
// { url, first }: first = take this cover before SteamGridDB, otherwise only when SteamGridDB finds nothing (or there is no key).
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { fetchT } = require('./net');

const BASE = 'https://www.steamgriddb.com/api/v2';
const RETRY_MS = 7 * 24 * 3600 * 1000; // games without a match are only tried again after a week
const DIMS = { grid: '600x900,342x482,660x930', hero: '1920x620,3840x1240,1600x650' };
const KIND = { grid: 'grids', hero: 'heroes' };

const safe = s => String(s).replace(/[^a-z0-9_-]/gi, '_');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const extOf = url => {
  try {
    return path.extname(new URL(url).pathname).toLowerCase() || '.png';
  } catch (e) {
    return '.png';
  }
};

function findFile(dir, base) {
  try {
    const f = fs.readdirSync(dir).find(n => n.startsWith(base + '.'));
    return f ? path.join(dir, f) : null;
  } catch (e) {
    return null;
  }
}

// ?v=… makes sure a replaced image is reloaded right away
function fileUrl(f) {
  let v = 0;
  try {
    v = Math.floor(fs.statSync(f).mtimeMs);
  } catch (e) {}
  return pathToFileURL(f).href + '?v=' + v;
}

function cached(cacheDir, id) {
  const d = path.join(cacheDir, safe(id));
  const g = findFile(d, 'grid'),
    h = findFile(d, 'hero');
  return { grid: g ? fileUrl(g) : null, hero: h ? fileUrl(h) : null };
}

function readMeta(cacheDir, id) {
  try {
    return JSON.parse(fs.readFileSync(path.join(cacheDir, safe(id), 'meta.json'), 'utf8')) || {};
  } catch (e) {
    return {};
  }
}
function writeMeta(cacheDir, id, patch) {
  const dir = path.join(cacheDir, safe(id));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(Object.assign(readMeta(cacheDir, id), patch)));
}

function needsFetch(cacheDir, id) {
  const c = cached(cacheDir, id);
  if (c.grid && c.hero) return false;
  const meta = readMeta(cacheDir, id);
  if (meta.tried && Date.now() - meta.tried < RETRY_MS) return false;
  return true;
}

async function api(key, p) {
  const r = await fetchT(BASE + p, { headers: { Authorization: 'Bearer ' + key, 'User-Agent': 'Iris' } }, 15000);
  if (r.status === 401 || r.status === 403) {
    throw Object.assign(new Error('API key rejected (check it in Settings)'), { fatal: true });
  }
  if (r.status === 404) return [];
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const j = await r.json();
  return j && j.success ? j.data : [];
}

// Which SteamGridDB game belongs to this title? A manual choice wins,
// otherwise Steam games go directly by AppID, everything else by name search.
async function resolve(key, game, cacheDir) {
  const meta = cacheDir ? readMeta(cacheDir, game.id) : {};
  if (meta.sgdb) return { sgdb: meta.sgdb, name: meta.sgdbName || '' };
  if (String(game.id).startsWith('steam:')) return { steamId: String(game.id).slice(6) };
  const r = await api(key, '/search/autocomplete/' + encodeURIComponent(game.name));
  if (!r.length) return null;
  const best = pickMatch(r, game);
  if (cacheDir) writeMeta(cacheDir, game.id, { sgdb: best.id, sgdbName: best.name });
  return { sgdb: best.id, name: best.name };
}
// Best match of the name search: same release year (game.year, e.g. from IGDB for recomps) before same name before rank 1.
// SteamGridDB returns no platform; the year tells apart e.g. an original and a remake with the same name.
function pickMatch(list, game) {
  const norm = s =>
    String(s || '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  const yearOf = x => (x.release_date ? new Date(x.release_date * 1000).getUTCFullYear() : 0);
  const want = norm(game.name),
    y = Number(game.year) || 0;
  const score = x => (y && yearOf(x) === y ? 4 : 0) + (norm(x.name) === want ? 2 : 0) + (x.verified ? 1 : 0);
  let best = list[0],
    bs = score(best);
  for (const x of list.slice(1, 8)) {
    const s = score(x);
    if (s > bs) {
      best = x;
      bs = s;
    }
  }
  return best;
}

async function sourceName(key, ref) {
  if (ref.name) return ref.name;
  try {
    const d = await api(key, ref.sgdb ? '/games/id/' + ref.sgdb : '/games/steam/' + ref.steamId);
    return (d && d.name) || '';
  } catch (e) {
    if (e.fatal) throw e;
    return '';
  }
}

async function findAssets(key, kind, ref, dims) {
  const base = ref.sgdb ? `/${kind}/game/${ref.sgdb}` : `/${kind}/steam/${ref.steamId}`;
  const common = 'types=static&nsfw=false&humor=false';
  let data = await api(key, `${base}?${common}&dimensions=${dims}`);
  if (!data.length) data = await api(key, `${base}?${common}`);
  return data;
}

function hostOk(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && /(^|\.)(steamgriddb\.com|itch\.zone)$/i.test(u.hostname);
  } catch (e) {
    return false;
  }
}

let fallback = null;
function setFallback(fn) {
  fallback = typeof fn === 'function' ? fn : null;
}
function fallbackOf(id) {
  try {
    const f = fallback && fallback(id);
    return f && f.url && hostOk(f.url) ? f : null;
  } catch (e) {
    return null;
  }
}
// Store the fallback cover as grid.* (if there is none yet); true if one was set
async function useFallback(cacheDir, id) {
  const fb = fallbackOf(id);
  if (!fb || cached(cacheDir, id).grid) return false;
  try {
    await downloadTo(cacheDir, id, 'grid', fb.url);
    return true;
  } catch (e) {
    console.error('[artwork] fallback', id, e.message);
    return false;
  }
}

async function download(url, dest) {
  const r = await fetchT(url, { headers: { 'User-Agent': 'Iris' } }, 60000);
  if (!r.ok) throw new Error('Download HTTP ' + r.status);
  const buf = Buffer.from(await r.arrayBuffer());
  if (!buf.length) throw new Error('Empty download');
  fs.writeFileSync(dest, buf);
}

// Put a new image in place of grid.* / hero.*; the old one stays until the new one is safely there.
// (Temp files start with a dot so they are never found as a finished image.)
function installFile(cacheDir, id, which, tmp, ext) {
  const dir = path.join(cacheDir, safe(id));
  const dest = path.join(dir, which + ext);
  fs.renameSync(tmp, dest);
  try {
    for (const n of fs.readdirSync(dir)) {
      if (n.startsWith(which + '.') && path.join(dir, n) !== dest) {
        try {
          fs.unlinkSync(path.join(dir, n));
        } catch (e) {}
      }
    }
  } catch (e) {}
  return dest;
}

// Queue: games added while a download is running are appended
const queue = [];
let running = false;

function fetchMissing(cacheDir, key, games, onReady, onError) {
  for (const g of games) {
    if (!queue.some(q => q.g.id === g.id)) queue.push({ cacheDir, key, g, onReady, onError });
  }
  return pump();
}

async function pump() {
  if (running) return;
  running = true;
  try {
    while (queue.length) {
      const { cacheDir, key, g, onReady, onError } = queue.shift();
      if (!needsFetch(cacheDir, g.id)) continue;
      const dir = path.join(cacheDir, safe(g.id));
      fs.mkdirSync(dir, { recursive: true });
      const fb = fallbackOf(g.id);
      if (fb && fb.first) await useFallback(cacheDir, g.id); // fallback cover first (e.g. itch.io)
      try {
        const ref = await resolve(key, g, cacheDir);
        if (ref) {
          const have = cached(cacheDir, g.id);
          if (!have.grid) {
            const d = await findAssets(key, 'grids', ref, DIMS.grid);
            const it = d.find(x => x.height > x.width) || d[0]; // portrait preferred
            if (it && hostOk(it.url)) await downloadTo(cacheDir, g.id, 'grid', it.url);
          }
          if (!have.hero) {
            const d = await findAssets(key, 'heroes', ref, DIMS.hero);
            const it = d[0];
            if (it && hostOk(it.url)) await downloadTo(cacheDir, g.id, 'hero', it.url);
          }
        }
        writeMeta(cacheDir, g.id, { tried: Date.now() });
        if (fb) await useFallback(cacheDir, g.id); // SteamGridDB had no cover: take the fallback
        onReady(g.id, cached(cacheDir, g.id));
      } catch (e) {
        if (fb && (await useFallback(cacheDir, g.id))) onReady(g.id, cached(cacheDir, g.id));
        if (e.fatal) {
          queue.length = 0;
          onError(e.message);
          break;
        }
        console.error('[artwork]', g.name, e.message);
      }
      await sleep(200); // stay friendly to the API
    }
  } finally {
    running = false;
  }
}

// ---------- Choice & customization ----------
// Alternatives for a game: kind = 'grid' | 'hero'. Pages are loaded on demand.
async function options(cacheDir, key, game, kind, opt) {
  opt = opt || {};
  const page = Math.max(0, opt.page | 0);
  const ref = await resolve(key, game, cacheDir);
  if (!ref) return { items: [], source: '', noMatch: true };
  const base = ref.sgdb ? `/${KIND[kind]}/game/${ref.sgdb}` : `/${KIND[kind]}/steam/${ref.steamId}`;
  const common = 'types=static&nsfw=false&humor=false&page=' + page;
  let data = [],
    relaxed = !opt.strict;
  if (opt.strict) {
    data = await api(key, `${base}?${common}&dimensions=${DIMS[kind]}`);
    if (!data.length && page === 0) {
      relaxed = true;
    }
  }
  if (relaxed) data = await api(key, `${base}?${common}`);
  const items = data.map(x => ({
    id: x.id,
    url: x.url,
    thumb: x.thumb || x.url,
    width: x.width,
    height: x.height,
    style: x.style || '',
    author: (x.author && x.author.name) || '',
    score: x.score || 0
  }));
  const source = page === 0 ? await sourceName(key, ref) : undefined;
  return { items, source, relaxed: !!opt.strict && relaxed };
}

// Load an image and only put it in place of grid.* / hero.* after the download is complete
async function downloadTo(cacheDir, id, kind, url) {
  const dir = path.join(cacheDir, safe(id));
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, '.' + kind + '.part');
  try {
    await download(url, tmp);
  } catch (e) {
    try {
      fs.unlinkSync(tmp);
    } catch (er) {}
    throw e;
  }
  installFile(cacheDir, id, kind, tmp, extOf(url));
}

async function apply(cacheDir, id, kind, url) {
  if (!hostOk(url)) throw new Error('Unexpected image address');
  await downloadTo(cacheDir, id, kind, url);
  return cached(cacheDir, id);
}

function applyLocal(cacheDir, id, kind, src) {
  const ext = path.extname(src).toLowerCase();
  if (!/^\.(png|jpe?g|webp|gif|bmp|avif)$/.test(ext)) throw new Error('Not an image file');
  const dir = path.join(cacheDir, safe(id));
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, '.' + kind + '.part');
  fs.copyFileSync(src, tmp);
  installFile(cacheDir, id, kind, tmp, ext);
  return cached(cacheDir, id);
}

async function searchGames(key, term) {
  const r = await api(key, '/search/autocomplete/' + encodeURIComponent(String(term || '').trim()));
  return r.slice(0, 12).map(x => ({
    id: x.id,
    name: x.name,
    verified: !!x.verified,
    year: x.release_date ? new Date(x.release_date * 1000).getUTCFullYear() : null
  }));
}

function setSource(cacheDir, id, sgdb, name) {
  writeMeta(cacheDir, id, { sgdb, sgdbName: name || '' });
}

// Drop your own choice: delete the images, the next load searches again automatically
function reset(cacheDir, id) {
  const dir = path.join(cacheDir, safe(id));
  for (const w of ['grid', 'hero']) {
    const f = findFile(dir, w);
    if (f) {
      try {
        fs.unlinkSync(f);
      } catch (e) {}
    }
  }
  try {
    fs.unlinkSync(path.join(dir, 'meta.json'));
  } catch (e) {}
}

// Without a SteamGridDB key: only set fallback covers (for games that have none yet)
async function fallbackOnly(cacheDir, games, onReady) {
  for (const g of games || []) {
    if (fallbackOf(g.id) && !cached(cacheDir, g.id).grid && (await useFallback(cacheDir, g.id))) onReady(g.id, cached(cacheDir, g.id));
  }
}

function purge(cacheDir, id) {
  try {
    fs.rmSync(path.join(cacheDir, safe(id)), { recursive: true, force: true });
  } catch (e) {}
}

module.exports = {
  pickMatch,
  cached,
  needsFetch,
  fetchMissing,
  options,
  apply,
  applyLocal,
  searchGames,
  setSource,
  reset,
  purge,
  setFallback,
  fallbackOf,
  fallbackOnly
};
