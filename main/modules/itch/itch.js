// itch.io as a store in Iris (main process). The view lives in src/modules/itch/ (module, entry modules/itch/index.js).
//  Browsing: the public RSS feeds of itch.io (append ".xml" to any browse page), always filtered to Windows.
//           No key needed. Search: with a key via the API (search/games), otherwise via the tag feed.
//  Installing (needs an itch.io API key, itch.io → Settings → API keys):
//    1. Game ID from <game-url>/data.json
//    2. Uploads of the game (api.itch.io/games/ID/uploads), for bought games with your own download key (owned-keys)
//    3. pick a fitting Windows upload (no soundtrack/book …, full version before demo, 64 bit preferred)
//    4. Download address (api.itch.io/uploads/ID/download), load the file to Downloads\Iris\itch
//    5. Unpack the archive (zip/7z/rar/tar) with Windows' tar.exe to <Games>\itch\<Name>; a single .exe (without setup)
//       is moved there. Then find the game .exe and add it to the library with the source "itch.io".
//  The download runs through dl.js: resume after drops (the .part file stays on an error, a new
//  attempt continues there), retry with a fresh address, space check beforehand, speed and remaining time.
//  Uninstalling: delete the folder (only below <Games>\itch) and remove it from the library. No admin rights needed.
//  Like the TorBox key, the key is stored encrypted with safeStorage in the data folder and only goes to itch.io.
const fs = require('fs');
const path = require('path');
const alt = require('../../linkcheck');
const kit = require('../../install-kit'); // unpacking, names, game .exe (shared with the Altstore)
const dl = require('../../dl');

const SITE = 'https://itch.io';
const API = 'https://api.itch.io';
const API_TIMEOUT = 20000;
const MAX_REDIRECTS = 4;
const MARGIN = 256 * 1048576; // headroom on the drive beyond the file size
const UA = 'Iris (itch.io store; +https://itch.io)';

// Categories (tabs) → feed
// Categories (tabs) → path of the browse page. itch.io appends filters as further path parts (alphabetical:
// input-… before platform-… before tag-…), ".xml" at the end turns it into an RSS feed.
const FEEDS = {
  popular: 'games',
  top: 'games/top-rated',
  fresh: 'games/new-and-popular',
  free: 'games/free',
  sale: 'games/on-sale'
};
// "Controller only": itch.io filters for gamepad (any) and Xbox controller. Several input filters mean "and" at itch.io,
// so fetch two feeds and merge them ("or").
const PADS = ['input-gamepad', 'input-x360'];
function feedUrl(base, pad, tag) {
  return SITE + '/' + base + (pad ? '/' + pad : '') + '/platform-windows' + (tag ? '/tag-' + tag : '') + '.xml';
}
const SKIP_TYPES = /^(soundtrack|book|video|documentation|audio_assets|graphical_assets|sourcecode|mod|html|flash|java)$/;
const ARCHIVE = /\.(zip|7z|rar|tar|tar\.gz|tgz|tar\.xz|tar\.bz2)$/i;
const INSTALLER = /(setup|install|installer)[^\\/]*\.exe$|\.msi$/i;

// ================= Feeds =================
const NAMED = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  hellip: '…',
  ndash: '–',
  mdash: '—',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“'
};
function decode(s) {
  return String(s || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const c = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(c) ? String.fromCodePoint(c) : m;
    }
    return NAMED[e.toLowerCase()] ?? m;
  });
}
const text = s =>
  decode(
    String(s || '')
      .replace(/<!\[CDATA\[|\]\]>/g, '')
      .replace(/<[^>]*>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim();
const tag = (xml, name) => {
  const m = new RegExp('<' + name + '>([\\s\\S]*?)</' + name + '>', 'i').exec(xml);
  return m ? m[1] : '';
};

// Only game pages on *.itch.io (https)
function gameUrl(u) {
  try {
    const x = new URL(decode(String(u || '').trim()));
    if (x.protocol !== 'https:' || !/^[a-z0-9-]+\.itch\.io$/i.test(x.hostname)) return '';
    const p = x.pathname.replace(/\/+$/, '');
    if (!/^\/[A-Za-z0-9_-]+$/.test(p)) return '';
    return 'https://' + x.hostname.toLowerCase() + p;
  } catch (e) {
    return '';
  }
}
function imgUrl(u) {
  try {
    const x = new URL(decode(String(u || '').trim()));
    return x.protocol === 'https:' ? x.href : '';
  } catch (e) {
    return '';
  }
}

// "Title [Free] [Puzzle] [Windows] [macOS]" → genre "Puzzle"
function genreOf(title) {
  const tags = (String(title).match(/\[([^\]]+)\]/g) || []).map(t => t.slice(1, -1));
  return (
    tags.find(
      t => !/^(free|\$|€|£|windows|macos|linux|android|html5|web|\d)/i.test(t) && !/^[\d.,$€£ ]+$/.test(t) && !/% off|sale/i.test(t)
    ) || ''
  );
}

function parseFeed(xml) {
  const out = [];
  const re = /<item>([\s\S]*?)<\/item>/gi;
  let m;
  while ((m = re.exec(String(xml || '')))) {
    const it = m[1];
    const url = gameUrl(tag(it, 'link') || tag(it, 'guid'));
    if (!url) continue;
    const raw = decode(tag(it, 'title'));
    const title = text(tag(it, 'plainTitle')) || text(raw.replace(/\s*\[[^\]]*\]/g, ''));
    const price = text(tag(it, 'price'));
    const plat = tag(it, 'platforms');
    out.push({
      id: url,
      url,
      title: title.slice(0, 200),
      cover: imgUrl(tag(it, 'imageurl')),
      price: /^\D*0([.,]0+)?$/.test(price) || /\[free\]/i.test(raw) ? 'Free' : price,
      free: /^\D*0([.,]0+)?$/.test(price) || /\[free\]/i.test(raw),
      genre: genreOf(raw),
      text: text(tag(it, 'description')).slice(0, 600),
      date: text(tag(it, 'createDate') || tag(it, 'pubDate')),
      windows: !plat || /<windows>yes<\/windows>/i.test(plat)
    });
  }
  return out;
}

// itch.io sends empty lists as {} instead of [] (Lua/JSON) – go through this wherever a list is expected
const arr = x => (Array.isArray(x) ? x : x && typeof x === 'object' ? Object.values(x) : []);
// Traits of an upload; depending on the API version as a traits list (["p_windows","demo"]), as p_windows/demo or as a platforms object
function traitsOf(u) {
  const t = new Set(arr(u.traits).map(String));
  const pl = u.platforms || {};
  if (u.p_windows || pl.windows) t.add('p_windows');
  if (u.demo) t.add('demo');
  if (u.preorder) t.add('preorder');
  if (pl.windows === 'amd64') t.add('amd64');
  return t;
}

// Pick the upload for Windows (null = none fits)
function pickUpload(list) {
  const ups = arr(list).filter(u => {
    if (!u || !u.id) return false;
    const type = String(u.type || 'default');
    if (SKIP_TYPES.test(type)) return false;
    const t = traitsOf(u);
    // Platform unknown (no details), but a typical Windows file: counts too
    const unknown =
      !t.has('p_windows') &&
      !t.has('p_linux') &&
      !t.has('p_osx') &&
      !t.has('p_android') &&
      !(u.platforms && Object.keys(u.platforms).length);
    return (
      t.has('p_windows') ||
      (unknown &&
        /\.(exe|zip|7z|rar)$/i.test(String(u.filename || '')) &&
        !/(mac|osx|linux|android|apk)/i.test(String(u.filename || '') + ' ' + String(u.display_name || u.displayName || '')))
    );
  });
  if (!ups.length) return null;
  const score = u => {
    const n = String(u.filename || '').toLowerCase() + ' ' + String(u.display_name || u.displayName || '').toLowerCase();
    const t = traitsOf(u);
    return (
      (t.has('demo') ? 0 : 100) +
      (t.has('preorder') ? -200 : 0) +
      (t.has('amd64') || /64/.test(n) ? 10 : 0) +
      (/(32|x86\b|i386)/.test(n) ? -5 : 0) +
      (ARCHIVE.test(String(u.filename || '')) ? 5 : 0) +
      (/\.exe$/i.test(String(u.filename || '')) && !INSTALLER.test(String(u.filename || '')) ? 3 : 0)
    );
  };
  return ups.slice().sort((a, b) => score(b) - score(a))[0];
}
// Short summary of the uploads for the log (to look up when none fits)
const uploadsLog = list =>
  arr(list)
    .map(u => [u.id, u.filename, u.type, JSON.stringify(u.traits || u.platforms || (u.p_windows ? 'p_windows' : ''))].join(':'))
    .join(' | ')
    .slice(0, 900);

// ================= Module =================
// deps: { dir: userData, gamesDir: () => 'C:\\Games', downloadsDir: () => …\\Downloads\\Iris, safeStorage, log, emit(job),
//         addGame({ name, exe, dir, store }), removeGame(exe), fetch?, lookup?, extract? }
function create(deps) {
  const log = deps.log || (() => {});
  const emit = deps.emit || (() => {});
  const fetchImpl = deps.fetch || fetch;
  const lookup = deps.lookup || alt.defaultLookup;
  const extract = deps.extract || kit.extractArchive;
  const safe = deps.safeStorage || null;
  const dir = () => (typeof deps.dir === 'function' ? deps.dir() : deps.dir);
  const keyFile = () => path.join(dir(), 'itch.json');
  const stateFile = () => path.join(dir(), 'itch-installs.json');
  const itchRoot = () => path.join(deps.gamesDir(), 'itch');
  const dlDir = () => path.join(deps.downloadsDir(), 'itch');
  const canSeal = () => !!(safe && safe.isEncryptionAvailable());
  let key = null,
    keyLoaded = false,
    jobs = null,
    queue = Promise.resolve();
  const ctl = new Map(); // id → AbortController of the running download

  // ---------- Key ----------
  function loadKey() {
    if (keyLoaded) return;
    let j = null;
    try {
      j = JSON.parse(fs.readFileSync(keyFile(), 'utf8'));
    } catch (e) {
      keyLoaded = true;
      return;
    } // no file: no key
    if (!(j && j.key)) {
      keyLoaded = true;
      return;
    }
    if (!canSeal()) return; // before app.whenReady() safeStorage cannot decrypt: try again later
    keyLoaded = true;
    try {
      key = safe.decryptString(Buffer.from(j.key, 'base64'));
    } catch (e) {
      key = null;
    }
  }
  const hasKey = () => {
    loadKey();
    return !!key;
  };
  async function setKey(k) {
    loadKey();
    k = String(k || '').trim();
    if (!/^[A-Za-z0-9_\-.]{16,200}$/.test(k)) throw new Error('This does not look like an itch.io API key');
    if (!canSeal()) throw new Error('Secure storage is not available on this PC, so the key cannot be saved');
    const old = key;
    key = k;
    try {
      await api('/profile');
    } catch (e) {
      key = old;
      throw e;
    }
    try {
      fs.mkdirSync(dir(), { recursive: true });
      fs.writeFileSync(keyFile(), JSON.stringify({ v: 1, key: safe.encryptString(k).toString('base64') }));
    } catch (e) {
      key = old;
      throw new Error('Could not save the key');
    }
    return { ok: true };
  }
  function clearKey() {
    loadKey();
    key = null;
    try {
      fs.unlinkSync(keyFile());
    } catch (e) {}
    return { ok: true };
  }

  // ---------- HTTP ----------
  async function get(url, o) {
    o = o || {};
    let res;
    try {
      res = await fetchImpl(url, {
        headers: Object.assign({ 'User-Agent': UA }, o.headers || {}),
        redirect: o.redirect || 'follow',
        signal: o.signal || AbortSignal.timeout(API_TIMEOUT)
      });
    } catch (e) {
      throw new Error(
        e && (e.name === 'TimeoutError' || e.name === 'AbortError') ? 'itch.io did not answer in time' : 'Could not reach itch.io'
      );
    }
    return res;
  }
  async function api(p, query) {
    loadKey();
    if (!key) throw new Error('Add your itch.io API key first (Settings → Stores)');
    const url = API + p + (query ? '?' + new URLSearchParams(query).toString() : '');
    const res = await get(url, { headers: { Authorization: 'Bearer ' + key, Accept: 'application/json' } });
    let j = null;
    try {
      j = await res.json();
    } catch (e) {}
    if (res.status === 401 || res.status === 403) throw new Error('itch.io did not accept your API key');
    if (!res.ok || (j && Array.isArray(j.errors) && j.errors.length))
      throw new Error(String((j && j.errors && j.errors[0]) || 'itch.io answered ' + res.status).slice(0, 200));
    return j || {};
  }

  // ---------- Browsing ----------
  async function feed(url) {
    const res = await get(url, { headers: { Accept: 'application/rss+xml, application/xml, text/xml' } });
    if (!res.ok) throw new Error('itch.io answered ' + res.status);
    return parseFeed(await res.text()).filter(g => g.windows);
  }
  // Fetch several feeds and merge them (same games only once, order of the first feed first)
  async function feeds(urls) {
    const lists = await Promise.all(
      urls.map(u =>
        feed(u).catch(e => {
          log('itch feed', u, String((e && e.message) || e));
          return null;
        })
      )
    );
    if (lists.every(l => l === null)) throw new Error('itch.io could not be reached');
    const seen = new Set(),
      out = [];
    for (const l of lists)
      for (const g of l || [])
        if (!seen.has(g.url)) {
          seen.add(g.url);
          out.push(g);
        }
    return out;
  }
  // pad: only games with controller support (as stated by the developer on itch.io)
  async function browse(cat, term, pad) {
    term = String(term || '')
      .trim()
      .slice(0, 80);
    if (!term) {
      if (!FEEDS[cat]) throw new Error('Unknown category');
      return { items: await feeds(pad ? PADS.map(p => feedUrl(FEEDS[cat], p)) : [feedUrl(FEEDS[cat])]), pad: !!pad };
    }
    // Search: with a key via the API (knows nothing about controllers, so only without "Controller only"),
    // otherwise (or if the API refuses) via the tag feed
    if (hasKey() && !pad) {
      try {
        const j = await api('/search/games', { query: term, page: '1' });
        const items = arr(j.games)
          .map(g => ({
            id: gameUrl(g.url),
            url: gameUrl(g.url),
            title: String(g.title || '').slice(0, 200),
            cover: imgUrl(g.cover_url || g.still_cover_url),
            price: g.min_price > 0 ? '$' + (g.min_price / 100).toFixed(2) : 'Free',
            free: !(g.min_price > 0),
            genre: g.classification && g.classification !== 'game' ? g.classification : '',
            text: String(g.short_text || '').slice(0, 600),
            date: g.published_at || g.created_at || '',
            windows: !!(g.p_windows || (g.platforms && g.platforms.windows) || arr(g.traits).indexOf('p_windows') > -1)
          }))
          .filter(g => g.url && g.windows);
        if (items.length) return { items, via: 'api' };
      } catch (e) {
        log('itch search api', String((e && e.message) || e));
      }
    }
    const slug = term
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    if (!slug) return { items: [] };
    return { items: await feeds(pad ? PADS.map(p => feedUrl('games', p, slug)) : [feedUrl('games', '', slug)]), via: 'tag', pad: !!pad };
  }

  // ---------- Jobs ----------
  function load() {
    if (jobs) return jobs;
    try {
      jobs = JSON.parse(fs.readFileSync(stateFile(), 'utf8')).jobs || {};
    } catch (e) {
      jobs = {};
    }
    for (const j of Object.values(jobs))
      if (/^(queued|downloading|extracting)$/.test(j.phase)) {
        j.phase = 'error';
        j.error = 'Iris was closed during the install';
      }
    return jobs;
  }
  function save() {
    try {
      fs.mkdirSync(dir(), { recursive: true });
      fs.writeFileSync(stateFile(), JSON.stringify({ v: 1, jobs }));
    } catch (e) {}
  }
  const pub = (id, j) => ({
    id,
    url: j.url,
    name: j.name,
    cover: j.cover || '',
    phase: j.phase,
    p: j.p || 0,
    got: j.got || 0,
    total: j.total || 0,
    speed: j.speed || 0,
    eta: j.eta || 0,
    note: j.note || '',
    error: j.error || '',
    target: j.target || '',
    exe: j.exe || '',
    added: !!j.added,
    op: j.op || 'install'
  });
  let lastEmit = 0;
  function set(id, patch, quiet) {
    const j = Object.assign(load()[id] || {}, patch, { t: Date.now() });
    jobs[id] = j;
    if (!quiet || Date.now() - lastEmit > 400) {
      lastEmit = Date.now();
      save();
      emit(pub(id, j));
    }
    return j;
  }
  const busy = id => {
    const j = load()[id];
    return !!(j && /^(queued|downloading|extracting)$/.test(j.phase));
  };
  function installs() {
    return Object.entries(load())
      .filter(([, j]) => j.phase !== 'uninstalled')
      .map(([id, j]) => pub(id, j))
      .sort((a, b) => (load()[b.id].t || 0) - (load()[a.id].t || 0));
  }
  function stateOf(url) {
    const id = gameUrl(url);
    const j = id && load()[id];
    return j ? pub(id, j) : null;
  }

  function install(o) {
    const url = gameUrl(o && o.url);
    if (!url) throw new Error('Not an itch.io game page');
    if (!hasKey()) throw new Error('Add your itch.io API key first (Settings → Stores)');
    if (busy(url)) return { ok: true, already: true };
    const prev = load()[url] || {};
    if (prev.phase === 'installed' && prev.target && fs.existsSync(prev.target)) throw new Error('Already installed');
    set(url, {
      url,
      name: kit.cleanName(o.title) || prev.name || url.split('/').pop(),
      cover: imgUrl(o.cover) || prev.cover || '',
      phase: 'queued',
      op: 'install',
      p: 0,
      got: 0,
      total: 0,
      error: ''
    });
    queue = queue.then(() => work(url)).catch(e => log('itch queue', String((e && e.message) || e)));
    return { ok: true };
  }

  async function downloadUrl(uploadId, keyId) {
    const q = keyId ? '?download_key_id=' + encodeURIComponent(keyId) : '';
    const res = await get(API + '/uploads/' + uploadId + '/download' + q, {
      headers: { Authorization: 'Bearer ' + key, Accept: 'application/json' },
      redirect: 'manual'
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) return res.headers.get('location');
    let j = null;
    try {
      j = await res.json();
    } catch (e) {}
    if (j && typeof j.url === 'string') return j.url;
    if (res.status === 401 || res.status === 403)
      throw new Error('itch.io does not let you download this game (buy or claim it on itch.io first)');
    throw new Error(String((j && j.errors && j.errors[0]) || 'itch.io gave no download link (' + res.status + ')').slice(0, 200));
  }

  async function work(id) {
    const j = load()[id];
    const ac = new AbortController();
    ctl.set(id, ac);
    let file = '',
      made = '';
    try {
      // 1.–3. Game, uploads, pick a fitting upload
      set(id, { phase: 'downloading', p: 0 });
      const infoRes = await get(id + '/data.json', { headers: { Accept: 'application/json' } });
      let info = null;
      try {
        info = await infoRes.json();
      } catch (e) {}
      if (!info || !info.id) throw new Error('itch.io did not tell which game this is');
      let keyId = '';
      try {
        const k = await api('/profile/owned-keys', { game_ids: String(info.id), per_page: '5' });
        const ok = arr(k.owned_keys).find(x => String(x.game_id || (x.game && x.game.id)) === String(info.id));
        if (ok) keyId = String(ok.id);
      } catch (e) {
        log('itch owned keys', String((e && e.message) || e));
      }
      const ups = await api('/games/' + info.id + '/uploads', keyId ? { download_key_id: keyId } : null);
      const up = pickUpload(ups.uploads);
      if (!up) {
        log(
          'itch uploads',
          id,
          'game',
          info.id,
          arr(ups.uploads).length ? uploadsLog(ups.uploads) : 'none (' + JSON.stringify(ups).slice(0, 300) + ')'
        );
        throw new Error(
          arr(ups.uploads).length
            ? 'This game has no Windows download'
            : 'itch.io lists no downloads for you (it may need to be bought on itch.io)'
        );
      }
      const fname =
        String(up.filename || 'download')
          .replace(/[\u0000-\u001f<>:"/\\|?*]/g, '_')
          .slice(0, 150) || 'download';
      if (INSTALLER.test(fname)) throw new Error('This game comes with its own installer. Open it on itch.io to install it');
      if (!ARCHIVE.test(fname) && !/\.exe$/i.test(fname))
        throw new Error('This download type (' + path.extname(fname) + ') cannot be installed by Iris');
      log('itch install', id, 'game', info.id, 'upload', up.id, fname, up.size || '');

      // 4. Download (a .part file from an earlier attempt is resumed if it is not larger than the upload)
      fs.mkdirSync(dlDir(), { recursive: true });
      file = path.join(dlDir(), info.id + '-' + up.id + '-' + fname);
      const part = file + '.part';
      let full = 0; // already fully loaded (e.g. only unpacking went wrong)?
      try {
        full = fs.statSync(file).size;
      } catch (e) {}
      if (full && (!up.size || full === up.size)) log('itch reuse download', id, file);
      else await fetchUpload();
      async function fetchUpload() {
        let have = 0;
        try {
          have = fs.statSync(part).size;
        } catch (e) {}
        if (have && up.size && have > up.size) {
          try {
            fs.unlinkSync(part);
          } catch (e) {}
          have = 0;
        }
        // Space: rest of the download in the download folder, for archives roughly double unpacked in the games folder
        if (up.size)
          dl.ensureSpace(
            [
              { dir: dlDir(), bytes: up.size - have + MARGIN },
              { dir: itchRoot(), bytes: ARCHIVE.test(fname) ? up.size * 2 : up.size }
            ],
            deps.freeBytes
          );
        set(id, {
          phase: 'downloading',
          p: have && up.size ? have / up.size : 0,
          got: have,
          total: up.size || 0,
          speed: 0,
          eta: 0,
          note: ''
        });
        await dl.download({
          fetch: fetchImpl,
          lookup,
          signal: ac.signal,
          maxRedirects: MAX_REDIRECTS,
          delay: deps.retryDelay,
          part,
          headers: { 'User-Agent': UA },
          getUrl: () => downloadUrl(up.id, keyId), // signed address: fresh on every attempt
          onProgress: pr =>
            set(
              id,
              {
                phase: 'downloading',
                got: pr.got,
                total: pr.total,
                speed: pr.speed,
                eta: pr.eta,
                note: '',
                p: pr.total ? Math.min(0.999, pr.got / pr.total) : 0
              },
              true
            ),
          onRetry: x => {
            set(id, { note: 'Connection lost · trying again in ' + Math.round(x.wait / 1000) + ' s', speed: 0, eta: 0 });
            log('itch retry', id, x.attempt, x.error);
          }
        });
        fs.renameSync(part, file);
      }

      // 5. Unpack or move
      const name = j.name || kit.cleanName(info.title) || 'Game';
      let target = path.join(itchRoot(), kit.cleanName(name) || String(info.id));
      if (fs.existsSync(target) && !(load()[id].target === target)) target = target + ' (' + info.id + ')';
      if (!fs.existsSync(target)) made = target;
      fs.mkdirSync(target, { recursive: true });
      if (ARCHIVE.test(fname)) {
        set(id, { phase: 'extracting', p: 1, target, speed: 0, eta: 0, note: '' });
        await extract(file, target);
        try {
          fs.unlinkSync(file);
        } catch (e) {}
      } else {
        fs.renameSync(file, path.join(target, fname));
      }
      file = '';

      // 6. Into the library
      const exe = kit.findGameExe(target, name);
      let added = false;
      if (exe && deps.addGame) {
        try {
          deps.addGame({ name, exe, dir: path.dirname(exe), store: 'itch.io' });
          added = true;
        } catch (e) {
          log('itch add game', String((e && e.message) || e));
        }
      }
      set(id, { phase: 'installed', p: 1, target, exe: exe || '', added, error: '', name, speed: 0, eta: 0, note: '' });
      log('itch installed', id, target, exe || '(no exe found)');
    } catch (e) {
      const canceled = ac.signal.aborted;
      if (file && canceled) {
        try {
          fs.unlinkSync(file + '.part');
        } catch (e2) {}
      } // on errors the .part file stays: the next attempt resumes
      if (made) {
        try {
          fs.rmSync(made, { recursive: true, force: true });
        } catch (e2) {}
      } // half unpacked: remove it
      set(id, {
        phase: canceled ? 'canceled' : 'error',
        speed: 0,
        eta: 0,
        note: '',
        error: canceled ? '' : String((e && e.message) || e).slice(0, 240)
      });
      log('itch install failed', id, canceled ? 'canceled' : String((e && e.message) || e));
    } finally {
      ctl.delete(id);
    }
  }

  function cancel(id) {
    id = gameUrl(id);
    const c = ctl.get(id);
    const j = load()[id];
    if (c) {
      c.abort();
      return { ok: true };
    }
    if (j && j.phase === 'queued') {
      set(id, { phase: 'canceled' });
      return { ok: true };
    }
    throw new Error('Nothing is being installed');
  }

  function uninstall(id) {
    id = gameUrl(id);
    const j = load()[id];
    if (!j || j.phase !== 'installed') throw new Error('This game was not installed through Iris');
    if (!j.target || !kit.inside(itchRoot(), j.target)) throw new Error('The game folder is not inside the itch.io games folder');
    try {
      fs.rmSync(j.target, { recursive: true, force: true });
    } catch (e) {
      throw new Error('Could not delete the game folder (is the game still running?)');
    }
    if (j.exe && deps.removeGame) {
      try {
        deps.removeGame(j.exe);
      } catch (e) {}
    }
    const fin = set(id, { phase: 'uninstalled', op: 'uninstall', exe: j.exe, added: false, error: '' });
    log('itch uninstalled', id, j.target);
    return pub(id, fin);
  }
  // Game URL of a game installed through Iris for its .exe (for "Uninstall game" in the library)
  function keyForExe(exe) {
    const want = String(exe || '').toLowerCase();
    if (!want) return null;
    for (const [id, j] of Object.entries(load())) if (j.phase === 'installed' && j.exe && j.exe.toLowerCase() === want) return id;
    return null;
  }
  // Cover of the itch.io game (for the library: fallback cover in artwork.js)
  function coverOf(id) {
    const j = load()[gameUrl(id)];
    return j && j.cover ? j.cover : '';
  }
  function folderOf(id) {
    const j = load()[gameUrl(id)];
    return j && j.target && fs.existsSync(j.target) ? j.target : null;
  }
  function games() {
    return Object.values(load())
      .filter(j => j.phase === 'installed' && j.exe && fs.existsSync(j.exe))
      .map(j => ({ name: j.name, exe: j.exe, dir: path.dirname(j.exe), store: 'itch.io' }));
  }
  const anyBusy = () => Object.keys(load()).some(busy);

  return {
    hasKey,
    setKey,
    clearKey,
    browse,
    install,
    cancel,
    uninstall,
    installs,
    stateOf,
    folderOf,
    games,
    keyForExe,
    coverOf,
    busy: anyBusy
  };
}

module.exports = { create, parseFeed, pickUpload, gameUrl, genreOf, feedUrl, FEEDS, PADS };
