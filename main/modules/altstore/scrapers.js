// Scrapers for the Altstore: own modules in the folder "scrapers" next to this file provide the entries (title + download links).
// Iris itself fetches no lists from the internet; where the data comes from is decided by the scraper alone.
//
// A scraper is a CommonJS file scrapers/<name>.js (files starting with "_" are ignored; example: scrapers/fitgirl.js):
//   module.exports = {
//     name: 'Display name',                                  // becomes the tab in the Altstore
//     async browse({ term, limit, signal }) { return [ { title, uris: ['https://…', 'magnet:?xt=…'], date?, size? } ]; }
//   };
//  - term === '' → the newest entries, otherwise search for the term; limit = highest number of entries, signal = abort on timeout
//  - optional: categories: [ { id: 'popular', name: 'Popular' }, … ] (≤ 10). Then when browsing each category is its own
//    tab: browse() is called per category with { term: '', category: id } (each with its own time limit and its own
//    error message). For a search there is only one tab per scraper, category is undefined then.
//  - errors and timeouts (30 s) of a scraper only affect its own tab (message there), never the others
//  - The results are checked and limited: title ≤ 300 characters, only http(s) and magnet: addresses (≤ 10 per entry), ≤ 500 entries
//
// Isolation: scrapers do NOT run in the main process but in their own process (scraper-host.js) with Node's permission model
// (--permission). They may only read their own folder and use the network, but write nothing, start no programs and
// read neither Iris' data (Steam token, keys) nor other files. The process starts on first need, is ended after
// 5 minutes of idle and ended hard for a hanging scraper (endless loop), and restarted the next time.
const path = require('path');
const { fork } = require('child_process');
const { isAllowedDownloadUri } = require('../../linkcheck');

const TIMEOUT_MS = 30000;
const MAX_ITEMS = 500;
const IDLE_MS = 5 * 60e3;
const HOST = path.join(__dirname, 'scraper-host.js');
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

// Check one entry of a scraper; null = unusable
function cleanItem(x, source) {
  if (!x || typeof x !== 'object') return null;
  const title = str(x.title, 300).replace(/[\u0000-\u001f]/g, '');
  const uris = Array.isArray(x.uris) ? x.uris.filter(isAllowedDownloadUri).slice(0, 10) : [];
  if (!title || !uris.length) return null;
  let date = str(x.date || x.uploadDate, 40);
  if (date && Number.isNaN(Date.parse(date))) date = '';
  const size = typeof x.size === 'number' ? String(x.size) : str(x.size || x.fileSize, 40);
  return { title, uris, date, size, source };
}

// In a packaged app files live in app.asar; the scraper process reads real files from app.asar.unpacked
// (package.json → build.asarUnpack), because the permission model only allows real paths.
const unpacked = p => p.replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2');

// Starts scraper-host.js with the permission model. Under Electron the process runs as plain Node (ELECTRON_RUN_AS_NODE).
function spawnHost(dir) {
  const host = unpacked(HOST);
  return fork(host, [dir], {
    execArgv: ['--permission', '--allow-fs-read=' + dir, '--allow-fs-read=' + host],
    env: Object.assign({}, process.env, { ELECTRON_RUN_AS_NODE: '1' }),
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    windowsHide: true
  });
}

// deps: { dir, log, timeoutMs?, spawn?(dir) }
function create(deps) {
  const log = deps.log || (() => {});
  const dir = unpacked(path.resolve(typeof deps.dir === 'function' ? deps.dir() : deps.dir));
  const timeoutMs = deps.timeoutMs || TIMEOUT_MS;
  const spawn = deps.spawn || spawnHost;
  let child = null,
    ready = null,
    idle = null,
    seq = 0;
  const waiting = new Map(); // req → { resolve, timer }

  function stop(reason) {
    const c = child;
    child = null;
    ready = null;
    clearTimeout(idle);
    for (const [req, w] of waiting) {
      clearTimeout(w.timer);
      waiting.delete(req);
      w.resolve({ type: 'error', error: reason });
    }
    if (c) {
      try {
        c.kill();
      } catch (e) {
        /* already gone*/
      }
    }
  }

  // Start the process (once) and wait for its scraper list
  function start() {
    if (ready) return ready;
    ready = new Promise(resolve => {
      let c;
      try {
        c = spawn(dir);
      } catch (e) {
        log('scraper host not started', String((e && e.message) || e));
        resolve([]);
        return;
      }
      child = c;
      let err = '';
      if (c.stderr)
        c.stderr.on('data', d => {
          err = (err + d).slice(-500);
        });
      const boot = setTimeout(() => {
        log('scraper host did not start', err);
        resolve([]);
        stop('The scraper process did not start');
      }, 15000);
      c.on('message', m => {
        if (!m || typeof m !== 'object') return;
        if (m.type === 'ready') {
          clearTimeout(boot);
          for (const f of Array.isArray(m.failed) ? m.failed : []) log('scraper not loaded', str(f && f.file, 100), str(f && f.error, 200));
          const mods = (Array.isArray(m.mods) ? m.mods : [])
            .map(x => ({
              id: str(x && x.id, 100),
              name: str(x && x.name, 60) || str(x && x.id, 60),
              cats: (Array.isArray(x && x.cats) ? x.cats : [])
                .map(k => ({ id: str(k && k.id, 40), name: str(k && k.name, 40) }))
                .filter(k => k.id && k.name)
                .slice(0, 10)
            }))
            .filter(x => x.id);
          resolve(mods);
          return;
        }
        const w = waiting.get(m.req);
        if (w) {
          clearTimeout(w.timer);
          waiting.delete(m.req);
          w.resolve(m);
        }
      });
      c.on('exit', code => {
        clearTimeout(boot);
        if (child !== c) return;
        if (code) log('scraper host exited', code, err.trim().split(/\r?\n/).pop() || '');
        resolve([]);
        stop('The scraper process stopped');
      });
      c.on('error', e => {
        log('scraper host error', String((e && e.message) || e));
      });
    });
    return ready;
  }

  // End the process after a while without requests (saves memory), it restarts on the next browse
  function touch() {
    clearTimeout(idle);
    idle = setTimeout(() => {
      if (!waiting.size) stop('idle');
    }, IDLE_MS);
    if (idle.unref) idle.unref();
  }

  // Send a message and wait for the answer (at most ms)
  function ask(m, ms) {
    return new Promise(resolve => {
      const req = ++seq;
      const timer = setTimeout(() => {
        waiting.delete(req);
        resolve(null);
      }, ms);
      waiting.set(req, { resolve, timer });
      try {
        child.send(Object.assign({ req }, m));
      } catch (e) {
        clearTimeout(timer);
        waiting.delete(req);
        resolve({ type: 'error', error: 'The scraper process stopped' });
      }
    });
  }

  async function list() {
    const mods = await start();
    touch();
    return mods.map(m => ({ id: m.id, name: m.name }));
  }

  // cat: { id, name } or null; title: name of the tab
  async function run(m, term, limit, cat, title) {
    const id = cat ? m.id + ':' + cat.id : m.id;
    try {
      if (!child) throw new Error('The scraper process stopped');
      const msg = { type: 'browse', id: m.id, term, limit };
      if (cat) msg.category = cat.id;
      const req = seq + 1;
      const r = await ask(msg, timeoutMs);
      if (!r) {
        // Time is up: let the scraper abort. If the process then does not even answer a ping,
        // it hangs (e.g. endless loop) and is ended; it restarts on the next browse.
        try {
          child && child.send({ type: 'abort', req });
        } catch (e) {
          /* gone*/
        }
        if (child && !(await ask({ type: 'ping' }, 3000))) {
          log('scraper host hangs, restarting', id);
          stop('The scraper took too long');
        }
        throw new Error('The scraper took too long');
      }
      if (r.type === 'error') throw new Error(str(r.error, 200) || 'The scraper failed');
      if (r.type !== 'result' || !Array.isArray(r.items)) throw new Error('browse() must return a list');
      const items = r.items
        .map(x => cleanItem(x, m.name))
        .filter(Boolean)
        .slice(0, limit);
      return { title, id, count: items.length, items };
    } catch (e) {
      log('scraper failed', id, String((e && e.message) || e));
      return { title, id, count: 0, items: [], error: String((e && e.message) || e).slice(0, 200) };
    }
  }

  // Query all scrapers. When browsing, each category of a scraper becomes its own tab; if there are several scrapers,
  // "All" (newest first, without duplicate entries) comes first. Answer as the Altstore tab needs it.
  async function browse(term, limit) {
    const max = Math.max(1, Math.min(MAX_ITEMS, limit | 0 || 150)),
      q = String(term || '')
        .trim()
        .slice(0, 100);
    const mods = await start();
    const many = mods.length > 1;
    const jobs = [];
    for (const m of mods) {
      if (!q && m.cats.length) {
        for (const c of m.cats) jobs.push(run(m, q, max, c, many ? m.name + ' · ' + c.name : c.name));
      } else jobs.push(run(m, q, max, null, m.name));
    }
    const secs = await Promise.all(jobs);
    touch();
    const sections = secs.map(s => Object.assign({ url: '' }, s));
    if (many) {
      const seen = new Set();
      const all = []
        .concat(...secs.map(s => s.items))
        .filter(it => {
          const k = it.uris[0];
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        })
        .sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0));
      sections.unshift({ title: 'All', url: '', count: all.length, items: all.slice(0, max) });
    }
    return { sections, scrapers: mods.map(m => ({ id: m.id, name: m.name })) };
  }

  return { list, browse, close: () => stop('closed') };
}

module.exports = { create, cleanItem, TIMEOUT_MS };
