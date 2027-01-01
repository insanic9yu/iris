// FitGirl Repacks scraper for the Iris Altstore.
// Port of the Fit-Launcher logic (github.com/CarrotRub/Fit-Launcher, fit-launcher-scraping).
//
// Categories (each becomes its own tab, see "categories" in scrapers.js):
//   new       – newest repacks           (WordPress API, category 5 "Lossless Repack")
//   popular   – popular repacks          (page /popular-repacks/, details via WordPress API)
//   updated   – recently updated         (page /category/updates-digest/, details via WordPress API)
//   discovery – random selection         (WordPress API with a random offset)
// Search (term !== '') always goes through the WordPress search, regardless of the category.
//
// No dependencies: only the built-in fetch of Node/Electron (>= Node 18).
// DDoS-Guard: if the site blocks, set cookies from the browser in FITGIRL_COOKIES
// (e.g. "__ddg1_=...; __ddg2_=...").

const SITE = 'https://fitgirl-repacks.site';
const API = SITE + '/wp-json/wp/v2/posts';
const CATEGORY = 5;
const PER_PAGE_MAX = 100; // WordPress limit
const MAX_MAGNETS = 3;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const FIELDS = 'id,slug,link,title,content,date_gmt';

// ================= HTML helpers =================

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

function decodeEntities(s) {
  return String(s || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return NAMED[e.toLowerCase()] ?? m;
  });
}

const stripTags = s =>
  decodeEntities(String(s || '').replace(/<[^>]*>/g, ''))
    .replace(/\s+/g, ' ')
    .trim();

// All magnet links from the post HTML (like a[href*='magnet'] in the original)
function extractMagnets(html) {
  const out = [];
  const re = /href\s*=\s*["'](magnet:\?[^"']+)["']/gi;
  let m;
  while ((m = re.exec(html)) && out.length < MAX_MAGNETS) {
    const uri = decodeEntities(m[1]);
    if (!out.includes(uri)) out.push(uri);
  }
  return out;
}

// "Repack Size: <strong>from 12.3 GB [Selective Download]</strong>" → "from 12.3 GB"
function extractRepackSize(html) {
  const m = /Repack Size:\s*(?:<[^>]*>\s*)*([^<]+)/i.exec(html);
  return m
    ? decodeEntities(m[1])
        .replace(/\s+/g, ' ')
        .replace(/\s*\[.*$/, '')
        .trim()
    : '';
}

// The full title is usually in <h3><strong>…</strong></h3> (incl. version/DLCs); otherwise the WordPress title.
function extractTitle(post) {
  const html = (post.content && post.content.rendered) || '';
  const h3 = /<h3[^>]*>\s*<strong[^>]*>([\s\S]*?)<\/strong>/i.exec(html);
  return stripTags(h3 ? h3[1] : '') || stripTags(post.title && post.title.rendered);
}

function postToItem(post) {
  const html = (post.content && post.content.rendered) || '';
  return {
    title: extractTitle(post),
    uris: extractMagnets(html),
    date: post.date_gmt ? post.date_gmt + 'Z' : '',
    size: extractRepackSize(html)
  };
}

const usable = it => it.title && it.uris.length;

// "https://fitgirl-repacks.site/elden-ring/" → "elden-ring" (only game pages, no categories/tags/uploads)
function slugFromUrl(href) {
  try {
    const u = new URL(decodeEntities(href));
    if (u.hostname !== 'fitgirl-repacks.site') return '';
    const parts = u.pathname.split('/').filter(Boolean);
    if (parts.length !== 1) return '';
    const slug = parts[0];
    return /^(category|tag|page|wp-[a-z-]+|popular-repacks|faq|donations|contacts|repacks-troubleshooting|updates-list|games-list|feed)$/i.test(
      slug
    )
      ? ''
      : slug;
  } catch (e) {
    return '';
  }
}

const unique = arr => [...new Set(arr.filter(Boolean))];

// ================= HTTP =================

function headers(accept) {
  const h = { 'User-Agent': UA, Accept: accept };
  if (process.env.FITGIRL_COOKIES) h.Cookie = process.env.FITGIRL_COOKIES;
  return h;
}

function checkResponse(res) {
  const server = (res.headers.get('server') || '').toLowerCase();
  if (res.status === 403 && server.includes('ddos-guard')) {
    throw new Error('DDoS-Guard blocks the request: solve the captcha in a browser and set FITGIRL_COOKIES');
  }
  if (!res.ok) throw new Error(`fitgirl-repacks.site answered HTTP ${res.status}`);
}

async function getPage(url, signal) {
  const res = await fetch(url, { headers: headers('text/html,application/xhtml+xml;q=0.9,*/*;q=0.8'), signal, redirect: 'follow' });
  checkResponse(res);
  return res.text();
}

// WordPress API; returns { posts, total, totalPages }
async function wp(params, signal) {
  const qs = new URLSearchParams({ _fields: FIELDS, ...params });
  const res = await fetch(`${API}?${qs}`, { headers: headers('application/json'), signal, redirect: 'follow' });
  // 400 "rest_post_invalid_page_number": no further page
  if (res.status === 400 && Number(params.page) > 1) return { posts: [], total: 0, totalPages: 0 };
  checkResponse(res);
  const posts = await res.json();
  if (!Array.isArray(posts)) throw new Error('Unexpected answer from the WordPress API');
  return {
    posts,
    total: Number(res.headers.get('x-wp-total')) || posts.length,
    totalPages: Number(res.headers.get('x-wp-totalpages')) || 1
  };
}

// Newest posts or search results, page by page until "want" entries are together
async function latest({ term, want, signal }) {
  const perPage = Math.min(PER_PAGE_MAX, want);
  const items = [];
  for (let page = 1; items.length < want; page++) {
    const params = { categories: String(CATEGORY), per_page: String(perPage), page: String(page) };
    if (term) params.search = term;
    const { posts, totalPages } = await wp(params, signal);
    items.push(...posts.map(postToItem).filter(usable));
    if (!posts.length || page >= totalPages) break;
  }
  return items.slice(0, want);
}

// Fetch details for a list of slugs in one request, keeping the order of the slugs
async function bySlugs(slugs, signal) {
  if (!slugs.length) return [];
  const { posts } = await wp({ slug: slugs.join(','), per_page: String(Math.min(PER_PAGE_MAX, slugs.length)) }, signal);
  const map = new Map(posts.map(p => [p.slug, p]));
  return slugs
    .map(s => map.get(s))
    .filter(Boolean)
    .map(postToItem)
    .filter(usable);
}

// ================= Categories =================
// Like scrape_popular_games(): links from ".widget-grid-view-image > a"
async function popular({ want, signal }) {
  const html = await getPage(SITE + '/popular-repacks/', signal);
  const re = /class\s*=\s*["'][^"']*widget-grid-view-image[^"']*["'][^>]*>\s*<a[^>]+href\s*=\s*["']([^"']+)["']/gi;
  const slugs = [];
  let m;
  while ((m = re.exec(html))) slugs.push(slugFromUrl(m[1]));
  const list = unique(slugs).slice(0, want);
  if (!list.length) throw new Error('No popular repacks found on the page (layout changed?)');
  return bySlugs(list, signal);
}

// Like scrape_recently_updated(): first link in every ".su-spoiler-content" of the update digests
async function updated({ want, signal }) {
  const html = await getPage(SITE + '/category/updates-digest/', signal);
  const blockRe = /class\s*=\s*["'][^"']*su-spoiler-content[^"']*["'][^>]*>([\s\S]*?)<\/div>/gi;
  const slugs = [];
  let b;
  while ((b = blockRe.exec(html))) {
    const a = /<a[^>]+href\s*=\s*["']([^"']+)["']/i.exec(b[1]);
    if (a) slugs.push(slugFromUrl(a[1]));
  }
  const list = unique(slugs).slice(0, want);
  if (!list.length) throw new Error('No updated repacks found on the page (layout changed?)');
  return bySlugs(list, signal);
}

// Discovery: random slice of all repacks, shuffled
async function discovery({ want, signal }) {
  const n = Math.min(PER_PAGE_MAX, want);
  const { total } = await wp({ categories: String(CATEGORY), per_page: '1', _fields: 'id' }, signal);
  const offset = Math.floor(Math.random() * Math.max(1, total - n));
  const { posts } = await wp({ categories: String(CATEGORY), per_page: String(n), offset: String(offset) }, signal);
  const items = posts.map(postToItem).filter(usable);
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

// ================= Scraper interface =================

const HANDLERS = { new: latest, popular, updated, discovery };

module.exports = {
  name: 'FitGirl Repacks',

  categories: [
    { id: 'new', name: 'Newly added' },
    { id: 'popular', name: 'Popular' },
    { id: 'updated', name: 'Recently updated' },
    { id: 'discovery', name: 'Discovery' }
  ],

  async browse({ term, limit, signal, category }) {
    const want = Math.max(1, limit | 0 || 50);
    const q = (term || '').trim();
    if (q) return latest({ term: q, want, signal });
    const fn = HANDLERS[category] || latest;
    return fn({ term: '', want, signal });
  },

  // For tests
  _internal: { postToItem, extractMagnets, extractRepackSize, decodeEntities, slugFromUrl }
};
