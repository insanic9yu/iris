// Steam account: QR sign-in, friend list, profiles, wishlist.
// Own implementation via the public Steam interfaces (steam-session / steam-user),
// without code from other projects.
const fs = require('fs');
const path = require('path');
const store = require('../../store');
const { fetchT } = require('../../net');

let dir = null,
  emit = () => {},
  safe = null;
let client = null,
  qrSession = null,
  qrTimer = null;
const S = { loggedIn: false, connecting: false, steamid: '', name: '', avatar: '', token: '', error: '', persona: null }; // persona: status last set in Iris
let friendsTimer = null;
const wishCache = { at: 0, ids: null };

function init(userDataDir, emitFn, safeStorage) {
  dir = userDataDir;
  emit = emitFn || emit;
  safe = safeStorage || null;
}

// ---------- Storing the token safely ----------
const authFile = () => path.join(dir, 'steam-auth.json');
function saveToken(t) {
  try {
    if (!safe || !safe.isEncryptionAvailable()) return false;
    fs.writeFileSync(authFile(), JSON.stringify({ v: 1, t: safe.encryptString(t).toString('base64') }));
    return true;
  } catch (e) {
    return false;
  }
}
function loadToken() {
  try {
    const j = JSON.parse(fs.readFileSync(authFile(), 'utf8'));
    return safe.decryptString(Buffer.from(j.t, 'base64'));
  } catch (e) {
    return '';
  }
}
function dropToken() {
  try {
    fs.unlinkSync(authFile());
  } catch (e) {}
}

function need(mod) {
  try {
    return require(mod);
  } catch (e) {
    throw new Error('Steam support is not installed – run "npm install" in the Iris folder');
  }
}

const pub = () => ({
  loggedIn: S.loggedIn,
  connecting: S.connecting,
  steamid: S.steamid,
  name: S.name,
  avatar: S.avatar,
  error: S.error,
  persona: S.persona
});
const state = () => pub();

// ---------- Connection ----------
function jwtSteamId(t) {
  try {
    return JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString()).sub || '';
  } catch (e) {
    return '';
  }
}

function connect(refreshToken) {
  const SteamUser = need('steam-user');
  if (client) {
    try {
      client.logOff();
    } catch (e) {}
    client = null;
  }
  S.connecting = true;
  S.error = '';
  emit('steam-state', pub());
  const c = new SteamUser({ autoRelogin: true, dataDirectory: dir ? path.join(dir, 'steam-data') : null, enablePicsCache: false });
  client = c;
  return new Promise(resolve => {
    let done = false;
    const fin = (ok, msg) => {
      if (done) return;
      done = true;
      if (!ok) {
        S.connecting = false;
        S.error = msg || 'Could not connect';
        emit('steam-state', pub());
      }
      resolve(ok);
    };
    c.on('loggedOn', () => {
      S.steamid = c.steamID.getSteamID64();
      S.loggedIn = true;
      S.connecting = false;
      emit('steam-state', pub());
      fin(true);
      try {
        c.webLogOn();
      } catch (e) {}
      refreshMe();
      startPresence();
    });
    c.on('webSession', (_id, cookies) => {
      const ck = (cookies || []).find(x => /^steamLoginSecure=/.test(x));
      if (ck) {
        const v = decodeURIComponent(ck.split(';')[0].slice('steamLoginSecure='.length));
        S.token = v.split('||')[1] || '';
        if (S.token)
          setTimeout(() => {
            if (S.loggedIn) profile().catch(() => {});
          }, 4000); // preload the own profile
      }
    });
    c.on('error', err => {
      const m = String((err && err.message) || err);
      if (/AccessDenied|InvalidPassword|Expired|Revoked/i.test(m)) dropToken(); // sign-in invalid → again via QR
      S.loggedIn = false;
      S.token = '';
      fin(false, m);
      S.error = m;
      emit('steam-state', pub());
    });
    c.on('disconnected', () => {
      emit('steam-state', Object.assign(pub(), { offline: true }));
    });
    c.on('friendsList', () => scheduleFriends());
    c.on('user', () => scheduleFriends());
    c.on('friendRelationship', () => scheduleFriends());
    // own logon ID: the Steam desktop client on this PC stays signed in
    c.logOn({ refreshToken, logonID: 7000000 + Math.floor(Math.random() * 1e6) });
    setTimeout(() => fin(false, 'Steam did not answer in time'), 30000);
  });
}

function refreshMe() {
  const c = client;
  if (!c || !S.steamid) return;
  c.getPersonas([S.steamid], (err, p) => {
    const me = p && p[S.steamid];
    if (me) {
      S.name = me.player_name || S.name;
      S.avatar = me.avatar_url_full || S.avatar;
      emit('steam-state', pub());
    }
  });
}

// Without its own status (except "Offline") Steam sends no data about friends: Iris would show all of them as offline until the status
// is changed by hand. So right after sign-in set the same status the account has right now (for friends nothing
// changes then). If the account is offline (Steam runs nowhere), Iris goes online invisibly, so nobody notices anything of Iris.
// If a status was chosen in Iris itself (S.persona), it applies after a new sign-in too.
function startPresence() {
  const c = client;
  if (!c || !S.steamid) return;
  let done = false;
  const apply = st => {
    if (done || c !== client) return;
    done = true;
    const want = S.persona != null ? S.persona : st > 0 ? st : 7;
    try {
      c.setPersona(want);
    } catch (e) {
      return;
    }
    if (S.persona == null && want === 7) S.persona = 7; // Iris then shows "Invisible" instead of "Offline"
    scheduleFriends();
  };
  try {
    c.getPersonas([S.steamid], (err, p) => {
      const me = p && p[S.steamid];
      apply(me ? Number(me.persona_state) || 0 : 0);
    });
  } catch (e) {
    apply(0);
  }
  const t = setTimeout(() => apply(0), 4000); // Steam does not answer: go online invisibly
  if (t && t.unref) t.unref();
}

function scheduleFriends() {
  clearTimeout(friendsTimer);
  friendsTimer = setTimeout(() => emit('steam-friends', null), 600);
}

async function resume() {
  const t = loadToken();
  if (!t) return pub();
  try {
    await connect(t);
  } catch (e) {
    S.error = e.message;
  }
  return pub();
}

// ---------- QR sign-in ----------
async function loginQR() {
  const ss = need('steam-session'),
    QR = need('qrcode');
  cancelQR();
  const sess = new ss.LoginSession(ss.EAuthTokenPlatformType.SteamClient);
  qrSession = sess;
  const draw = async url => {
    try {
      emit('steam-auth', { state: 'qr', qr: await QR.toDataURL(url, { margin: 1, width: 520, errorCorrectionLevel: 'M' }) });
    } catch (e) {}
  };
  let last = '';
  const start = await sess.startWithQR();
  last = start.qrChallengeUrl;
  await draw(last);
  qrTimer = setInterval(() => {
    if (sess.qrChallengeUrl && sess.qrChallengeUrl !== last) {
      last = sess.qrChallengeUrl;
      draw(last);
    }
  }, 2000);
  sess.on('remoteInteraction', () => emit('steam-auth', { state: 'scanned' }));
  sess.on('timeout', () => {
    cancelQR();
    emit('steam-auth', { state: 'timeout' });
  });
  sess.on('error', err => {
    cancelQR();
    emit('steam-auth', { state: 'error', msg: String((err && err.message) || err) });
  });
  sess.on('authenticated', async () => {
    const tok = sess.refreshToken,
      acct = sess.accountName;
    cancelQR();
    emit('steam-auth', { state: 'connecting' });
    const saved = saveToken(tok);
    const ok = await connect(tok);
    emit('steam-auth', ok ? { state: 'ok', saved, account: acct } : { state: 'error', msg: S.error });
  });
  return { started: true };
}
function cancelQR() {
  clearInterval(qrTimer);
  qrTimer = null;
  if (qrSession) {
    try {
      qrSession.cancelLoginAttempt();
    } catch (e) {}
    qrSession = null;
  }
}

function logout() {
  cancelQR();
  dropToken();
  if (client) {
    try {
      client.logOff();
    } catch (e) {}
    client = null;
  }
  Object.assign(S, { loggedIn: false, connecting: false, steamid: '', name: '', avatar: '', token: '', error: '', persona: null });
  remote.reset();
  wishCache.at = 0;
  wishCache.ids = null;
  ptCache.at = 0;
  ptCache.data = null;
  ownCache.at = 0;
  ownCache.data = null;
  profCache.clear();
  emit('steam-state', pub());
  return pub();
}

// ---------- Helpers ----------
function requireLogin() {
  if (!S.loggedIn || !client) throw new Error('Sign in to Steam first');
}
async function webToken() {
  for (let i = 0; i < 40 && !S.token; i++) await new Promise(r => setTimeout(r, 250));
  if (!S.token) throw new Error('Steam web session is not ready yet');
  return S.token;
}
async function webGet(iface, method, ver, params) {
  const q = new URLSearchParams(Object.assign({ access_token: await webToken() }, params));
  const r = await fetchT(`https://api.steampowered.com/${iface}/${method}/v${ver}/?${q}`, { headers: { 'User-Agent': 'Iris' } }, 15000);
  if (!r.ok) throw new Error('Steam answered HTTP ' + r.status);
  return (await r.json()).response || {};
}
async function webPost(iface, method, ver, params) {
  const tok = await webToken();
  const r = await fetchT(
    `https://api.steampowered.com/${iface}/${method}/v${ver}/?access_token=${encodeURIComponent(tok)}`,
    {
      method: 'POST',
      headers: { 'User-Agent': 'Iris', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ input_json: JSON.stringify(params) })
    },
    15000
  );
  const res = r.headers.get('x-eresult');
  if (!r.ok || (res && res !== '1')) throw new Error('Steam refused the change (' + (res || r.status) + ')');
  return true;
}

const STATE = ['Offline', 'Online', 'Busy', 'Away', 'Snooze', 'Looking to trade', 'Looking to play', 'Invisible'];
function persona(id, p) {
  p = p || {};
  const st = p.persona_state || 0;
  return {
    id,
    name: p.player_name || id,
    avatar: p.avatar_url_full || p.avatar_url_medium || '',
    state: st,
    stateText: STATE[st] || 'Online',
    game: p.game_name || '',
    gameId: Number(p.gameid || p.game_played_app_id || 0) || 0,
    lastOff: p.last_logoff ? new Date(p.last_logoff).getTime() : 0
  };
}
// Fill in game names for friends: for normal Steam games Steam only reports the AppID ("gameid"), we get the name from the store.
// A gameId > 2^31 is a non-Steam game (shortcut); without a name there is only a general text then.
async function nameGames(items) {
  const need = items.filter(f => f.gameId && !f.game);
  if (!need.length) return;
  const ids = [...new Set(need.map(f => f.gameId))].filter(id => id > 0 && id < 2147483648);
  let info = {};
  if (ids.length) {
    try {
      info = await store.lookup(ids);
    } catch (e) {}
  }
  for (const f of need) {
    const i = info[f.gameId];
    f.game = i && i.name && !/^App \d+$/.test(i.name) ? i.name : f.gameId < 2147483648 ? 'App ' + f.gameId : 'a non-Steam game';
  }
}
const getPersonas = ids =>
  new Promise(res => {
    if (!ids.length) return res({});
    client.getPersonas(ids, (err, p) => res(err ? {} : p || {}));
  });

// ---------- Friends ----------
async function friends() {
  requireLogin();
  const ids = Object.keys(client.myFriends || {}).filter(id => client.myFriends[id] === 3); // 3 = friend
  const have = {};
  ids.forEach(id => {
    if (client.users && client.users[id]) have[id] = client.users[id];
  });
  const missing = ids.filter(id => !have[id]);
  if (missing.length) Object.assign(have, await getPersonas(missing.slice(0, 200)));
  const list = ids.map(id => persona(id, have[id]));
  await nameGames(list);
  const rank = f => (f.game ? 0 : f.state ? 1 : 2);
  list.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  // Open requests to us (relationship 2 = RequestRecipient)
  const reqIds = Object.keys(client.myFriends || {}).filter(id => client.myFriends[id] === 2);
  const reqHave = {};
  reqIds.forEach(id => {
    if (client.users && client.users[id]) reqHave[id] = client.users[id];
  });
  const reqMissing = reqIds.filter(id => !reqHave[id]);
  if (reqMissing.length) Object.assign(reqHave, await getPersonas(reqMissing.slice(0, 100)));
  const requestList = reqIds.map(id => persona(id, reqHave[id])).sort((a, b) => a.name.localeCompare(b.name));
  return { friends: list, requests: requestList.length, requestList };
}

// Accept a friend request (addFriend accepts an open request) or decline it (removeFriend)
async function friendCmd(id, cmd) {
  requireLogin();
  id = String(id || '');
  if (!/^\d{17}$/.test(id)) throw new Error('Unknown user');
  if (!client.myFriends || client.myFriends[id] !== 2) throw new Error('There is no pending request from this user');
  if (cmd === 'accept') await client.addFriend(id);
  else if (cmd === 'decline') client.removeFriend(id);
  else throw new Error('Unknown command');
  scheduleFriends();
  return {};
}

// Text message to a friend (send only; receiving is not built in)
async function sendMessage(id, text) {
  requireLogin();
  id = String(id || '');
  text = String(text || '')
    .trim()
    .slice(0, 400);
  if (!/^\d{17}$/.test(id)) throw new Error('Unknown user');
  if (!client.myFriends || client.myFriends[id] !== 3) throw new Error('You can only message friends');
  if (!text) throw new Error('The message is empty');
  await client.chat.sendFriendMessage(id, text);
  return {};
}

// ---------- Profile ----------
const hours = m => Math.round(m / 6) / 10;
// Slow Steam answers must not block the profile
const within = (p, ms, fallback) => Promise.race([p, new Promise(r => setTimeout(() => r(fallback), ms))]);

// Profiles are cached briefly: opening again is instant
const profCache = new Map(); // steamid → { at, data }
const profLoading = new Map(); // steamid → running query (merge duplicate requests)
function profile(id, force) {
  requireLogin();
  id = String(id || S.steamid);
  const hit = profCache.get(id);
  if (!force && hit && Date.now() - hit.at < 3 * 60e3) return Promise.resolve(hit.data);
  if (profLoading.has(id)) return profLoading.get(id);
  const p = loadProfile(id).finally(() => profLoading.delete(id));
  profLoading.set(id, p);
  return p;
}
async function loadProfile(id) {
  const own = id === S.steamid;
  const out = Object.assign(persona(id, {}), {
    own,
    level: null,
    games: 0,
    hoursTotal: 0,
    top: [],
    recent: [],
    backlog: 0,
    wishlist: null,
    privateGames: false,
    banner: '',
    bannerVideo: '' // animated profile backgrounds are videos; banner is then their still picture
  });
  const tasks = [];
  // query everything at the same time
  // Persona: first from the steam-user cache, otherwise ask
  const known = client.users && client.users[id];
  tasks.push(
    (known && known.player_name ? Promise.resolve({ [id]: known }) : within(getPersonas([id]), 6000, {})).then(ps => {
      if (ps[id] && ps[id].player_name) Object.assign(out, persona(id, ps[id]), { own });
    })
  );
  tasks.push(
    within(new Promise(res => client.getSteamLevels([id], (e, u) => res(!e && u ? u[id] : null))), 6000, null).then(l => {
      if (l != null) out.level = l;
    })
  );
  tasks.push(
    webGet('IPlayerService', 'GetOwnedGames', 1, { steamid: id, include_appinfo: 1, include_played_free_games: 1 })
      .then(r => {
        const g = r.games || [];
        if (!g.length && !r.game_count) out.privateGames = true;
        out.games = r.game_count || g.length;
        out.hoursTotal = Math.round(g.reduce((s, x) => s + (x.playtime_forever || 0), 0) / 60);
        out.backlog = g.filter(x => !x.playtime_forever).length;
        const row = x => ({
          id: x.appid,
          name: store.clean(x.name) || 'App ' + x.appid,
          cover: store.cover(x.appid),
          header: store.header(x.appid),
          hours: hours(x.playtime_forever || 0),
          hours2w: hours(x.playtime_2weeks || 0),
          last: (x.rtime_last_played || 0) * 1000
        });
        out.top = g
          .slice()
          .sort((a, b) => b.playtime_forever - a.playtime_forever)
          .filter(x => x.playtime_forever)
          .slice(0, 8)
          .map(row);
        out.recent = g
          .filter(x => x.rtime_last_played)
          .sort((a, b) => b.rtime_last_played - a.rtime_last_played)
          .slice(0, 8)
          .map(row);
        return within(store.enrich(out.top.concat(out.recent)), 6000); // real image addresses
      })
      .catch(() => {
        out.privateGames = true;
      })
  );
  tasks.push(
    webGet('IPlayerService', 'GetProfileItemsEquipped', 1, { steamid: id })
      .then(r => {
        const b = r.profile_background || r.mini_profile_background;
        const base = 'https://cdn.akamai.steamstatic.com/steamcommunity/public/images/';
        const f = b && (b.image_large || b.image_small);
        if (f) out.banner = base + f;
        const movie = b && (b.movie_webm || b.movie_mp4);
        if (movie) out.bannerVideo = base + movie;
      })
      .catch(() => {})
  );
  if (own)
    tasks.push(
      wishIds()
        .then(ids => {
          out.wishlist = ids.length;
        })
        .catch(() => {})
    ); // only count, no details
  await Promise.all(tasks);
  await nameGames([out]);
  // Own status: what was last set in Iris applies right away (Steam reports it back only with a delay)
  if (own && S.persona != null) {
    out.state = S.persona;
    out.stateText = STATE[S.persona] || out.stateText;
  }
  const named = out.name && out.name !== id;
  if (own && !named && S.name) {
    out.name = S.name;
    out.avatar = out.avatar || S.avatar;
  }
  // Without a name (Steam has not answered yet) do not cache → the next open tries again
  if (named || (own && S.name)) profCache.set(id, { at: Date.now(), data: out });
  return out;
}

// ---------- Play time of the own library (for Home/Library) ----------
const ptCache = { at: 0, data: null };
async function playtime() {
  if (!S.loggedIn) return { games: {} };
  if (ptCache.data && Date.now() - ptCache.at < 5 * 60e3) return { games: ptCache.data };
  const r = await webGet('IPlayerService', 'GetOwnedGames', 1, { steamid: S.steamid, include_played_free_games: 1 });
  const out = {};
  for (const g of r.games || []) out[g.appid] = { mins: g.playtime_forever || 0, last: (g.rtime_last_played || 0) * 1000 };
  ptCache.data = out;
  ptCache.at = Date.now();
  return { games: out };
}

// ---------- All games of the account (for "Not installed" in the library) ----------
const ownCache = { at: 0, data: null };
const NOT_GAMES =
  /^(Steamworks Common Redistributables|Steam Linux Runtime|Proton\b|Proton Experimental|Steam Controller Configs|Source SDK Base)/i;
async function owned(force) {
  if (!S.loggedIn) return { loggedIn: false, games: [] };
  if (!force && ownCache.data && Date.now() - ownCache.at < 5 * 60e3) return { loggedIn: true, games: ownCache.data };
  const r = await webGet('IPlayerService', 'GetOwnedGames', 1, { steamid: S.steamid, include_appinfo: 1, include_played_free_games: 1 });
  const games = (r.games || [])
    .filter(g => g.appid && g.name && !NOT_GAMES.test(g.name))
    .map(g => ({
      appid: g.appid,
      name: store.clean(g.name) || 'App ' + g.appid,
      mins: g.playtime_forever || 0,
      last: (g.rtime_last_played || 0) * 1000,
      cover: store.cover(g.appid),
      header: store.header(g.appid)
    }));
  ownCache.data = games;
  ownCache.at = Date.now();
  enrichOwned(games).catch(() => {});
  return { loggedIn: true, games };
}
// The guessed cover addresses are wrong for newer games (paths with a hash). The real ones come from the store
// and are delivered in batches, so the list is there right away and the images fill in bit by bit.
let ownArtRun = 0;
async function enrichOwned(games) {
  const run = ++ownArtRun;
  for (let i = 0; i < games.length; i += 50) {
    if (run !== ownArtRun) return; // a newer query has taken over
    const chunk = games.slice(i, i + 50);
    let info;
    try {
      info = await store.lookup(chunk.map(g => g.appid));
    } catch (e) {
      continue;
    }
    const upd = {};
    for (const g of chunk) {
      const x = info[g.appid];
      if (x && (x.cover !== g.cover || x.header !== g.header)) {
        g.cover = x.cover;
        g.header = x.header;
        upd[g.appid] = { cover: x.cover, header: x.header };
      }
    }
    if (Object.keys(upd).length) emit('steam-owned-art', upd);
  }
}

// Install, pause, uninstall, live progress (steam-remote.js)
const remote = require('./steam-remote').create({ getClient: () => client, requireLogin, need, webGet });
const { installApp, appCommand, appProgress } = remote;

// Set your own status (applies to the whole account, also to the Steam client on the PC, until something else is chosen there)
const PERSONA = { online: 1, busy: 2, away: 3, invisible: 7, offline: 0 };
async function setStatus(name) {
  requireLogin();
  const st = PERSONA[String(name)];
  if (st == null) throw new Error('Unknown status');
  client.setPersona(st);
  S.persona = st;
  profCache.delete(S.steamid);
  emit('steam-state', pub());
  return { state: st };
}

// Sign out of Steam cleanly when Iris quits (the token stays stored)
function shutdown() {
  cancelQR();
  if (client) {
    try {
      client.logOff();
    } catch (e) {}
    client = null;
  }
}

// ---------- Wishlist ----------
async function wishIds(force) {
  requireLogin();
  if (!force && wishCache.ids && Date.now() - wishCache.at < 60e3) return wishCache.ids;
  const r = await webGet('IWishlistService', 'GetWishlist', 1, { steamid: S.steamid });
  const ids = (r.items || [])
    .slice()
    .sort((a, b) => (a.priority || 0) - (b.priority || 0) || (b.date_added || 0) - (a.date_added || 0))
    .map(x => x.appid);
  wishCache.ids = ids;
  wishCache.at = Date.now();
  return ids;
}
async function wishlist(force) {
  return { items: await decorate(await wishIds(force)) };
}
async function decorate(ids) {
  const info = await store.lookup(ids.slice(0, 150));
  return ids.slice(0, 150).map(id => info[id]);
}
async function wishSet(appid, on) {
  requireLogin();
  appid = parseInt(appid, 10);
  if (!appid) throw new Error('Unknown game');
  await webPost('IWishlistService', on ? 'AddToWishlist' : 'RemoveFromWishlist', 1, { appid });
  const set = new Set(wishCache.ids || []);
  if (on) set.add(appid);
  else set.delete(appid);
  wishCache.ids = Array.from(set);
  wishCache.at = Date.now();
  profCache.delete(S.steamid);
  return { on: !!on };
}
async function wishHas(appid) {
  if (!S.loggedIn) return false;
  if (!wishCache.ids || Date.now() - wishCache.at > 60e3) await wishIds(true);
  return (wishCache.ids || []).includes(parseInt(appid, 10));
}

// For tests (test/*.test.js): small functions and the state, which would otherwise not be reachable
const _test = {
  nameGames,
  persona,
  startPresence,
  S,
  setClient(c, id) {
    client = c;
    S.steamid = id || S.steamid;
  }
};

module.exports = {
  _test,
  init,
  state,
  resume,
  loginQR,
  cancelQR,
  logout,
  shutdown,
  friends,
  friendCmd,
  sendMessage,
  setStatus,
  profile,
  playtime,
  owned,
  wishlist,
  wishSet,
  wishHas,
  installApp,
  appCommand,
  appProgress
};
