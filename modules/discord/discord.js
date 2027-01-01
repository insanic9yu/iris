// Discord: connection to the local Discord client via "Local RPC" (IPC socket, no bot, no server).
// Read the voice state (channel, members, who is talking) and control it with the controller (microphone, sound, channel, volume).
//
// Flow: open a socket to the running Discord (Windows: named pipe \\?\pipe\discord-ipc-N, Linux: Unix socket) →
// handshake with the client ID of your own Discord application → AUTHORIZE (Discord asks once in the client) →
// exchange the code for a token (HTTPS) → AUTHENTICATE. Token and secret are stored encrypted with safeStorage in the data folder.
// Everything here is quiet: if Discord is not running, an error comes back instead of a crash (see guard() in main.js).
//
// Frames on the socket: 4 bytes opcode, 4 bytes length (both little endian), then JSON.
const fs = require('fs');
const net = require('net');
const path = require('path');
const crypto = require('crypto');
const { fetchT } = require('../../net');

const OP = { HANDSHAKE: 0, FRAME: 1, CLOSE: 2, PING: 3, PONG: 4 };
// the voice commands also need "rpc" (list servers and channels, sign-in via RPC)
const SCOPES = ['rpc', 'rpc.voice.read', 'rpc.voice.write'];
const REDIRECT = 'http://127.0.0.1'; // must be entered in the Developer Portal under OAuth2 → Redirects
const API = 'https://discord.com/api/v10';
const MAX_FRAME = 1024 * 1024;
const RETRY_MS = 30000;

// ---------- Frames ----------
function encodeFrame(op, data) {
  const body = Buffer.from(JSON.stringify(data), 'utf8');
  const head = Buffer.alloc(8);
  head.writeUInt32LE(op, 0);
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}

// Assembles frames from arbitrarily split data packets
class FrameReader {
  constructor() {
    this.buf = Buffer.alloc(0);
  }
  push(chunk) {
    this.buf = Buffer.concat([this.buf, chunk]);
    const out = [];
    while (this.buf.length >= 8) {
      const op = this.buf.readUInt32LE(0),
        len = this.buf.readUInt32LE(4);
      if (len > MAX_FRAME) throw new Error('Discord sent an oversized message');
      if (this.buf.length < 8 + len) break;
      let data = null;
      try {
        data = JSON.parse(this.buf.subarray(8, 8 + len).toString('utf8'));
      } catch (e) {
        /* broken frame: ignore*/
      }
      out.push({ op, data });
      this.buf = this.buf.subarray(8 + len);
    }
    return out;
  }
}

// Possible socket addresses of Discord (up to 10 instances: Stable, PTB, Canary …; Linux also Snap/Flatpak)
function socketPaths(platform = process.platform, env = process.env) {
  const out = [];
  if (platform === 'win32') {
    for (let i = 0; i < 10; i++) out.push('\\\\?\\pipe\\discord-ipc-' + i);
    return out;
  }
  const bases = [env.XDG_RUNTIME_DIR, env.TMPDIR, env.TMP, env.TEMP, '/tmp'].filter((b, i, a) => b && a.indexOf(b) === i);
  for (let i = 0; i < 10; i++) {
    for (const b of bases) {
      out.push(path.join(b, 'discord-ipc-' + i));
      out.push(path.join(b, 'snap.discord', 'discord-ipc-' + i));
      out.push(path.join(b, 'app', 'com.discordapp.Discord', 'discord-ipc-' + i));
    }
  }
  return out;
}

const fatal = msg => Object.assign(new Error(msg), { fatal: true });

// Avatar: own image or one of the 6 default images
function avatarUrl(id, hash) {
  if (id && hash) return 'https://cdn.discordapp.com/avatars/' + id + '/' + hash + '.png?size=64';
  let n = 0;
  try {
    n = Number((BigInt(id) >> 22n) % 6n);
  } catch (e) {
    /* invalid ID*/
  }
  return 'https://cdn.discordapp.com/embed/avatars/' + n + '.png';
}

// opts: { dir: () => data folder, safeStorage, emit(ch, data), log(...), connect(path) → socket, fetch(url, init), throttle (ms) }
function create(opts) {
  const emit = opts.emit || (() => {});
  const log = opts.log || (() => {});
  const safe = opts.safeStorage || null;
  const open =
    opts.connect ||
    (p =>
      new Promise((resolve, reject) => {
        const s = net.connect(p);
        s.once('connect', () => {
          s.removeListener('error', reject);
          resolve(s);
        });
        s.once('error', reject);
      }));
  const http = opts.fetch || ((u, init) => fetchT(u, init, 15000));
  const throttle = opts.throttle == null ? 30 : opts.throttle;
  const cfgFile = () => path.join(opts.dir(), 'discord.json');
  const authFile = () => path.join(opts.dir(), 'discord-auth.json');
  const linksFile = () => path.join(opts.dir(), 'discord-links.json');

  let cfg = { clientId: '', secret: '' };
  let tok = null; // { access_token, refresh_token, expires_at }
  let sock = null,
    reader = null,
    connecting = null;
  let status = 'off'; // off | connecting | authorizing | ready
  let error = '';
  let user = null;
  let want = false; // should stay connected (retry after a connection loss)
  let retryTimer = null,
    announceTimer = null,
    onReady = null;
  let settings = { mute: false, deaf: false };
  let voice = freshVoice();
  const pending = new Map(); // nonce → { resolve, reject, timer }

  function freshVoice() {
    return { channelId: '', guildId: '', name: '', members: new Map(), speaking: new Set() };
  }

  // ---------- Storing encrypted ----------
  const canSeal = () => !!(safe && safe.isEncryptionAvailable());
  const seal = s => safe.encryptString(s).toString('base64');
  const unseal = s => safe.decryptString(Buffer.from(s, 'base64'));
  function writeJson(file, obj) {
    try {
      fs.writeFileSync(file, JSON.stringify(obj));
      return true;
    } catch (e) {
      return false;
    }
  }
  function saveConfig() {
    if (!canSeal()) return false; // nothing on disk without encryption (the secret stays in memory)
    return writeJson(cfgFile(), { v: 1, clientId: cfg.clientId, secret: seal(cfg.secret) });
  }
  function saveToken() {
    if (!canSeal() || !tok) return false;
    return writeJson(authFile(), { v: 1, t: seal(JSON.stringify(tok)) });
  }
  function load() {
    try {
      const j = JSON.parse(fs.readFileSync(cfgFile(), 'utf8'));
      cfg = { clientId: String(j.clientId || ''), secret: unseal(j.secret) };
    } catch (e) {
      /* not set up*/
    }
    try {
      tok = JSON.parse(unseal(JSON.parse(fs.readFileSync(authFile(), 'utf8')).t));
    } catch (e) {
      tok = null;
    }
  }
  function dropToken() {
    tok = null;
    try {
      fs.unlinkSync(authFile());
    } catch (e) {
      /* was not there*/
    }
  }

  // ---------- State for the UI (never contains the secret or token) ----------
  function publicState() {
    return {
      status,
      error,
      configured: !!(cfg.clientId && cfg.secret),
      authorized: !!tok,
      secure: canSeal(),
      user: user ? { id: user.id, name: user.name, avatar: user.avatar } : null,
      mute: settings.mute,
      deaf: settings.deaf,
      channel: voice.channelId ? { id: voice.channelId, guildId: voice.guildId, name: voice.name } : null,
      members: [...voice.members.values()].map(m =>
        Object.assign({}, m, { speaking: voice.speaking.has(m.id), self: !!user && m.id === user.id })
      )
    };
  }
  function announce() {
    if (!throttle) {
      emit('discord-voice-state', publicState());
      return;
    }
    if (announceTimer) return; // bundle many quick events (talking) into one report
    announceTimer = setTimeout(() => {
      announceTimer = null;
      emit('discord-voice-state', publicState());
    }, throttle);
  }

  // ---------- Requests and events ----------
  function send(op, data) {
    if (sock) sock.write(encodeFrame(op, data));
  }
  function request(cmd, args, o) {
    o = o || {};
    return new Promise((resolve, reject) => {
      if (!sock) return reject(new Error('Not connected to Discord'));
      const nonce = crypto.randomUUID();
      const timer = setTimeout(() => {
        pending.delete(nonce);
        reject(new Error('Discord did not answer in time'));
      }, o.timeout || 10000);
      pending.set(nonce, { resolve, reject, timer });
      const frame = { cmd, args: args || {}, nonce };
      if (o.evt) frame.evt = o.evt;
      send(OP.FRAME, frame);
    });
  }
  const subscribe = (evt, args) => request('SUBSCRIBE', args, { evt });
  const unsubscribe = (evt, args) => request('UNSUBSCRIBE', args, { evt }).catch(() => {});

  function onFrame(f) {
    const d = f.data;
    if (f.op === OP.PING) {
      send(OP.PONG, d);
      return;
    }
    if (f.op === OP.CLOSE) {
      teardown((d && d.message) || 'Discord closed the connection', d && d.code);
      return;
    }
    if (f.op !== OP.FRAME || !d) return;
    if (d.nonce && pending.has(d.nonce)) {
      const p = pending.get(d.nonce);
      pending.delete(d.nonce);
      clearTimeout(p.timer);
      if (d.evt === 'ERROR')
        p.reject(Object.assign(new Error((d.data && d.data.message) || 'Discord refused the request'), { code: d.data && d.data.code }));
      else p.resolve(d.data);
      return;
    }
    if (d.cmd === 'DISPATCH') onEvent(d.evt, d.data || {});
  }

  function memberOf(e) {
    const u = e.user || {},
      vs = e.voice_state || {};
    return {
      id: String(u.id),
      name: e.nick || u.global_name || u.username || 'Unknown',
      avatar: avatarUrl(u.id, u.avatar),
      volume: typeof e.volume === 'number' ? Math.round(e.volume) : 100,
      muted: !!e.mute, // muted locally by me
      mute: !!(vs.mute || vs.self_mute), // microphone off (self or by the server)
      deaf: !!(vs.deaf || vs.self_deaf)
    };
  }

  const VOICE_EVENTS = ['VOICE_STATE_CREATE', 'VOICE_STATE_UPDATE', 'VOICE_STATE_DELETE', 'SPEAKING_START', 'SPEAKING_STOP'];
  async function applyChannel(ch) {
    if (voice.channelId) for (const evt of VOICE_EVENTS) unsubscribe(evt, { channel_id: voice.channelId });
    voice = freshVoice();
    if (ch && ch.id) {
      voice.channelId = String(ch.id);
      voice.guildId = String(ch.guild_id || '');
      voice.name = ch.name || '';
      for (const e of ch.voice_states || []) {
        const m = memberOf(e);
        voice.members.set(m.id, m);
      }
      for (const evt of VOICE_EVENTS) await subscribe(evt, { channel_id: voice.channelId });
    }
    announce();
  }
  async function loadChannel() {
    await applyChannel(await request('GET_SELECTED_VOICE_CHANNEL'));
  }

  function onEvent(evt, d) {
    if (evt === 'READY') {
      if (onReady) onReady(d);
      return;
    }
    if (evt === 'VOICE_CHANNEL_SELECT') {
      (d.channel_id ? loadChannel() : applyChannel(null)).catch(e => log('discord channel', String((e && e.message) || e)));
      return;
    }
    if (evt === 'VOICE_STATE_CREATE' || evt === 'VOICE_STATE_UPDATE') {
      const m = memberOf(d);
      voice.members.set(m.id, Object.assign(voice.members.get(m.id) || {}, m));
    } else if (evt === 'VOICE_STATE_DELETE') {
      const id = String(d.user && d.user.id);
      voice.members.delete(id);
      voice.speaking.delete(id);
    } else if (evt === 'SPEAKING_START') voice.speaking.add(String(d.user_id));
    else if (evt === 'SPEAKING_STOP') voice.speaking.delete(String(d.user_id));
    else if (evt === 'VOICE_SETTINGS_UPDATE') {
      settings = { mute: !!d.mute, deaf: !!d.deaf };
    } else return;
    announce();
  }

  // ---------- Connecting and signing in ----------
  async function openSocket() {
    for (const p of socketPaths()) {
      try {
        return await open(p);
      } catch (e) {
        /* next address*/
      }
    }
    throw new Error('Discord is not running (start the Discord app first)');
  }
  function handshake() {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => {
        onReady = null;
        reject(new Error('Discord did not answer the handshake'));
      }, 8000);
      onReady = () => {
        clearTimeout(t);
        onReady = null;
        resolve();
      };
      pending.set('handshake', {
        resolve: () => {},
        reject: e => {
          clearTimeout(t);
          onReady = null;
          reject(e);
        },
        timer: t
      });
      send(OP.HANDSHAKE, { v: 1, client_id: cfg.clientId });
    });
  }
  async function exchange(params) {
    const body = new URLSearchParams(Object.assign({ client_id: cfg.clientId, client_secret: cfg.secret, redirect_uri: REDIRECT }, params));
    const res = await http(API + '/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body
    });
    if (!res.ok) {
      const e = new Error('Discord login failed (' + res.status + '). Check the client ID, the secret and the redirect ' + REDIRECT);
      if (res.status === 400 || res.status === 401) e.fatal = true;
      throw e;
    }
    const j = await res.json();
    if (!j.access_token) throw fatal('Discord login failed (no token)');
    return {
      access_token: j.access_token,
      refresh_token: j.refresh_token || '',
      expires_at: Date.now() + (Number(j.expires_in) || 3600) * 1000
    };
  }
  async function authenticate() {
    if (tok && tok.expires_at - Date.now() < 60000 && tok.refresh_token) {
      try {
        tok = await exchange({ grant_type: 'refresh_token', refresh_token: tok.refresh_token });
        saveToken();
      } catch (e) {
        if (e.fatal) dropToken();
        else throw e;
      }
    }
    if (tok) {
      try {
        const a = await request('AUTHENTICATE', { access_token: tok.access_token });
        user = a.user;
        return;
      } catch (e) {
        dropToken();
      } // token rejected: sign in again
    }
    status = 'authorizing';
    announce(); // Discord now shows a confirmation dialog in the client
    let r;
    try {
      r = await request('AUTHORIZE', { client_id: cfg.clientId, scopes: SCOPES }, { timeout: 120000 });
    } catch (e) {
      throw Object.assign(new Error(e.message), { fatal: e.message !== 'Discord did not answer in time', code: e.code });
    }
    tok = await exchange({ grant_type: 'authorization_code', code: r.code });
    saveToken();
    const a = await request('AUTHENTICATE', { access_token: tok.access_token });
    user = a.user;
  }
  async function sync() {
    const s = await request('GET_VOICE_SETTINGS');
    settings = { mute: !!s.mute, deaf: !!s.deaf };
    await subscribe('VOICE_SETTINGS_UPDATE');
    await subscribe('VOICE_CHANNEL_SELECT');
    await loadChannel();
  }
  const normUser = u => u && { id: String(u.id), name: u.global_name || u.username || 'You', avatar: avatarUrl(u.id, u.avatar) };

  function teardown(msg, code) {
    const s = sock;
    sock = null;
    reader = null;
    if (s) {
      try {
        s.removeAllListeners();
        s.on('error', () => {});
        s.destroy();
      } catch (e) {
        /* already closed*/
      }
    }
    const wasReady = status === 'ready';
    for (const [, p] of pending) {
      clearTimeout(p.timer);
      p.reject(new Error(msg || 'Disconnected from Discord'));
    }
    pending.clear();
    onReady = null;
    whereCache = null;
    status = 'off';
    error = msg || '';
    user = null;
    voice = freshVoice();
    settings = { mute: false, deaf: false };
    announce();
    // After a connection loss (Discord quit) keep trying quietly. A close code from 4000 on is an application error: do not retry.
    if (want && wasReady && !(code >= 4000)) scheduleRetry();
  }
  function scheduleRetry() {
    clearTimeout(retryTimer);
    if (!want) return;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      connect().catch(e => {
        if (!e.fatal) scheduleRetry();
        else want = false;
      });
    }, RETRY_MS);
    if (retryTimer.unref) retryTimer.unref();
  }

  async function connect() {
    if (status === 'ready') return publicState();
    if (connecting) return connecting;
    if (!cfg.clientId || !cfg.secret) throw fatal('Discord is not set up yet (client ID and secret needed)');
    want = true;
    connecting = (async () => {
      status = 'connecting';
      error = '';
      announce();
      try {
        sock = await openSocket();
        reader = new FrameReader();
        const mine = sock;
        sock.on('data', chunk => {
          if (sock !== mine) return;
          try {
            for (const f of reader.push(chunk)) onFrame(f);
          } catch (e) {
            teardown(String((e && e.message) || e));
          }
        });
        sock.on('close', () => {
          if (sock === mine) teardown('Discord closed the connection');
        });
        sock.on('error', () => {
          if (sock === mine) teardown('Lost the connection to Discord');
        });
        await handshake();
        pending.delete('handshake');
        await authenticate();
        user = normUser(user);
        await sync();
        status = 'ready';
        error = '';
        log('discord connected', user && user.name);
        announce();
        return publicState();
      } catch (e) {
        pending.delete('handshake');
        teardown(String((e && e.message) || e));
        if (e.fatal) want = false;
        throw e;
      } finally {
        connecting = null;
      }
    })();
    return connecting;
  }

  function disconnect() {
    want = false;
    clearTimeout(retryTimer);
    retryTimer = null;
    if (sock) teardown('');
    return publicState();
  }
  function forget() {
    disconnect();
    dropToken();
    cfg = { clientId: '', secret: '' };
    try {
      fs.unlinkSync(cfgFile());
    } catch (e) {
      /* was not there*/
    }
    announce();
    return publicState();
  }
  function configure(a) {
    const id = String((a && a.clientId) || '').trim(),
      secret = String((a && a.clientSecret) || '').trim();
    if (!/^\d{15,25}$/.test(id)) throw fatal('That does not look like a Discord client ID (it is a long number)');
    if (secret.length < 16) throw fatal('That does not look like a Discord client secret');
    if (id !== cfg.clientId || secret !== cfg.secret) {
      disconnect();
      dropToken();
    }
    cfg = { clientId: id, secret };
    saveConfig();
    announce();
    return publicState();
  }
  // Connect quietly at start, but only if it was confirmed once already (no unexpected dialog in Discord)
  function start() {
    load();
    if (cfg.clientId && cfg.secret && tok)
      connect().catch(e => {
        log('discord start', String((e && e.message) || e));
        if (!e.fatal) scheduleRetry();
      });
  }
  function shutdown() {
    disconnect();
  }

  // ---------- Commands ----------
  function ready() {
    if (status !== 'ready') throw new Error('Discord is not connected');
  }
  const cleanId = id => {
    id = String(id || '');
    if (!/^\d{15,25}$/.test(id)) throw new Error('Unknown Discord id');
    return id;
  };

  async function guilds() {
    ready();
    const r = await request('GET_GUILDS');
    return (r.guilds || []).map(g => ({ id: String(g.id), name: g.name }));
  }
  // Runs fn for all entries, at most n at a time (Discord should not be flooded with requests)
  async function pool(items, n, fn) {
    let next = 0;
    const worker = async () => {
      while (next < items.length) {
        const i = next++;
        await fn(items[i], i);
      }
    };
    await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  }
  const person = m => ({ id: m.id, name: m.name, avatar: m.avatar, mute: m.mute, deaf: m.deaf });
  // Voice channels of a server with the people currently in them (GET_CHANNEL returns the voice_states of the channel)
  async function voiceChannelsOf(guildId) {
    const r = await request('GET_CHANNELS', { guild_id: cleanId(guildId) });
    const vc = (r.channels || []).filter(c => c.type === 2 || c.type === 13).slice(0, 50); // 2 = voice, 13 = stage
    const out = vc.map(c => ({ id: String(c.id), name: c.name, members: [] }));
    await pool(out, 6, async c => {
      try {
        const d = await request('GET_CHANNEL', { channel_id: c.id });
        c.members = (d.voice_states || []).map(memberOf).map(person);
      } catch (e) {
        /* channel not readable: show without members*/
      }
    });
    return out;
  }
  async function channels(guildId) {
    ready();
    return voiceChannelsOf(guildId);
  }
  // ---------- Link Steam friend ↔ Discord person ----------
  // Discord provides no friend list over Local RPC. So you link a Steam friend once by hand with the person
  // who is currently in voice (see where()). After that the friend list shows where they are. Not secret: plain text file.
  let links = null; // { steamId: discordId }
  let whereCache = null;
  function loadLinks() {
    if (links) return links;
    links = {};
    try {
      const j = JSON.parse(fs.readFileSync(linksFile(), 'utf8'));
      for (const [k, v] of Object.entries(j.links || {})) if (/^\d{15,20}$/.test(k) && /^\d{15,25}$/.test(String(v))) links[k] = String(v);
    } catch (e) {
      /* none yet*/
    }
    return links;
  }
  function saveLinks() {
    writeJson(linksFile(), { v: 1, links });
    whereCache = null;
  }
  function link(steamId, discordId) {
    steamId = String(steamId || '');
    discordId = String(discordId || '');
    if (!/^\d{15,20}$/.test(steamId)) throw new Error('Unknown Steam friend');
    if (!/^\d{15,25}$/.test(discordId)) throw new Error('Unknown Discord person');
    loadLinks();
    for (const k of Object.keys(links)) if (links[k] === discordId) delete links[k]; // a person belongs to exactly one friend
    links[steamId] = discordId;
    saveLinks();
    return Object.assign({}, links);
  }
  function unlink(steamId) {
    loadLinks();
    delete links[String(steamId || '')];
    saveLinks();
    return Object.assign({}, links);
  }
  // Where are the people in voice? people: discordId → { id, name, avatar, guildId, guildName, channelId, channelName, self }.
  // Without links (and without force) nothing is queried: the friend list then costs no Discord requests.
  async function where(force) {
    loadLinks();
    const l = Object.assign({}, links);
    if (status !== 'ready') return { ready: false, people: {}, links: l };
    if (!force && !Object.keys(l).length) return { ready: true, people: {}, links: l };
    if (!force && whereCache && Date.now() - whereCache.at < 20000) return { ready: true, people: whereCache.people, links: l };
    const people = {};
    for (const g of await overview()) {
      for (const c of g.channels) {
        for (const m of c.members)
          people[m.id] = {
            id: m.id,
            name: m.name,
            avatar: m.avatar,
            guildId: g.id,
            guildName: g.name,
            channelId: c.id,
            channelName: c.name,
            self: !!user && m.id === user.id
          };
      }
    }
    whereCache = { at: Date.now(), people };
    return { ready: true, people, links: l };
  }

  // Who is on which server in which channel? Only servers with people in voice; order as in guilds().
  let overviewRun = null;
  function overview() {
    ready();
    if (overviewRun) return overviewRun;
    overviewRun = (async () => {
      const gs = await guilds();
      const found = new Map();
      await pool(gs, 4, async g => {
        try {
          const occ = (await voiceChannelsOf(g.id)).filter(c => c.members.length);
          if (occ.length) found.set(g.id, { id: g.id, name: g.name, channels: occ });
        } catch (e) {
          /* server not readable: skip*/
        }
      });
      return gs.filter(g => found.has(g.id)).map(g => found.get(g.id));
    })().finally(() => {
      overviewRun = null;
    });
    return overviewRun;
  }
  async function joinVoiceChannel(channelId) {
    ready();
    await request('SELECT_VOICE_CHANNEL', { channel_id: cleanId(channelId), force: true }, { timeout: 15000 });
    return publicState(); // the channel comes as the event VOICE_CHANNEL_SELECT
  }
  async function leaveVoiceChannel() {
    ready();
    await request('SELECT_VOICE_CHANNEL', { channel_id: null });
    return publicState();
  }
  async function setSelf(patch) {
    ready();
    const r = await request('SET_VOICE_SETTINGS', patch);
    settings = { mute: !!r.mute, deaf: !!r.deaf };
    announce();
    return publicState();
  }
  const toggleMute = () => setSelf({ mute: !settings.mute });
  const toggleDeafen = () => setSelf({ deaf: !settings.deaf });
  async function setUserVolume(userId, volume) {
    ready();
    const id = cleanId(userId),
      v = Math.max(0, Math.min(200, Math.round(Number(volume))));
    if (!Number.isFinite(v)) throw new Error('Unknown volume');
    await request('SET_USER_VOICE_SETTINGS', { user_id: id, volume: v });
    const m = voice.members.get(id);
    if (m) m.volume = v;
    announce();
    return publicState();
  }
  async function muteUser(userId, on) {
    ready();
    const id = cleanId(userId);
    await request('SET_USER_VOICE_SETTINGS', { user_id: id, mute: !!on });
    const m = voice.members.get(id);
    if (m) m.muted = !!on;
    announce();
    return publicState();
  }

  return {
    start,
    connect,
    disconnect,
    forget,
    configure,
    shutdown,
    state: publicState,
    guilds,
    channels,
    overview,
    where,
    link,
    unlink,
    joinVoiceChannel,
    leaveVoiceChannel,
    toggleMute,
    toggleDeafen,
    setUserVolume,
    muteUser
  };
}

module.exports = { create, encodeFrame, FrameReader, socketPaths, avatarUrl, OP, SCOPES };
