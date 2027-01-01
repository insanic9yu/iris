// Steam store via the public endpoints (no login needed).
// Prices/texts come in the language and currency of the system.
const { fetchT } = require('./net');
const BASE = 'https://store.steampowered.com';
const LANGS = {
  de: 'german',
  en: 'english',
  fr: 'french',
  es: 'spanish',
  it: 'italian',
  pt: 'brazilian',
  ru: 'russian',
  pl: 'polish',
  nl: 'dutch',
  tr: 'turkish',
  ja: 'japanese',
  ko: 'koreana',
  zh: 'schinese',
  sv: 'swedish',
  cs: 'czech'
};
const COUNTRY = {
  de: 'DE',
  at: 'AT',
  ch: 'CH',
  fr: 'FR',
  es: 'ES',
  it: 'IT',
  pt: 'PT',
  nl: 'NL',
  pl: 'PL',
  gb: 'GB',
  us: 'US',
  ru: 'RU',
  tr: 'TR',
  jp: 'JP',
  se: 'SE',
  cz: 'CZ'
};

let lang = 'english',
  cc = 'US';

// Remove ®, ™ and © from names – looks restless in big titles
const clean = s =>
  String(s || '')
    .replace(/[®™©]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
function setLocale(loc) {
  const p = String(loc || 'en-US')
    .toLowerCase()
    .split(/[-_]/);
  lang = LANGS[p[0]] || 'english';
  cc = COUNTRY[p[1]] || COUNTRY[p[0]] || 'US';
}
const locale = () => ({ lang, cc });

const cache = new Map();
async function getJson(url, ttl) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.t < (ttl || 0)) return hit.v;
  const r = await fetchT(url, { headers: { 'User-Agent': 'Iris', 'Accept-Language': lang } }, 15000);
  if (!r.ok) throw new Error('Steam answered HTTP ' + r.status);
  const v = await r.json();
  if (ttl) cache.set(url, { t: Date.now(), v });
  return v;
}

const ASSETS = 'https://shared.cloudflare.steamstatic.com/store_item_assets/';
const img = id => ASSETS + 'steam/apps/' + id;
const cover = id => img(id) + '/library_600x900.jpg';
const header = id => img(id) + '/header.jpg';

function fmtPrice(cents, cur) {
  if (cents == null) return '';
  if (cents === 0) return 'Free';
  try {
    return (cents / 100).toLocaleString(undefined, { style: 'currency', currency: cur || 'EUR' });
  } catch (e) {
    return (cents / 100).toFixed(2) + ' ' + (cur || '');
  }
}

function card(x) {
  const disc = x.discount_percent || 0;
  return {
    id: x.id,
    name: clean(x.name),
    cover: cover(x.id),
    header: header(x.id),
    discount: disc,
    old: disc ? fmtPrice(x.original_price, x.currency) : '',
    price: x.final_price == null ? '' : fmtPrice(x.final_price, x.currency)
  };
}

// Start page: specials, top sellers, new releases, coming soon
async function home() {
  const j = await getJson(`${BASE}/api/featuredcategories?cc=${cc}&l=${lang}`, 10 * 60e3);
  const pick = (k, n) => {
    const seen = new Set(),
      out = [];
    for (const x of (j[k] && j[k].items) || []) {
      if (!x || !x.id || x.type === 1 || seen.has(x.id)) continue; // type 1 = bundles
      seen.add(x.id);
      out.push(card(x));
      if (out.length >= n) break;
    }
    return out;
  };
  const secs = [
    { key: 'specials', title: 'Specials', items: pick('specials', 16) },
    { key: 'top', title: 'Top sellers', items: pick('top_sellers', 16) },
    { key: 'new', title: 'New releases', items: pick('new_releases', 16) },
    { key: 'soon', title: 'Coming soon', items: pick('coming_soon', 16) }
  ].filter(s => s.items.length);
  await enrich([].concat(...secs.map(s => s.items))).catch(() => {});
  for (const sec of secs) sec.items = sec.items.filter(isGame);
  return { sections: secs.filter(sec => sec.items.length) };
}

async function search(term) {
  term = String(term || '').trim();
  if (!term) return { items: [] };
  const j = await getJson(`${BASE}/api/storesearch/?term=${encodeURIComponent(term)}&l=${lang}&cc=${cc}`, 60e3);
  const items = (j.items || [])
    .filter(x => x.type === 'app')
    .slice(0, 28)
    .map(x => {
      const p = x.price || {};
      return card({
        id: x.id,
        name: x.name,
        currency: p.currency,
        original_price: p.initial,
        final_price: p.final == null ? (p.initial == null ? null : p.initial) : p.final,
        discount_percent: p.initial && p.final != null && p.initial > p.final ? Math.round((1 - p.final / p.initial) * 100) : 0
      });
    });
  await enrich(items).catch(() => {});
  return { items: items.filter(isGame) };
}

// Look up several apps (wishlist, library …) with name and price
async function lookup(ids) {
  const out = {};
  ids = Array.from(new Set(ids.filter(Boolean)));
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const input = JSON.stringify({
      ids: chunk.map(appid => ({ appid })),
      context: { language: lang, country_code: cc, steam_realm: 1 },
      data_request: { include_basic_info: true, include_assets: true }
    });
    try {
      const j = await getJson(
        'https://api.steampowered.com/IStoreBrowseService/GetItems/v1?input_json=' + encodeURIComponent(input),
        10 * 60e3
      );
      for (const it of (j.response && j.response.store_items) || []) {
        const b = it.best_purchase_option || {};
        const as = it.assets || {},
          fmt = as.asset_url_format;
        const url = f => (fmt && f ? ASSETS + fmt.replace('${FILENAME}', f) : '');
        out[it.appid] = {
          id: it.appid,
          name: clean(it.name) || 'App ' + it.appid,
          hw: it.type === 10, // 10 = hardware (Steam Deck …)
          cover: url(as.library_capsule) || url(as.library_capsule_2x) || url(as.header) || cover(it.appid),
          header: url(as.header) || url(as.main_capsule) || header(it.appid),
          hero: url(as.library_hero) || url(as.library_hero_2x) || '', // wide image for the banner in the store
          discount: b.discount_pct || 0,
          old: b.discount_pct ? b.formatted_original_price || '' : '',
          price: b.formatted_final_price || (it.is_free ? 'Free' : '')
        };
      }
    } catch (e) {
      /* placeholder below*/
    }
  }
  for (const id of ids)
    if (!out[id]) out[id] = { id, name: 'App ' + id, cover: cover(id), header: header(id), hero: '', discount: 0, old: '', price: '' };
  return out;
}

async function app(id) {
  id = parseInt(id, 10);
  if (!id) throw new Error('Unknown game');
  const j = await getJson(`${BASE}/api/appdetails?appids=${id}&cc=${cc}&l=${lang}`, 5 * 60e3);
  const e = j && j[id];
  if (!e || !e.success || !e.data) throw new Error('No store page for this game');
  const d = e.data,
    po = d.price_overview;
  let rev = null;
  try {
    const r = await getJson(`${BASE}/appreviews/${id}?json=1&language=all&purchase_type=all&num_per_page=0`, 10 * 60e3);
    const q = r && r.query_summary;
    if (q && q.total_reviews)
      rev = {
        desc: q.review_score_desc,
        pos: q.total_positive,
        total: q.total_reviews,
        pct: Math.round((100 * q.total_positive) / q.total_reviews)
      };
  } catch (er) {}
  let pics = {};
  try {
    pics = (await lookup([id]))[id] || {};
  } catch (er) {}
  const strip = s =>
    String(s || '')
      .replace(/<[^>]+>/g, '')
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, '&')
      .replace(/&#39;/g, "'")
      .trim();
  const mv = (d.movies || [])[0];
  return {
    id,
    name: clean(d.name),
    type: d.type,
    free: !!d.is_free,
    desc: strip(d.short_description),
    header: d.header_image || pics.header || header(id),
    cover: pics.cover || cover(id),
    background: d.background_raw || d.background || '',
    genres: (d.genres || []).map(g => g.description).slice(0, 5),
    developers: d.developers || [],
    publishers: d.publishers || [],
    release: d.release_date ? (d.release_date.coming_soon ? 'Coming ' : '') + d.release_date.date : '',
    metacritic: d.metacritic ? d.metacritic.score : null,
    screenshots: (d.screenshots || []).slice(0, 12).map(s => ({ thumb: s.path_thumbnail, full: s.path_full })),
    trailer: mv
      ? { thumb: mv.thumbnail, url: (mv.mp4 && (mv.mp4.max || mv.mp4['480'])) || (mv.webm && (mv.webm.max || mv.webm['480'])) || '' }
      : null,
    price: po ? po.final_formatted : d.is_free ? 'Free' : d.release_date && d.release_date.coming_soon ? 'Not released' : '',
    old: po && po.discount_percent ? po.initial_formatted : '',
    discount: po ? po.discount_percent : 0,
    platforms: d.platforms || {},
    reviews: rev
  };
}

// Valve hardware (Steam Deck, Steam Frame, Index, controller …) does not belong in the game store
const HARDWARE = /^(steam deck|steam frame|steam machine|steam controller|steam link|valve index)\b/i;
const isGame = x => !x.hw && !HARDWARE.test(String(x.name || '').trim());

// Load the real image addresses (newer games have paths with a hash that cannot be guessed)
async function enrich(items) {
  const info = await lookup(items.map(x => x.id));
  for (const x of items) {
    const i = info[x.id];
    if (i) {
      x.cover = i.cover;
      x.header = i.header;
      x.hero = i.hero;
      x.hw = i.hw;
      if (!x.name || /^App \d+$/.test(x.name)) x.name = i.name;
    }
  }
  return items;
}

module.exports = { clean, enrich, setLocale, locale, home, search, lookup, app, cover, header };
