// Runs as its own process (started by scrapers.js) and runs the scrapers from the folder "scrapers".
// The process runs with Node's permission model (--permission): read only in the scraper folder and this file, no writing,
// no programs, no workers, no native modules. Network (fetch) is allowed, because that is what scrapers are for.
// Everything coming from here is checked again by scrapers.js (cleanItem); this process counts as untrusted.
//
// Messages (over the IPC channel of child_process.fork):
//   Iris → host: { type: 'browse', req, id, term, limit, category? } · { type: 'abort', req } · { type: 'ping', req }
//   Host → Iris: { type: 'ready', mods: [{ id, name, cats }], failed: [{ file, error }] }
//                { type: 'result', req, items } · { type: 'error', req, error } · { type: 'pong', req }
const fs = require('fs');
const path = require('path');

const dir = process.argv[2];
const MAX_RAW = 5000; // Iris does not accept more entries anyway
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const msg = e => String((e && e.message) || e).slice(0, 200);

const mods = new Map();
const failed = [];
let files = [];
try {
  files = fs
    .readdirSync(dir)
    .filter(f => /\.js$/i.test(f) && !f.startsWith('_'))
    .sort();
} catch (e) {
  /* no folder: no scrapers*/
}
for (const f of files) {
  try {
    const m = require(path.join(dir, f));
    if (!m || typeof m.browse !== 'function') throw new Error('exports no browse() function');
    const cats = (Array.isArray(m.categories) ? m.categories : [])
      .map(c => ({ id: str(c && c.id, 40), name: str(c && c.name, 40) }))
      .filter(c => c.id && c.name)
      .slice(0, 10);
    const id = f.replace(/\.js$/i, '');
    mods.set(id, { id, name: str(m.name, 60) || id, cats, browse: m.browse });
  } catch (e) {
    failed.push({ file: f, error: msg(e) });
  }
}

const send = m => {
  try {
    process.send(m);
  } catch (e) {
    /* Iris is gone*/
  }
};
const running = new Map(); // req → AbortController

process.on('message', async m => {
  if (!m || typeof m !== 'object') return;
  if (m.type === 'ping') return send({ type: 'pong', req: m.req });
  if (m.type === 'abort') {
    const c = running.get(m.req);
    if (c) c.abort();
    return;
  }
  if (m.type !== 'browse') return;
  const mod = mods.get(m.id);
  if (!mod) return send({ type: 'error', req: m.req, error: 'Unknown scraper' });
  const ctl = new AbortController();
  running.set(m.req, ctl);
  try {
    const args = { term: String(m.term || ''), limit: m.limit | 0, signal: ctl.signal };
    if (m.category) args.category = String(m.category);
    const res = await mod.browse(args);
    if (!Array.isArray(res)) throw new Error('browse() must return a list');
    // only plain data back; anything that cannot be sent as JSON becomes an error of this tab
    send({ type: 'result', req: m.req, items: JSON.parse(JSON.stringify(res.slice(0, MAX_RAW))) });
  } catch (e) {
    send({ type: 'error', req: m.req, error: msg(e) });
  } finally {
    running.delete(m.req);
  }
});
process.on('disconnect', () => process.exit(0)); // Iris quit or crashed: go along
process.on('unhandledRejection', () => {
  /* errors of a scraper outside browse(): ignore*/
});

send({ type: 'ready', mods: [...mods.values()].map(({ id, name, cats }) => ({ id, name, cats })), failed });
