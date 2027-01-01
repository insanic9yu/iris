// Spotify: connection through the Spotify Web API (main process). Display and controls in src/spotify-ui.js,
// in the guide menu (electron-bridge.js) and in the overlay over the game (overlay.js).
//
// Setup: your own app in the Spotify Developer Dashboard (developer.spotify.com → Dashboard → Create app), enter exactly
// REDIRECT there as Redirect URI and tick "Web API". The client ID goes into Settings → Spotify.
// Sign-in (OAuth 2 with PKCE, no secret in Iris): Iris starts a small server on 127.0.0.1:PORT, opens the
// Spotify sign-in in the Iris browser, Spotify sends the browser back to the server with a code, Iris exchanges the code
// for tokens. The refresh token is stored encrypted with safeStorage in the data folder (spotify.json) and only goes to Spotify.
// Player: Iris queries /me/player (every 3 s while something plays, otherwise every 10 s; right away at the end of a track) and reports changes
// with emit(state). Controls (play, pause, next …) only work with Premium; without an active device Iris takes the PC (or the
// first device) and starts the Spotify app if needed.
// Game start: depending on the setting quieter (30 % of the volume) or pause; when the game ends the old state comes back.
const fs = require('fs');
const http = require('http');
const path = require('path');
const crypto = require('crypto');

const PORT = 43821;
const REDIRECT = 'http://127.0.0.1:' + PORT + '/callback';
const AUTH = 'https://accounts.spotify.com/authorize';
const TOKEN = 'https://accounts.spotify.com/api/token';
const API = 'https://api.spotify.com/v1';
const SCOPES = [
  'user-read-private',
  'user-read-playback-state',
  'user-modify-playback-state',
  'user-read-currently-playing',
  'user-library-read',
  'user-library-modify',
  'playlist-read-private',
  'playlist-read-collaborative',
  'user-read-recently-played'
];
const TIMEOUT = 15000;
const POLL_PLAYING = 3000,
  POLL_IDLE = 10000,
  POLL_ERROR = 30000;
const LOGIN_WAIT = 10 * 60000;
const QUIET = 0.3; // "Quieter": this much of the volume stays during a game

const b64url = buf => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function pkce() {
  const verifier = b64url(crypto.randomBytes(48));
  return { verifier, challenge: b64url(crypto.createHash('sha256').update(verifier).digest()) };
}
const okClientId = id => /^[0-9a-f]{32}$/i.test(String(id || ''));
// Covers only from Spotify's own image servers
const okImage = u => {
  try {
    const x = new URL(u);
    return x.protocol === 'https:' && /(^|\.)(scdn\.co|spotifycdn\.com)$/i.test(x.hostname);
  } catch (e) {
    return false;
  }
};

// Player answer from Spotify → what Iris shows
function normPlayer(j) {
  if (!j || !j.item) return j && j.device ? { idle: true, device: normDevice(j.device) } : null;
  const it = j.item,
    ep = it.type === 'episode';
  const imgs = (ep ? it.images || (it.show && it.show.images) : it.album && it.album.images) || [];
  const sorted = imgs.filter(x => x && okImage(x.url)).sort((a, b) => (b.width || 0) - (a.width || 0));
  const big = sorted.find(x => (x.width || 0) <= 640) || sorted[0];
  const small =
    sorted
      .slice()
      .reverse()
      .find(x => (x.width || 0) >= 160) || sorted[sorted.length - 1]; // for the overlay (sent along as a data: URL)
  return {
    id: String(it.id || it.uri || ''),
    uri: String(it.uri || ''),
    title: String(it.name || '').slice(0, 200),
    artist: ep
      ? String((it.show && it.show.name) || '')
      : (it.artists || [])
          .map(a => a.name)
          .join(', ')
          .slice(0, 200),
    album: ep ? '' : String((it.album && it.album.name) || '').slice(0, 200),
    art: big ? big.url : '',
    thumbUrl: small ? small.url : '',
    playing: !!j.is_playing,
    ms: Number(j.progress_ms) || 0,
    dur: Number(it.duration_ms) || 0,
    at: Date.now(),
    shuffle: !!j.shuffle_state,
    repeat: String(j.repeat_state || 'off'),
    device: normDevice(j.device),
    context: j.context ? String(j.context.uri || '') : ''
  };
}
// Entry from the library / search -> what the music view shows (track, playlist, album, artist, podcast)
// cover: image for tracks without their own (album tracks); images only from Spotify, medium size (~300 px)
function pickImg(imgs) {
  const l = (Array.isArray(imgs) ? imgs : []).filter(x => x && okImage(x.url)).sort((a, b) => (a.width || 0) - (b.width || 0));
  const m = l.find(x => (x.width || 0) >= 250) || l[l.length - 1];
  return m ? m.url : '';
}
const ms2 = ms => {
  const s = Math.floor((Number(ms) || 0) / 1000); // like the progress bar: truncate, do not round
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
};
function normItem(x, cover) {
  if (!x || !x.uri || !/^spotify:(track|episode|playlist|album|artist|show):[A-Za-z0-9]+$/.test(x.uri)) return null;
  const kind = String(x.uri).split(':')[1];
  const base = { kind, id: String(x.id || ''), uri: String(x.uri), title: String(x.name || '').slice(0, 200) };
  const names = l =>
    (l || [])
      .map(a => a && a.name)
      .filter(Boolean)
      .join(', ')
      .slice(0, 200);
  if (kind === 'track') {
    return Object.assign(base, {
      sub: names(x.artists),
      album: String((x.album && x.album.name) || '').slice(0, 200),
      cover: pickImg(x.album && x.album.images) || cover || '',
      dur: Number(x.duration_ms) || 0,
      time: ms2(x.duration_ms),
      playable: x.is_playable !== false
    });
  }
  if (kind === 'episode')
    return Object.assign(base, {
      sub: String((x.show && x.show.name) || '').slice(0, 200),
      cover: pickImg(x.images) || cover || '',
      dur: Number(x.duration_ms) || 0,
      time: ms2(x.duration_ms)
    });
  if (kind === 'playlist') {
    const t = x.tracks || x.items,
      n = t && t.total != null ? t.total : null;
    return Object.assign(base, {
      sub: 'Playlist · ' + String((x.owner && x.owner.display_name) || 'Spotify').slice(0, 80) + (n != null ? ' · ' + n + ' songs' : ''),
      cover: pickImg(x.images)
    });
  }
  if (kind === 'album')
    return Object.assign(base, {
      sub: 'Album · ' + names(x.artists) + (x.release_date ? ' · ' + String(x.release_date).slice(0, 4) : ''),
      cover: pickImg(x.images)
    });
  if (kind === 'artist')
    return Object.assign(base, {
      sub: 'Artist' + (Array.isArray(x.genres) && x.genres.length ? ' · ' + x.genres.slice(0, 2).join(', ') : ''),
      cover: pickImg(x.images)
    });
  return Object.assign(base, { sub: 'Podcast · ' + String(x.publisher || '').slice(0, 80), cover: pickImg(x.images) });
}
const compact = l => {
  const seen = new Set();
  return l.filter(x => x && !seen.has(x.uri) && seen.add(x.uri));
};

function normDevice(d) {
  if (!d) return null;
  return {
    id: String(d.id || ''),
    name: String(d.name || '').slice(0, 80),
    type: String(d.type || ''),
    volume: d.volume_percent == null ? null : Number(d.volume_percent),
    active: !!d.is_active
  };
}

// deps: { dir: () => data folder, safeStorage, log, emit(state), openUrl(url), launchApp?(), fetch?, listen?(handler) → { close } , now? }
function create(deps) {
  const log = deps.log || (() => {});
  const emit = deps.emit || (() => {});
  const fetchImpl = deps.fetch || fetch;
  const safe = deps.safeStorage || null;
  const dir = () => (typeof deps.dir === 'function' ? deps.dir() : deps.dir);
  const file = () => path.join(dir(), 'spotify.json');
  const canSeal = () => !!(safe && safe.isEncryptionAvailable());

  let cfg = { clientId: '', refresh: '' },
    cfgLoaded = false;
  let access = '',
    expires = 0;
  let user = null; // { name, premium }
  let player = null; // normPlayer(...)
  let liked = { id: '', on: false };
  let status = 'off',
    error = ''; // off | setup | signin | waiting | ready | error
  let pollTimer = null,
    pollWanted = false,
    backoffUntil = 0,
    lastSig = '';
  let login = null; // { server, verifier, state, timer }
  let game = null; // { mode, volume, wasPlaying, device } while a game runs
  const thumbs = new Map(); // cover URL → data: URL (for the overlay, which may not load https images)

  // ---------- Saving ----------
  function loadCfg() {
    if (cfgLoaded) return;
    let j = null;
    try {
      j = JSON.parse(fs.readFileSync(file(), 'utf8'));
    } catch (e) {
      cfgLoaded = true;
      return;
    }
    cfg.clientId = okClientId(j.clientId) ? j.clientId : '';
    if (typeof j.refresh === 'string' && j.refresh) {
      if (!canSeal()) return; // before app.whenReady(): try again later
      try {
        cfg.refresh = safe.decryptString(Buffer.from(j.refresh, 'base64'));
      } catch (e) {
        cfg.refresh = '';
      }
    }
    cfgLoaded = true;
  }
  function saveCfg() {
    try {
      fs.mkdirSync(dir(), { recursive: true });
      const refresh = cfg.refresh && canSeal() ? safe.encryptString(cfg.refresh).toString('base64') : '';
      fs.writeFileSync(file(), JSON.stringify({ v: 1, clientId: cfg.clientId, refresh }));
    } catch (e) {
      log('spotify save', String((e && e.message) || e));
    }
  }

  // ---------- State for the UI ----------
  function publicState() {
    loadCfg();
    const st = !cfg.clientId
      ? 'setup'
      : login
        ? 'waiting'
        : !cfg.refresh
          ? 'signin'
          : status === 'error'
            ? 'error'
            : user
              ? 'ready'
              : 'connecting';
    const p =
      player && !player.idle
        ? Object.assign({}, player, { liked: liked.id === player.id && liked.on, thumb: thumbs.get(player.thumbUrl) || '' })
        : null;
    if (p) delete p.thumbUrl;
    return {
      status: st,
      configured: !!cfg.clientId,
      redirect: REDIRECT,
      user,
      error,
      player: p,
      device: player && player.idle ? player.device : player ? player.device : null
    };
  }
  function announce(force) {
    const s = publicState();
    const sig = JSON.stringify(
      Object.assign({}, s, { player: s.player ? Object.assign({}, s.player, { ms: Math.round(s.player.ms / 5000), at: 0 }) : null })
    );
    if (!force && sig === lastSig) return;
    lastSig = sig;
    emit(s);
  }

  // ---------- HTTP ----------
  async function req(url, init) {
    let res;
    try {
      res = await fetchImpl(url, Object.assign({ signal: AbortSignal.timeout(TIMEOUT) }, init));
    } catch (e) {
      throw new Error(
        e && (e.name === 'TimeoutError' || e.name === 'AbortError') ? 'Spotify did not answer in time' : 'Could not reach Spotify'
      );
    }
    return res;
  }
  async function token(params) {
    const res = await req(TOKEN, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams(Object.assign({ client_id: cfg.clientId }, params)).toString()
    });
    let j = null;
    try {
      j = await res.json();
    } catch (e) {}
    if (!res.ok || !j || !j.access_token) {
      const e = new Error(
        'Spotify sign-in failed' +
          (j && (j.error_description || j.error) ? ': ' + (j.error_description || j.error) : ' (' + res.status + ')')
      );
      e.signin = res.status === 400 || res.status === 401;
      throw e;
    }
    access = j.access_token;
    expires = Date.now() + (Number(j.expires_in) || 3600) * 1000;
    if (j.refresh_token && j.refresh_token !== cfg.refresh) {
      cfg.refresh = j.refresh_token;
      saveCfg();
    }
  }
  async function ensureToken() {
    loadCfg();
    if (!cfg.clientId) throw new Error('Spotify is not set up yet (Settings → Spotify)');
    if (!cfg.refresh) throw new Error('Sign in to Spotify first (Settings → Spotify)');
    if (access && Date.now() < expires - 60000) return;
    try {
      await token({ grant_type: 'refresh_token', refresh_token: cfg.refresh });
    } catch (e) {
      if (e.signin) {
        cfg.refresh = '';
        access = '';
        user = null;
        saveCfg();
        status = 'signin';
        announce();
      } // sign-in revoked or expired
      throw e;
    }
  }
  // Call to the Web API; returns JSON or null (204). Errors with understandable text.
  async function api(method, p, o) {
    o = o || {};
    await ensureToken();
    const url = API + p + (o.query ? (p.includes('?') ? '&' : '?') + new URLSearchParams(o.query).toString() : '');
    const init = { method, headers: { Authorization: 'Bearer ' + access, Accept: 'application/json' } };
    if (o.json !== undefined) {
      init.body = JSON.stringify(o.json);
      init.headers['Content-Type'] = 'application/json';
    }
    let res = await req(url, init);
    if (res.status === 401 && !o.retried) {
      access = '';
      return api(method, p, Object.assign({}, o, { retried: true }));
    }
    if (res.status === 429) {
      const wait = Math.min(120, Number(res.headers.get('retry-after')) || 10);
      backoffUntil = Date.now() + wait * 1000;
      throw new Error('Spotify asks Iris to slow down, try again in ' + wait + ' s');
    }
    if (res.status === 204 || res.status === 202) return null;
    let j = null;
    try {
      const t = await res.text();
      j = t ? JSON.parse(t) : null;
    } catch (e) {}
    if (!res.ok) {
      const reason = j && j.error && (j.error.reason || '');
      const msg = j && j.error && j.error.message ? String(j.error.message) : 'Spotify answered ' + res.status;
      const e = new Error(
        reason === 'PREMIUM_REQUIRED' || /premium/i.test(msg)
          ? 'Controlling playback needs Spotify Premium'
          : reason === 'NO_ACTIVE_DEVICE' || /no active device/i.test(msg)
            ? 'No Spotify device is active'
            : msg.slice(0, 200)
      );
      e.status = res.status;
      e.reason = reason || (/no active device/i.test(msg) ? 'NO_ACTIVE_DEVICE' : '');
      throw e;
    }
    return j;
  }

  // ---------- Sign-in ----------
  function setClientId(id) {
    loadCfg();
    id = String(id || '').trim();
    if (!okClientId(id)) throw new Error('This does not look like a Spotify client ID (32 letters and digits)');
    if (id !== cfg.clientId) {
      cfg = { clientId: id, refresh: '' };
      access = '';
      user = null;
      player = null;
      stopPoll();
    }
    saveCfg();
    announce(true);
    return publicState();
  }
  const PAGE = (title, text) =>
    '<!doctype html><meta charset="utf-8"><title>Iris</title><style>body{margin:0;display:grid;place-items:center;height:100vh;background:#0c1729;color:#eaf2ff;font:24px/1.5 system-ui,sans-serif;text-align:center}b{display:block;font-size:40px;margin-bottom:12px}</style><div><b>' +
    title +
    '</b>' +
    text +
    '</div>';
  function stopLogin() {
    if (!login) return;
    clearTimeout(login.timer);
    try {
      login.server.close();
    } catch (e) {}
    login = null;
  }
  // Return from Spotify (can also be called directly for tests)
  async function finish(q) {
    if (!login) throw new Error('No sign-in is running');
    if (!q.state || q.state !== login.state) throw new Error('The answer from Spotify does not belong to this sign-in');
    const verifier = login.verifier;
    stopLogin();
    if (q.error) {
      error = q.error === 'access_denied' ? 'Sign-in was canceled' : 'Spotify: ' + q.error;
      status = 'error';
      announce(true);
      throw new Error(error);
    }
    try {
      await token({ grant_type: 'authorization_code', code: q.code, redirect_uri: REDIRECT, code_verifier: verifier });
      error = '';
      status = 'ok';
      await who();
      log('spotify signed in', user && user.name, user && user.premium ? 'premium' : 'free');
      want(true);
      announce(true);
      return publicState();
    } catch (e) {
      error = String((e && e.message) || e);
      status = 'error';
      announce(true);
      throw e;
    }
  }
  function onRequest(rq, rs) {
    const u = new URL(rq.url, 'http://127.0.0.1');
    if (u.pathname !== '/callback') {
      rs.writeHead(404);
      rs.end();
      return;
    }
    const q = Object.fromEntries(u.searchParams);
    finish(q).then(
      () => {
        rs.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        rs.end(PAGE('Spotify is connected', 'You can go back to Iris now (press B).'));
        if (deps.signedIn) deps.signedIn();
      },
      e => {
        rs.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        rs.end(PAGE('Spotify sign-in failed', String((e && e.message) || e).replace(/[<>&]/g, '')));
      }
    );
  }
  async function startLogin() {
    loadCfg();
    if (!cfg.clientId) throw new Error('Enter the client ID of your Spotify app first');
    stopLogin();
    const k = pkce(),
      state = b64url(crypto.randomBytes(16));
    const server = deps.listen
      ? deps.listen(onRequest)
      : await new Promise((ok, no) => {
          const s = http.createServer(onRequest);
          s.once('error', e =>
            no(new Error(e.code === 'EADDRINUSE' ? 'Port ' + PORT + ' is in use by another program' : 'Could not start the sign-in helper'))
          );
          s.listen(PORT, '127.0.0.1', () => ok(s));
        });
    login = {
      server,
      verifier: k.verifier,
      state,
      timer: setTimeout(() => {
        stopLogin();
        announce(true);
      }, LOGIN_WAIT)
    };
    if (login.timer.unref) login.timer.unref();
    const url =
      AUTH +
      '?' +
      new URLSearchParams({
        client_id: cfg.clientId,
        response_type: 'code',
        redirect_uri: REDIRECT,
        code_challenge_method: 'S256',
        code_challenge: k.challenge,
        scope: SCOPES.join(' '),
        state
      }).toString();
    error = '';
    announce(true);
    if (deps.openUrl) deps.openUrl(url);
    return { ok: true, url };
  }
  function signOut() {
    loadCfg();
    stopLogin();
    cfg.refresh = '';
    access = '';
    user = null;
    player = null;
    error = '';
    status = 'off';
    stopPoll();
    saveCfg();
    announce(true);
    return publicState();
  }
  function forget() {
    stopLogin();
    stopPoll();
    cfg = { clientId: '', refresh: '' };
    access = '';
    user = null;
    player = null;
    error = '';
    status = 'off';
    try {
      fs.unlinkSync(file());
    } catch (e) {}
    announce(true);
    return publicState();
  }
  async function who() {
    const me = await api('GET', '/me');
    user = {
      name: String((me && (me.display_name || me.id)) || 'you').slice(0, 80),
      premium: !(me && me.product && me.product !== 'premium')
    }; // not stated (old sign-in without user-read-private): do not block, Spotify reports it itself otherwise
    return user;
  }

  // ---------- Polling the player ----------
  async function thumbOf(url) {
    if (!url || thumbs.has(url) || !okImage(url)) return;
    try {
      const res = await req(url, {});
      if (!res.ok) return;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > 300000) return;
      if (thumbs.size > 30) thumbs.delete(thumbs.keys().next().value);
      thumbs.set(url, 'data:' + (res.headers.get('content-type') || 'image/jpeg').split(';')[0] + ';base64,' + buf.toString('base64'));
    } catch (e) {}
  }
  async function refresh() {
    loadCfg();
    if (!cfg.clientId || !cfg.refresh) return publicState();
    if (!user) await who();
    const prevId = player && player.id;
    player = normPlayer(await api('GET', '/me/player', { query: { additional_types: 'episode' } }));
    if (player && player.device && volSet && Date.now() - volSet.t < 6000) player.device.volume = volSet.v; // Spotify lags behind
    status = 'ok';
    error = '';
    if (player && !player.idle && player.id && player.id !== prevId && /^spotify:track:/.test(player.uri)) {
      try {
        const r = await api('GET', '/me/tracks/contains', { query: { ids: player.id } });
        liked = { id: player.id, on: !!(Array.isArray(r) && r[0]) };
      } catch (e) {
        liked = { id: '', on: false };
      }
    }
    if (player && player.thumbUrl) await thumbOf(player.thumbUrl);
    announce();
    return publicState();
  }
  function stopPoll() {
    clearTimeout(pollTimer);
    pollTimer = null;
    pollWanted = false;
  }
  function nextPoll(ms) {
    clearTimeout(pollTimer);
    if (!pollWanted) return;
    pollTimer = setTimeout(tick, Math.max(ms, backoffUntil - Date.now(), 500));
    if (pollTimer.unref) pollTimer.unref();
  }
  async function tick() {
    try {
      await refresh();
      let ms = player && player.playing ? POLL_PLAYING : POLL_IDLE;
      if (player && player.playing && player.dur) ms = Math.min(ms, Math.max(800, player.dur - player.ms + 600)); // end of track: look right away
      nextPoll(ms);
    } catch (e) {
      const msg = String((e && e.message) || e);
      if (msg !== error) log('spotify poll', msg);
      if (cfg.refresh) {
        error = msg;
        announce();
      }
      if (!cfg.refresh) {
        stopPoll();
        return;
      }
      nextPoll(POLL_ERROR);
    }
  }
  function want(on) {
    loadCfg();
    if (!on) {
      stopPoll();
      return;
    }
    if (!cfg.clientId || !cfg.refresh) return;
    pollWanted = true;
    if (!pollTimer) nextPoll(0);
  }
  function start() {
    loadCfg();
    if (cfg.clientId && cfg.refresh) want(true);
  }

  // ---------- Controls ----------
  // Device to play on: the active one, otherwise this PC, otherwise the first. If needed start the Spotify app and wait briefly.
  async function pickDevice() {
    for (let i = 0; i < 9; i++) {
      const r = await api('GET', '/me/player/devices');
      const list = (r && Array.isArray(r.devices) ? r.devices : []).filter(d => d && d.id && !d.is_restricted);
      const d = list.find(x => x.is_active) || list.find(x => /computer/i.test(x.type)) || list[0];
      if (d) return d.id;
      if (i === 0 && deps.launchApp) {
        log('spotify launch app');
        try {
          deps.launchApp();
        } catch (e) {}
      }
      if (!deps.launchApp) break;
      await new Promise(r2 => setTimeout(r2, deps.deviceWait == null ? 1500 : deps.deviceWait));
    }
    throw new Error('No Spotify device found. Open Spotify on this PC or your phone');
  }
  async function withDevice(fn) {
    try {
      return await fn('');
    } catch (e) {
      if (e.reason !== 'NO_ACTIVE_DEVICE' && e.status !== 404) throw e;
      const id = await pickDevice();
      return fn(id);
    }
  }
  const dq = id => (id ? { device_id: id } : undefined);
  let volSet = null; // volume last set by us { v, t }
  async function control(op, arg) {
    loadCfg();
    if (user && !user.premium && op !== 'like') throw new Error('Controlling playback needs Spotify Premium');
    const p = player && !player.idle ? player : null;
    switch (op) {
      case 'start': {
        const body = playBody(arg);
        await withDevice(id => api('PUT', '/me/player/play', { query: dq(id), json: body }));
        break;
      }
      case 'transfer': // continue playing on another device
        if (typeof arg !== 'string' || !/^[A-Za-z0-9]{8,64}$/.test(arg)) throw new Error('Unknown device');
        await api('PUT', '/me/player', { json: { device_ids: [arg], play: true } });
        break;
      case 'play':
        await withDevice(id =>
          api('PUT', '/me/player/play', {
            query: dq(id),
            json: arg && arg.uri ? (/:track:|:episode:/.test(arg.uri) ? { uris: [arg.uri] } : { context_uri: arg.uri }) : undefined
          })
        );
        break;
      case 'pause':
        await api('PUT', '/me/player/pause');
        break;
      case 'toggle':
        if (p && p.playing) await api('PUT', '/me/player/pause');
        else await withDevice(id => api('PUT', '/me/player/play', { query: dq(id) }));
        break;
      case 'next':
        await withDevice(id => api('POST', '/me/player/next', { query: dq(id) }));
        break;
      case 'prev':
        // like Spotify: after 3 s back to the start of the track, otherwise to the previous one
        if (p && p.ms + (p.playing ? Date.now() - p.at : 0) > 3000) await api('PUT', '/me/player/seek', { query: { position_ms: '0' } });
        else await withDevice(id => api('POST', '/me/player/previous', { query: dq(id) }));
        break;
      case 'vol+':
      case 'vol-': {
        // LT/RT in the guide menu, buttons in the media view: steps of 10
        if (!(p && p.device && p.device.volume != null)) {
          await refresh();
        }
        // After setting, Spotify often still reports the old value briefly: our own last setting wins for a few seconds
        const fresh = volSet && Date.now() - volSet.t < 6000 ? volSet.v : null;
        const now = fresh != null ? fresh : player && player.device && player.device.volume != null ? player.device.volume : null; // also when paused (idle)
        if (now == null) throw new Error('This Spotify device does not let Iris change its volume');
        const v = Math.max(0, Math.min(100, Math.round(now / 10) * 10 + (op === 'vol+' ? 10 : -10)));
        await api('PUT', '/me/player/volume', { query: { volume_percent: String(v) } });
        volSet = { v, t: Date.now() };
        if (player && player.device) player.device.volume = v;
        announce(true);
        break;
      }
      case 'volume':
        await api('PUT', '/me/player/volume', { query: { volume_percent: String(Math.max(0, Math.min(100, Math.round(Number(arg))))) } });
        break;
      case 'shuffle':
        await api('PUT', '/me/player/shuffle', { query: { state: String(typeof arg === 'boolean' ? arg : !(p && p.shuffle)) } });
        break; // arg: fixed value, otherwise toggle
      case 'repeat':
        await api('PUT', '/me/player/repeat', {
          query: { state: { off: 'context', context: 'track', track: 'off' }[p ? p.repeat : 'off'] || 'off' }
        });
        break;
      case 'like': {
        if (!p || !/^spotify:track:/.test(p.uri)) throw new Error('Nothing to like right now');
        const on = !(liked.id === p.id && liked.on);
        await api(on ? 'PUT' : 'DELETE', '/me/tracks', { query: { ids: p.id } });
        liked = { id: p.id, on };
        announce(true);
        return publicState();
      }
      case 'queue': {
        // add a song or episode to the end of the queue
        const uri = String(arg || '');
        if (!/^spotify:(track|episode):[A-Za-z0-9]+$/.test(uri)) throw new Error('Only songs can be added to the queue');
        await withDevice(id => api('POST', '/me/player/queue', { query: Object.assign({ uri }, dq(id)) }));
        break;
      }
      default:
        throw new Error('Unknown Spotify command');
    }
    // Spotify needs a moment until /me/player shows the new state
    await new Promise(r => setTimeout(r, deps.settle == null ? 350 : deps.settle));
    try {
      await refresh();
    } catch (e) {}
    nextPoll(POLL_PLAYING);
    return publicState();
  }

  // ---------- Game start / game end ----------
  // mode: 0 = keep playing, 1 = quieter, 2 = pause
  async function gameState(on, mode) {
    loadCfg();
    if (!cfg.refresh || !(user && user.premium)) return { ok: true, skipped: true };
    try {
      if (on) {
        if (game || !mode) return { ok: true };
        await refresh();
        const p = player && !player.idle ? player : null;
        if (!p || !p.playing) return { ok: true };
        game = { mode, volume: p.device ? p.device.volume : null, device: p.device ? p.device.id : '' };
        if (mode === 2) await api('PUT', '/me/player/pause');
        else if (mode === 1 && game.volume != null)
          await api('PUT', '/me/player/volume', { query: { volume_percent: String(Math.round(game.volume * QUIET)) } });
        log('spotify game start', mode === 2 ? 'pause' : 'quieter');
      } else {
        const g = game;
        game = null;
        if (!g) return { ok: true };
        if (g.mode === 2) await withDevice(id => api('PUT', '/me/player/play', { query: dq(id || g.device) }));
        else if (g.mode === 1 && g.volume != null) await api('PUT', '/me/player/volume', { query: { volume_percent: String(g.volume) } });
        log('spotify game end, restored');
      }
      setTimeout(
        () => {
          refresh().catch(() => {});
        },
        deps.settle == null ? 400 : deps.settle
      );
    } catch (e) {
      log('spotify game', String((e && e.message) || e));
    }
    return { ok: true };
  }

  // ---------- Browsing (music view) ----------
  // kind: recent | queue | playlists | liked | albums (arg: { offset } for the next page) | search (arg: text)
  //       | open (arg: { uri, cover }: tracks of a playlist, album, artist, podcast)
  // Paged lists return { items, next: offset of the next page or 0 }
  async function browse(kind, arg) {
    loadCfg();
    const L = '50';
    const items = (r, f) => compact(((r && r.items) || []).map(f));
    const off = Math.max(0, Math.min(10000, Math.floor(Number(arg && arg.offset) || 0)));
    const page = async (p, f) => {
      const r = await api('GET', p, { query: { limit: L, offset: String(off) } });
      const n = r && Array.isArray(r.items) ? r.items.length : 0;
      return { items: items(r, f), next: r && r.next && n ? off + n : 0 };
    };
    switch (kind) {
      case 'recent':
        return {
          items: items(await api('GET', '/me/player/recently-played', { query: { limit: L } }), x => normItem(x && x.track)),
          next: 0
        }; // Spotify returns at most 50
      case 'queue': {
        const r = await api('GET', '/me/player/queue'); // what comes next on the active device
        return { items: compact(((r && r.queue) || []).map(x => normItem(x))), next: 0 };
      }
      case 'playlists':
        return page('/me/playlists', x => normItem(x));
      case 'liked':
        return page('/me/tracks', x => normItem(x && x.track));
      case 'albums':
        return page('/me/albums', x => normItem(x && x.album));
      case 'search': {
        const q = String(arg || '')
          .trim()
          .slice(0, 200);
        if (!q) return { items: [] };
        const r = (await api('GET', '/search', { query: { q, type: 'track,artist,album,playlist', limit: '10' } })) || {};
        const pick = k => ((r[k] && r[k].items) || []).map(x => normItem(x));
        const ar = pick('artists');
        // Order: best artist, tracks, albums, playlists, more artists
        return { items: compact([ar[0]].concat(pick('tracks'), pick('albums'), pick('playlists'), ar.slice(1))) };
      }
      case 'open': {
        const uri = String((arg && arg.uri) || ''),
          m = /^spotify:(playlist|album|artist|show):([A-Za-z0-9]+)$/.exec(uri);
        if (!m) throw new Error('This cannot be opened');
        const cover = arg && okImage(arg.cover) ? arg.cover : '';
        const id = m[2];
        if (m[1] === 'playlist') {
          let r;
          const q = { query: { limit: '100', additional_types: 'track,episode' } };
          try {
            r = await api('GET', '/playlists/' + id + '/tracks', q);
          } catch (e) {
            if (e.status !== 403 && e.status !== 404) throw e;
            try {
              r = await api('GET', '/playlists/' + id + '/items', q);
            } catch (e2) {
              throw new Error('Spotify does not show the songs of this playlist to apps. Press Play to listen anyway');
            }
          }
          return { items: items(r, x => normItem(x && (x.track || x.item), cover)) };
        }
        if (m[1] === 'album')
          return { items: items(await api('GET', '/albums/' + id + '/tracks', { query: { limit: L } }), x => normItem(x, cover)) };
        if (m[1] === 'show')
          return { items: items(await api('GET', '/shows/' + id + '/episodes', { query: { limit: L } }), x => normItem(x, cover)) };
        const r = await api('GET', '/artists/' + id + '/top-tracks', { query: { market: 'from_token' } });
        return { items: compact(((r && r.tracks) || []).map(x => normItem(x))) };
      }
      default:
        throw new Error('Unknown list');
    }
  }
  // Playing from the music view:
  //   { context, uri }  playlist/album/artist/podcast, optionally from this track (artist: always from the start)
  //   { uris, index }   list of single tracks (liked songs, recently played, search), from position index
  function playBody(a) {
    a = a || {};
    const okU = u => typeof u === 'string' && /^spotify:(track|episode):[A-Za-z0-9]+$/.test(u);
    if (a.context) {
      if (!/^spotify:(playlist|album|artist|show):[A-Za-z0-9]+$/.test(a.context)) throw new Error('This cannot be played');
      const b = { context_uri: a.context };
      if (okU(a.uri) && !/:artist:/.test(a.context)) b.offset = { uri: a.uri };
      return b;
    }
    const uris = (Array.isArray(a.uris) ? a.uris : []).filter(okU).slice(0, 100);
    if (!uris.length) throw new Error('Nothing to play');
    return { uris, offset: { position: Math.max(0, Math.min(uris.length - 1, Number(a.index) || 0)) } };
  }
  async function devices() {
    const r = await api('GET', '/me/player/devices');
    const l = (r && Array.isArray(r.devices) ? r.devices : []).filter(d => d && d.id);
    return { devices: l.map(d => Object.assign(normDevice(d), { restricted: !!d.is_restricted })) };
  }

  function shutdown() {
    stopLogin();
    stopPoll();
  }

  return {
    state: publicState,
    setClientId,
    startLogin,
    finish,
    signOut,
    forget,
    refresh,
    want,
    start,
    control,
    gameState,
    browse,
    devices,
    shutdown
  };
}

module.exports = { create, normPlayer, normItem, pkce, okClientId, REDIRECT, PORT, SCOPES };
