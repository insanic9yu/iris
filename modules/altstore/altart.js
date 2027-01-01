// Altstore images: for a title from a JSON source, look for the matching cover in the Steam store (like the normal store,
// no key needed). Titles in the sources are often release names ("Game Name v1.2.3 [Repack] + DLC"); they are
// cleaned first and a match is only taken if its name really resembles the title, so no wrong images appear.
// Matches are stored permanently, failures are retried after 7 days. Only titles the UI is currently
// showing are looked up, never the whole source at once.
const fs = require('fs');
const path = require('path');

const RETRY_MS = 7 * 864e5;
const MAX_KEEP = 20000;

// Clean a title: remove brackets, versions, additions like "+ DLC", repack hints and edition names
function clean(title) {
  let t = String(title || '').replace(/\.(zip|rar|7z|iso|exe)$/i, '');
  if (!/\s/.test(t.trim())) t = t.replace(/[._]/g, ' '); // release names with dots instead of spaces
  t = t.replace(/\[[^\]]*\]|\([^)]*\)|\{[^}]*\}/g, ' ');
  t = t.replace(/\s[+&]\s.*$/, ' '); // "+ 5 DLCs", "+ Bonus"
  t = t.replace(/\b(v|ver|version|build|update|patch)\s*\.?\s*\d[\w.\-]*/gi, ' ');
  t = t.replace(/\bv\d[\w.]*/gi, ' ');
  t = t.replace(/\b(repack|multi\d*|fitgirl|dodi|elamigos|gog|goldberg|codex|cracked|rip|portable|early access|build \d+)\b/gi, ' ');
  t = t.replace(/\s[-–—|]\s.*$/, ' '); // "Name - Release Group"
  t = t.replace(
    /\b(the )?(deluxe|ultimate|complete|gold|definitive|premium|digital|standard|collector'?s|legacy|anniversary|remastered|goty|game of the year)( edition| collection)?\b/gi,
    ' '
  );
  return t.replace(/\s{2,}/g, ' ').replace(/^[\s\-–—:.,]+|[\s\-–—:.,]+$/g, '');
}
const norm = s =>
  String(s || '')
    .toLowerCase()
    .replace(/[®™©'’`]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
const words = s => norm(s).split(' ').filter(Boolean);

// How well does the name of the match fit the searched title? 0 … 1
function similarity(a, b) {
  const x = norm(a),
    y = norm(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  const wa = words(a),
    wb = words(b),
    sb = new Set(wb);
  const inter = wa.filter(w => sb.has(w)).length,
    uni = new Set(wa.concat(wb)).size;
  let s = inter / uni;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  if (short.length >= 5 && (long + ' ').startsWith(short + ' ')) s = Math.max(s, 0.85); // "Hades" ↔ "Hades II" stays below, an addition at the end is enough
  return s;
}
const MIN_SIM = 0.6;

function create(deps) {
  const log = deps.log || (() => {});
  const file = () => path.join(typeof deps.dir === 'function' ? deps.dir() : deps.dir, 'altstore-art.json');
  let db = null,
    dirty = false,
    saveT = null;
  const pending = new Map(); // key → running search (no duplicate requests)

  function load() {
    if (db) return;
    try {
      db = JSON.parse(fs.readFileSync(file(), 'utf8')).items || {};
    } catch (e) {
      db = {};
    }
  }
  function save() {
    dirty = true;
    if (saveT) return;
    saveT = setTimeout(() => {
      saveT = null;
      if (!dirty) return;
      dirty = false;
      try {
        const keys = Object.keys(db);
        if (keys.length > MAX_KEEP)
          keys
            .sort((a, b) => (db[a].t || 0) - (db[b].t || 0))
            .slice(0, keys.length - MAX_KEEP)
            .forEach(k => delete db[k]);
        fs.writeFileSync(file(), JSON.stringify({ v: 1, items: db }));
      } catch (e) {
        log('altart save error', String((e && e.message) || e));
      }
    }, 800);
    if (saveT.unref) saveT.unref();
  }
  const keyOf = title => norm(clean(title));
  const fresh = r => r && (r.cover || Date.now() - (r.t || 0) < RETRY_MS);

  // Only from storage: { cover, header, hero } on a match, null on a known failure, undefined = never searched
  function peek(title) {
    load();
    const r = db[keyOf(title)];
    if (!fresh(r)) return undefined;
    return r.cover ? { cover: r.cover, header: r.header || '', hero: r.hero || '' } : null;
  }

  async function lookup(title) {
    const c = clean(title);
    if (norm(c).length < 3) return null;
    const tries = [c];
    const short = c.split(/\s*[:–—]\s*/)[0]; // "Game: Subtitle" → "Game"
    if (short && short !== c && norm(short).length >= 4) tries.push(short);
    for (const term of tries) {
      const r = await deps.search(term);
      let best = null,
        bs = 0;
      for (const it of (r && r.items) || []) {
        const s = Math.max(similarity(term, it.name), similarity(c, it.name));
        if (s > bs) {
          bs = s;
          best = it;
        }
      }
      if (best && bs >= MIN_SIM && best.cover)
        return { cover: best.cover, header: best.header || '', hero: best.hero || '', name: best.name };
    }
    return null;
  }

  // Fetch images for some titles (at most max, three at a time). Returns { title: {cover,header,hero} | null }.
  async function fetchMany(titles, max) {
    load();
    const todo = [],
      out = {};
    for (const t of titles.slice(0, max || 12)) {
      if (typeof t !== 'string' || !t || t.length > 300) continue;
      const p = peek(t);
      if (p !== undefined) out[t] = p;
      else todo.push(t);
    }
    let i = 0;
    async function worker() {
      while (i < todo.length) {
        const t = todo[i++],
          k = keyOf(t);
        if (!k) {
          out[t] = null;
          continue;
        }
        let pr = pending.get(k);
        if (!pr) {
          pr = lookup(t)
            .then(r => {
              db[k] = r ? { cover: r.cover, header: r.header, hero: r.hero, t: Date.now() } : { t: Date.now() };
              save();
              return r;
            })
            .catch(e => {
              log('altart failed', t.slice(0, 60), String((e && e.message) || e));
              return undefined;
            }) // network error: do not remember as "no image"
            .finally(() => pending.delete(k));
          pending.set(k, pr);
        }
        const r = await pr;
        if (r !== undefined) out[t] = r ? { cover: r.cover, header: r.header, hero: r.hero } : null;
      }
    }
    await Promise.all([worker(), worker(), worker()]);
    return out;
  }

  // Attach known images directly to the entries of a browse() answer (storage only, no network)
  function decorate(res) {
    for (const s of (res && res.sections) || [])
      for (const it of s.items) {
        const p = peek(it.title);
        if (p) {
          it.cover = p.cover;
          it.header = p.header;
          it.hero = p.hero;
        } else if (p === null) it.noart = true;
      }
    return res;
  }

  return { peek, fetchMany, decorate };
}

module.exports = { create, clean, similarity, MIN_SIM };
