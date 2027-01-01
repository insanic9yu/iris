// TorBox (torbox.app): download provider for the Altstore. Iris sends magnet and https links to your own TorBox account,
// shows the progress there and loads finished files into the Iris folder on this PC (Downloads\Iris).
//  - The API key comes from Settings, is stored encrypted with safeStorage in the data folder and never leaves the main process
//    (the UI only learns whether one is set). It only goes to api.torbox.app.
//  - Download addresses TorBox returns must be https and must not point to local/private targets (not via redirects either).
//  - File names are cleaned (no path, no Windows special characters or reserved names); nothing is ever overwritten.
//  - Flow: add() → (TorBox downloads) → list() shows progress → download() fetches the file, pause()/resume()/cancel() control the transfer.
//  - deps.onSaved({ key, file, title }) is called after every download saved completely (Iris starts the install with it, repack.js).
//  - Automatic: whatever was sent via add() Iris loads to the PC by itself as soon as TorBox is done (polling every 20 s in
//    the background, also after a restart; can be turned off with deps.auto = () => false).
//  - Several files (e.g. a FitGirl repack) Iris loads one by one into a folder "<name>.part" (at the end "<name>"), not as a ZIP:
//    TorBox builds ZIPs while downloading and cannot resume them (pause = from the start). Single files it can,
//    and unpacking afterwards is not needed (half the space). Finished files are skipped when resuming.
//  - The transfer itself runs through dl.js: resume after drops (also after a restart of Iris, the .part file
//    is remembered), retry with a fresh address, space check beforehand, speed and remaining time.
const fs = require('fs');
const path = require('path');
const alt = require('../../linkcheck');
const dl = require('../../dl');

const BASE = 'https://api.torbox.app/v1/api';
const API_TIMEOUT = 20000;
const MAX_REDIRECTS = 3;
const AUTO_EVERY = 20000;
const MARGIN = 512 * 1048576; // headroom on the drive beyond the file size
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;

function safeName(n, fallback) {
  let s = String(n || '')
    .replace(/[\u0000-\u001f<>:"/\\|?*]/g, '_')
    .replace(/^[\s.]+|[\s.]+$/g, '')
    .slice(0, 150);
  if (!s || RESERVED.test(s)) s = (fallback || 'download') + (s ? '_' + s : '');
  return s;
}
function nameFromDisposition(h) {
  const v = String(h || '');
  let m = v.match(/filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/);
  if (m) {
    try {
      return decodeURIComponent(m[1].trim().replace(/^"|"$/g, ''));
    } catch (e) {}
  }
  m = v.match(/filename\s*=\s*"([^"]+)"/) || v.match(/filename\s*=\s*([^;]+)/);
  return m ? m[1].trim() : '';
}
// Size of a file or a folder (with content)
function sizeOf(p) {
  let st;
  try {
    st = fs.statSync(p);
  } catch (e) {
    return 0;
  }
  if (!st.isDirectory()) return st.size;
  let n = 0;
  for (const e of fs.readdirSync(p, { withFileTypes: true })) n += sizeOf(path.join(p, e.name));
  return n;
}
// Path of a file from the torrent ("Game/fg-01.bin") below root: each part cleaned, never outside root
function filePath(root, rel) {
  const parts = String(rel || '')
    .split(/[\\/]+/)
    .filter(x => x && x !== '.' && x !== '..')
    .map(x => safeName(x, 'file'));
  if (!parts.length) return '';
  const p = path.join(root, ...parts);
  const r = path.relative(root, p);
  return r && !r.startsWith('..') && !path.isAbsolute(r) ? p : '';
}
// Rename with short retries: on Windows virus scanners sometimes hold freshly written files briefly (EPERM/EBUSY)
async function renameRetry(from, to) {
  for (let i = 0; ; i++) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (e) {
      if (i >= 8 || !/^(EPERM|EBUSY|EACCES)$/.test(e.code)) throw e;
      await new Promise(r => setTimeout(r, 250 * (i + 1)));
    }
  }
}
function uniquePath(dir, name) {
  const ext = path.extname(name),
    base = name.slice(0, name.length - ext.length);
  let p = path.join(dir, name);
  for (let i = 2; fs.existsSync(p) || fs.existsSync(p + '.part'); i++) p = path.join(dir, base + ' (' + i + ')' + ext);
  return p;
}

function create(deps) {
  const log = deps.log || (() => {});
  const fetchImpl = deps.fetch || fetch;
  const lookup = deps.lookup || alt.defaultLookup;
  const safe = deps.safeStorage || null;
  const dir = () => (typeof deps.dir === 'function' ? deps.dir() : deps.dir);
  const keyFile = () => path.join(dir(), 'torbox.json');
  const doneFile = () => path.join(dir(), 'torbox-downloads.json');
  const canSeal = () => !!(safe && safe.isEncryptionAvailable());
  let key = null,
    loaded = false;
  const transfers = new Map(); // "torrent:12" → { state, got, total, file, part, error, ctl }
  let names = {}; // "torrent:12" → title from the Altstore (TorBox names torrents only by hash at first)
  const seen = new Set(); // states already logged (only for debugging)
  let done = {}; // "torrent:12" → { file, size, t } (fully loaded, kept over restarts)
  let parts = {}; // "torrent:12" → { file, part, total } (started, to resume after a restart)
  let auto = {}; // "torrent:12" → time: load to the PC automatically as soon as TorBox is done
  let autoTimer = null;

  // Only remember the key as loaded once safeStorage is ready: before app.whenReady() Electron cannot decrypt,
  // a too early call (e.g. the start timer below) must not lose the stored key for the whole session
  let keyLoaded = false;
  function loadKey() {
    if (keyLoaded) return;
    let j = null;
    try {
      j = JSON.parse(fs.readFileSync(keyFile(), 'utf8'));
    } catch (e) {
      keyLoaded = true;
      return;
    } // no file: no key
    if (!(j && typeof j.key === 'string')) {
      keyLoaded = true;
      return;
    }
    if (!canSeal()) return; // try again later
    keyLoaded = true;
    try {
      key = safe.decryptString(Buffer.from(j.key, 'base64'));
    } catch (e) {
      key = null;
    }
  }
  function load() {
    loadKey();
    if (loaded) return;
    loaded = true;
    try {
      const j = JSON.parse(fs.readFileSync(doneFile(), 'utf8'));
      done = j.done || {};
      names = j.names || {};
      parts = j.parts || {};
      auto = j.auto || {};
    } catch (e) {
      done = {};
      names = {};
      parts = {};
      auto = {};
    }
  }
  function saveDone() {
    try {
      fs.mkdirSync(dir(), { recursive: true });
      fs.writeFileSync(doneFile(), JSON.stringify({ v: 1, done, names, parts, auto }));
    } catch (e) {}
  }
  const hasKey = () => {
    load();
    return !!key;
  };

  // ---------- Key ----------
  async function setKey(k) {
    load();
    k = String(k || '').trim();
    if (!/^[A-Za-z0-9_\-.]{16,200}$/.test(k)) throw new Error('This does not look like a TorBox API key');
    if (!canSeal()) throw new Error('Secure storage is not available on this PC, so the key cannot be saved');
    const old = key;
    key = k;
    try {
      await call('GET', '/user/me');
    } catch (e) {
      key = old;
      throw e;
    }
    try {
      fs.writeFileSync(keyFile(), JSON.stringify({ v: 1, key: safe.encryptString(k).toString('base64') }));
    } catch (e) {
      key = old;
      throw new Error('Could not save the key');
    }
    return { ok: true };
  }
  function clearKey() {
    load();
    key = null;
    try {
      fs.unlinkSync(keyFile());
    } catch (e) {}
    return { ok: true };
  }

  // ---------- API ----------
  async function call(method, p, o) {
    load();
    if (!key) throw new Error('Add your TorBox API key first (Settings → Altstores)');
    o = o || {};
    let url = BASE + p;
    if (o.query) url += '?' + new URLSearchParams(o.query).toString();
    const init = {
      method,
      headers: { Authorization: 'Bearer ' + key, Accept: 'application/json' },
      signal: AbortSignal.timeout(API_TIMEOUT)
    };
    if (o.form) {
      init.body = o.form;
    } else if (o.urlencoded) {
      init.body = new URLSearchParams(o.urlencoded).toString();
      init.headers['Content-Type'] = 'application/x-www-form-urlencoded';
    } else if (o.json) {
      init.body = JSON.stringify(o.json);
      init.headers['Content-Type'] = 'application/json';
    }
    let res;
    try {
      res = await fetchImpl(url, init);
    } catch (e) {
      throw new Error(
        e && (e.name === 'TimeoutError' || e.name === 'AbortError') ? 'TorBox did not answer in time' : 'Could not reach TorBox'
      );
    }
    let j = null;
    try {
      j = await res.json();
    } catch (e) {}
    if (res.status === 401 || res.status === 403) throw new Error('TorBox did not accept your API key');
    if (!res.ok || (j && j.success === false))
      throw new Error(String((j && (j.detail || j.error)) || 'TorBox answered ' + res.status).slice(0, 200));
    return j || {};
  }

  function remember(kind, id, title) {
    if (!id || typeof title !== 'string' || !title.trim()) return;
    names[kind + ':' + id] = title.trim().slice(0, 300);
    const keys = Object.keys(names);
    if (keys.length > 500) delete names[keys[0]];
    saveDone();
  }

  // ---------- Adding ----------
  async function add(uri, title) {
    if (!alt.isAllowedDownloadUri(uri)) throw new Error('This link cannot be sent');
    if (/^magnet:/i.test(uri)) {
      const f = new FormData();
      f.append('magnet', uri);
      f.append('seed', '1');
      f.append('allow_zip', 'true');
      const j = await call('POST', '/torrents/createtorrent', { form: f });
      const id = j.data && j.data.torrent_id;
      remember('torrent', id, title);
      watch('torrent', id);
      return { ok: true, kind: 'torrent', id, detail: j.detail || '' };
    }
    const j = await call('POST', '/webdl/createwebdownload', { urlencoded: { link: uri } });
    const id = j.data && (j.data.webdownload_id || j.data.web_id);
    remember('web', id, title);
    watch('web', id);
    return { ok: true, kind: 'web', id, detail: j.detail || '' };
  }

  // ---------- List ----------
  const kindPath = k => (k === 'torrent' ? 'torrents' : 'webdl');
  function norm(kind, x) {
    const files = Array.isArray(x.files) ? x.files : [];
    const st = String(x.download_state || '').toLowerCase();
    // done at TorBox: one of the flags is enough (depending on the torrent TorBox does not set all of them)
    const ready = !!(
      x.download_finished ||
      x.download_present ||
      x.cached === true ||
      (x.progress || 0) >= 1 ||
      /^(cached|completed|uploading|seeding)/.test(st)
    );
    let state = ready
      ? 'ready'
      : /error|failed/.test(st)
        ? 'error'
        : /paus/.test(st)
          ? 'paused'
          : /stalled/.test(st)
            ? 'stalled'
            : /queue/.test(st)
              ? 'queued'
              : /metadl|checking|allocating|fetching/.test(st)
                ? 'meta'
                : 'downloading';
    const key2 = kind + ':' + x.id,
      t = transfers.get(key2),
      d = done[key2];
    const tag = key2 + '|' + st + '|' + !!x.download_finished + !!x.download_present + x.cached + '|' + state;
    if (!seen.has(tag)) {
      seen.add(tag);
      log('torbox item', tag, 'progress', x.progress, 'eta', x.eta);
    }
    let name = String(x.name || '')
      .trim()
      .slice(0, 300);
    if (!name || /^[0-9a-f]{32,64}$/i.test(name)) name = names[key2] || (state === 'ready' ? 'Download ' + x.id : 'Fetching name…');
    return {
      key: key2,
      kind,
      id: x.id,
      name,
      size: x.size || 0,
      progress: ready ? 1 : Math.max(0, Math.min(1, x.progress || 0)),
      state,
      stateText: st,
      speed: x.download_speed || 0,
      eta: x.eta > 0 && x.eta < 604800 ? x.eta : 0,
      files: files.length,
      created: Date.parse(x.created_at) || 0,
      local: localOf(key2, t, d),
      auto: !!auto[key2]
    };
  }
  // State on this PC: running/paused, done, or started before a restart (then like paused, A resumes)
  function localOf(k, t, d) {
    // paused: what is really on the disk (the progress report only comes every 250 ms)
    if (t)
      return {
        state: t.state,
        got: t.state === 'paused' && t.part ? sizeOf(t.part) : t.got,
        total: t.total,
        speed: t.speed || 0,
        eta: t.eta || 0,
        note: t.note || '',
        error: t.error || ''
      };
    if (d && fs.existsSync(d.file)) return { state: 'done', got: d.size, total: d.size };
    const p = parts[k];
    if (p && p.part && fs.existsSync(p.part)) return { state: 'paused', got: sizeOf(p.part), total: p.total || 0 };
    return null;
  }
  async function list() {
    const q = { bypass_cache: 'true' };
    const [a, b] = await Promise.all([call('GET', '/torrents/mylist', { query: q }), call('GET', '/webdl/mylist', { query: q })]);
    const items = []
      .concat((Array.isArray(a.data) ? a.data : []).map(x => norm('torrent', x)))
      .concat((Array.isArray(b.data) ? b.data : []).map(x => norm('web', x)));
    items.sort((x, y) => y.created - x.created);
    return { items: items.slice(0, 200), folder: deps.downloadsDir() };
  }

  async function control(kind, id, op) {
    id = parseInt(id, 10);
    if (!id || (kind !== 'torrent' && kind !== 'web')) throw new Error('Unknown download');
    if (op === 'delete') {
      cancel(kind, id, true);
      delete auto[kind + ':' + id];
      saveDone();
      if (kind === 'torrent') await call('POST', '/torrents/controltorrent', { json: { torrent_id: id, operation: 'delete' } });
      else await call('POST', '/webdl/controlwebdownload', { json: { webdl_id: id, operation: 'delete' } });
    } else if ((op === 'pause' || op === 'resume') && kind === 'torrent')
      await call('POST', '/torrents/controltorrent', { json: { torrent_id: id, operation: op } });
    else throw new Error('Not possible for this download');
    return { ok: true };
  }

  // ---------- Loading to the PC ----------
  // Details of the download at TorBox: name, size, files ({ id, name, size })
  async function info(kind, id) {
    const raw = await call('GET', '/' + kindPath(kind) + '/mylist', { query: { id: String(id), bypass_cache: 'true' } });
    const it = Array.isArray(raw.data) ? raw.data[0] : raw.data;
    if (!it) throw new Error('TorBox does not know this download any more');
    const files = (Array.isArray(it.files) ? it.files : []).map(f => ({
      id: f.id,
      name: String(f.name || f.short_name || ''),
      short: String(f.short_name || ''),
      size: Number(f.size) || 0
    }));
    return { name: String(it.name || ''), size: Number(it.size) || files.reduce((n, f) => n + f.size, 0), files };
  }
  // Fresh download address for a file (links expire, so new before every attempt)
  async function link(kind, id, fileId) {
    const q = { token: key, zip_link: 'false', file_id: String(fileId) };
    if (kind === 'torrent') q.torrent_id = String(id);
    else q.web_id = String(id);
    const j = await call('GET', '/' + kindPath(kind) + '/requestdl', { query: q });
    if (typeof j.data !== 'string') throw new Error('TorBox gave no download link');
    return j.data;
  }

  async function download(kind, id) {
    id = parseInt(id, 10);
    if (!id || (kind !== 'torrent' && kind !== 'web')) throw new Error('Unknown download');
    const k = kind + ':' + id;
    load();
    const cur = transfers.get(k);
    if (cur && (cur.state === 'downloading' || cur.state === 'starting')) return { ok: true };
    delete auto[k];
    // only started downloads are resumed (paused, after an error or from before a restart), otherwise a new file (never overwrite)
    const p = parts[k];
    const t =
      cur && cur.state !== 'done' && cur.part && fs.existsSync(cur.part)
        ? cur
        : !cur && p && p.part && fs.existsSync(p.part)
          ? { state: 'paused', got: 0, total: p.total || 0, file: p.file, part: p.part, folder: !!p.folder, error: '' }
          : { state: 'starting', got: 0, total: 0, file: '', part: '', error: '' };
    t.state = 'starting';
    t.error = '';
    t.note = '';
    t.ctl = new AbortController();
    transfers.set(k, t);
    saveDone();
    run(kind, id, t).catch(e => {
      if (t.state === 'paused' || t.state === 'canceled') return;
      t.state = 'error';
      t.note = '';
      t.speed = 0;
      t.error = String((e && e.message) || e).slice(0, 200);
      log('torbox download failed', k, t.error);
    });
    return { ok: true };
  }

  async function run(kind, id, t) {
    const k = kind + ':' + id;
    const target = deps.downloadsDir();
    fs.mkdirSync(target, { recursive: true });
    const inf = await info(kind, id);
    if (t.ctl.signal.aborted) return;
    if (!inf.files.length) throw new Error('TorBox lists no files for this download');
    const folder = inf.files.length > 1;
    // Space: what is still missing; a single ZIP file is unpacked afterwards (the same amount again next to it)
    const have = t.part ? sizeOf(t.part) : 0;
    const zipLike = !folder && /\.zip$/i.test(inf.files[0].short || inf.files[0].name);
    if (inf.size)
      dl.ensureSpace([{ dir: target, bytes: Math.max(0, inf.size - have) + (zipLike ? inf.size : 0) + MARGIN }], deps.freeBytes);
    const remember = () => {
      if (!parts[k] || parts[k].part !== t.part || parts[k].total !== t.total) {
        parts[k] = { file: t.file, part: t.part, total: t.total, folder };
        saveDone();
      }
    };
    const common = (fileId, base, total) => ({
      fetch: fetchImpl,
      lookup,
      signal: t.ctl.signal,
      maxRedirects: MAX_REDIRECTS,
      delay: deps.retryDelay,
      getUrl: () => link(kind, id, fileId),
      onProgress: pr => {
        t.state = 'downloading';
        t.note = '';
        t.got = base + pr.got;
        t.total = total || pr.total;
        t.speed = pr.speed;
        t.eta = pr.speed > 0 && t.total > t.got ? Math.round((t.total - t.got) / pr.speed) : 0;
        remember();
      },
      onRetry: x => {
        t.note = 'Connection lost · trying again in ' + Math.round(x.wait / 1000) + ' s';
        t.speed = 0;
        t.eta = 0;
        log('torbox retry', k, x.attempt, x.error);
      }
    });
    const stop = e => {
      if (e && e.name === 'AbortError') return null;
      throw e;
    };
    let got = 0;
    if (!folder) {
      const f = inf.files[0];
      const res = await dl
        .download(
          Object.assign(common(f.id, 0, 0), {
            part: t.part,
            choose: (resp, url) => {
              let n = nameFromDisposition(resp.headers.get('content-disposition'));
              if (!n) {
                try {
                  n = decodeURIComponent(path.basename(new URL(resp.url || url).pathname));
                } catch (e) {}
              }
              if (!n || n.length < 2) n = f.short || path.basename(f.name) || inf.name || 'download';
              t.file = uniquePath(target, safeName(n, 'download'));
              t.part = t.file + '.part';
              return t.part;
            }
          })
        )
        .catch(stop);
      if (!res || t.ctl.signal.aborted) return;
      got = res.got;
    } else {
      // Folder: name of the torrent; if all files share the same first folder ("Game/…"), it is not created twice
      const first = inf.files.map(f => f.name.split(/[\\/]+/)[0]);
      const shared = inf.files.every(f => /[\\/]/.test(f.name)) && first.every(x => x === first[0]) ? first[0] : '';
      if (!t.part) {
        const n = (inf.name && !/^[0-9a-f]{32,64}$/i.test(inf.name) ? inf.name : '') || shared || names[k] || 'Download ' + id;
        t.file = uniquePath(target, safeName(n, 'download'));
        t.part = t.file + '.part';
      }
      fs.mkdirSync(t.part, { recursive: true });
      t.total = inf.size;
      remember();
      let base = 0;
      for (const f of inf.files) {
        const rel = shared ? f.name.slice(shared.length).replace(/^[\\/]+/, '') : f.name;
        const dest = filePath(t.part, rel);
        if (!dest) throw new Error('A file in this download has an unusable name');
        // already done (e.g. before the pause): skip
        if (fs.existsSync(dest) && (!f.size || sizeOf(dest) === f.size)) {
          base += sizeOf(dest);
          t.got = base;
          continue;
        }
        const res = await dl.download(Object.assign(common(f.id, base, inf.size), { part: dest + '.part' })).catch(stop);
        if (!res || t.ctl.signal.aborted) return;
        await renameRetry(dest + '.part', dest);
        base += res.got;
      }
      got = base;
    }
    await renameRetry(t.part, t.file);
    t.state = 'done';
    t.got = got;
    t.speed = 0;
    t.eta = 0;
    t.note = '';
    delete parts[k];
    done[k] = { file: t.file, size: got, t: Date.now(), folder };
    saveDone();
    log('torbox saved', path.basename(t.file), got, folder ? '(' + inf.files.length + ' files)' : '');
    if (deps.onSaved) {
      try {
        deps.onSaved({ key: k, file: t.file, folder, title: names[k] || '' });
      } catch (e) {
        log('torbox onSaved failed', String((e && e.message) || e));
      }
    }
  }

  function pause(kind, id) {
    const t = transfers.get(kind + ':' + parseInt(id, 10));
    if (!t || (t.state !== 'downloading' && t.state !== 'starting')) return { ok: false };
    t.state = 'paused';
    t.ctl.abort();
    return { ok: true };
  }
  function cancel(kind, id, silent) {
    const k = kind + ':' + parseInt(id, 10),
      t = transfers.get(k);
    if (!t) return { ok: !!silent };
    t.state = 'canceled';
    try {
      t.ctl.abort();
    } catch (e) {}
    if (t.part)
      setTimeout(() => {
        try {
          fs.rmSync(t.part, { recursive: true, force: true });
        } catch (e) {}
      }, 300);
    transfers.delete(k);
    delete parts[k];
    saveDone();
    return { ok: true };
  }
  // Path of a fully loaded file (only from our own entries, never given by the UI)
  function fileOf(kind, id) {
    const d = done[kind + ':' + parseInt(id, 10)];
    return d && fs.existsSync(d.file) ? d.file : null;
  }

  // Is a download to this PC running right now? (then the download folder must not be cleared)
  function busy() {
    for (const t of transfers.values()) if (t.state === 'downloading' || t.state === 'starting') return true;
    return false;
  }

  // ---------- Loading to the PC automatically ----------
  const autoOn = () => !deps.auto || deps.auto() !== false;
  function watch(kind, id) {
    if (!id) return;
    auto[kind + ':' + id] = Date.now();
    saveDone();
    schedule();
  }
  function schedule() {
    if (autoTimer || !Object.keys(auto).length) return;
    autoTimer = setTimeout(() => {
      autoTick()
        .catch(e => log('torbox auto', String((e && e.message) || e)))
        .finally(() => {
          autoTimer = null;
          schedule();
        });
    }, deps.autoEvery || AUTO_EVERY);
    if (autoTimer.unref) autoTimer.unref();
  }
  async function autoTick() {
    load();
    if (!key || !Object.keys(auto).length || !autoOn()) return;
    const items = (await list()).items,
      byKey = new Map(items.map(x => [x.key, x]));
    let changed = false;
    for (const k of Object.keys(auto)) {
      const it = byKey.get(k);
      // no longer at TorBox, error or older than 7 days: stop watching
      if (!it || it.state === 'error' || Date.now() - auto[k] > 7 * 864e5) {
        delete auto[k];
        changed = true;
        continue;
      }
      if (it.state !== 'ready') continue;
      if (it.local) {
        delete auto[k];
        changed = true;
        continue;
      } // already on the PC (or started)
      log('torbox auto download', k);
      await download(it.kind, it.id).catch(e => log('torbox auto download failed', k, String((e && e.message) || e)));
    }
    if (changed) saveDone();
  }
  // At start: resume watching from before a restart
  const boot = setTimeout(() => {
    try {
      load();
      schedule();
    } catch (e) {}
  }, 0);
  if (boot.unref) boot.unref();

  // Title from the Altstore for a download (for the install)
  function titleOf(kind, id) {
    load();
    return names[kind + ':' + parseInt(id, 10)] || '';
  }

  return { hasKey, setKey, clearKey, add, list, control, download, pause, cancel, fileOf, titleOf, busy };
}

module.exports = { create, safeName, nameFromDisposition };
