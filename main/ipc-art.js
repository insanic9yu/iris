// Iris – IPC commands for covers & banners (SteamGridDB, artwork.js) and the hue for the background glow (from main.js)
const { nativeImage } = require('electron');
const { fileURLToPath } = require('url');

function register({ handle, send, artwork, dialog, artDir, getWin }) {
  // Main color (hue) of an image – background glow matching the game. null = almost colorless.
  const hueCache = new Map();
  function artHue(url) {
    if (!url) return null;
    if (hueCache.has(url)) return hueCache.get(url);
    let hue = null;
    try {
      const img = nativeImage.createFromPath(fileURLToPath(url.split('?')[0]));
      if (!img.isEmpty()) {
        const px = img.resize({ width: 24, height: 24 }).toBitmap(); // BGRA
        let x = 0,
          y = 0,
          w = 0;
        for (let i = 0; i + 3 < px.length; i += 4) {
          const b = px[i] / 255,
            g = px[i + 1] / 255,
            r = px[i + 2] / 255;
          const max = Math.max(r, g, b),
            min = Math.min(r, g, b),
            c = max - min;
          if (c < 0.12 || max < 0.15) continue; // ignore gray/dark
          let h = max === r ? ((g - b) / c) % 6 : max === g ? (b - r) / c + 2 : (r - g) / c + 4;
          h *= 60;
          const a = (h * Math.PI) / 180,
            wt = c * c;
          x += Math.cos(a) * wt;
          y += Math.sin(a) * wt;
          w += wt;
        }
        if (w > 4) hue = Math.round(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360);
      }
    } catch (e) {}
    hueCache.set(url, hue);
    return hue;
  }
  const withHue = a => Object.assign({}, a, { hue: artHue(a.hero) ?? artHue(a.grid) });

  // Deliver what exists right away, load what is missing in the background
  handle('load_art', ({ key, games }) => {
    const dir = artDir();
    const list = Array.isArray(games) ? games : [];
    const art = {};
    list.forEach(g => {
      art[g.id] = withHue(artwork.cached(dir, g.id));
    });
    const missing = list.filter(g => artwork.needsFetch(dir, g.id)).length;
    if (key && missing) {
      artwork.fetchMissing(
        dir,
        key,
        list,
        (id, a) => send('art-ready', withHue({ id, grid: a.grid, hero: a.hero })),
        msg => send('art-error', msg)
      );
    } else if (!key) {
      // without a SteamGridDB key: at least the covers Iris knows itself (itch.io)
      artwork.fallbackOnly(dir, list, (id, a) => send('art-ready', withHue({ id, grid: a.grid, hero: a.hero }))).catch(() => {});
    }
    return { art, missing, hasKey: !!key };
  });

  // Image choice: for itch.io games the itch.io cover comes first (also without a SteamGridDB match or key)
  handle('art_options', async a => {
    const fb = !a.page ? artwork.fallbackOf(a.id) : null;
    const extra = fb
      ? [{ id: 'itch-cover', url: fb.url, thumb: fb.url, width: 315, height: 250, style: 'itch.io cover', author: 'itch.io', score: 0 }]
      : [];
    let r;
    try {
      r = await artwork.options(artDir(), a.key, { id: a.id, name: a.name }, a.kind, { page: a.page, strict: a.strict });
    } catch (e) {
      if (!extra.length) throw e;
      r = { items: [], source: 'itch.io' };
    }
    r.items = extra.concat(r.items || []);
    if (extra.length) r.noMatch = false;
    return r;
  });
  handle('art_apply', async a => ({ art: withHue(await artwork.apply(artDir(), a.id, a.kind, a.url)) }));
  handle('art_pick_file', async a => {
    const r = await dialog.showOpenDialog(getWin(), {
      title: a.kind === 'hero' ? 'Choose a banner image' : 'Choose a cover image',
      properties: ['openFile'],
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif'] }]
    });
    if (r.canceled || !r.filePaths[0]) return { canceled: true };
    return { art: withHue(artwork.applyLocal(artDir(), a.id, a.kind, r.filePaths[0])) };
  });
  handle('art_search', async a => ({ games: await artwork.searchGames(a.key, a.term) }));
  handle('art_source', a => {
    artwork.setSource(artDir(), a.id, a.sgdb, a.name);
    return {};
  });
  handle('art_reset', a => {
    artwork.reset(artDir(), a.id);
    return {};
  });
}

module.exports = { register };
