// Phone access: small web server on the local network.
// The phone scans the QR code in Iris, opens the page (src/remote.html) and can then quit the running game,
// change settings, control Discord, start/install games and see the PC load. No button remote control.
//  - Pairing: the QR code contains a random password (valid only once and only for 10 minutes).
//    The first device that redeems it gets a permanent cookie; everything else is rejected.
//  - Only requests from paired devices are answered; host and origin checks against foreign web pages.
//  - Phone → Iris: POST /api/cmd (setting, quit game, text, start, install), POST /api/discord
//    Iris → phone: server-sent events on /events (text input state etc.)
const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const sysinfo = require('./sysinfo');

const PORT = 47800;
// Settings the phone may change: key → highest index (values are positions of the choice in Settings)
const SETTINGS = {
  theme: 1,
  accent: 3,
  rxAccent: 3,
  clock: 1,
  boot: 2,
  sound: 1,
  vol: 2,
  music: 4,
  overlay: 1,
  overlayPause: 1,
  pauseAway: 1,
  guideStyle: 2
};
const sha = s => crypto.createHash('sha256').update(String(s)).digest('hex');

function create(deps) {
  let server = null,
    port = 0;
  let pairHash = null,
    pairExp = 0;
  let devices = new Set(); // sha256 of the device IDs
  const clients = new Set(); // open event connections { res, dev }
  let state = { osk: { open: false } };
  let hb = null;

  const file = () => path.join(deps.dir, 'remote-devices.json');
  function load() {
    try {
      devices = new Set(JSON.parse(fs.readFileSync(file(), 'utf8')).devices || []);
    } catch (e) {
      devices = new Set();
    }
  }
  function save() {
    try {
      fs.writeFileSync(file(), JSON.stringify({ devices: [...devices] }));
    } catch (e) {}
  }
  load();

  // ---------- Network ----------
  function lanUrls() {
    const out = [];
    const ifs = os.networkInterfaces();
    for (const name of Object.keys(ifs)) {
      if (/vEthernet|VirtualBox|VMware|WSL|Docker|Hyper-V|Loopback|Tailscale|ZeroTier|vpn/i.test(name)) continue;
      for (const a of ifs[name] || []) {
        if (a.family !== 'IPv4' || a.internal) continue;
        const priv = /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address);
        out.push({ ip: a.address, priv, name });
      }
    }
    out.sort((x, y) => (y.priv ? 1 : 0) - (x.priv ? 1 : 0));
    return out.map(o => `http://${o.ip}:${port}`);
  }

  // ---------- Helpers ----------
  function cookie(req, name) {
    const m = String(req.headers.cookie || '').match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)'));
    return m ? m[1] : '';
  }
  const authed = req => {
    const c = cookie(req, 'iris_dev') || cookie(req, 'irius_dev');
    return !!c && devices.has(sha(c));
  }; // irius_dev: pairings from before the rename
  function hostOk(req) {
    const h = String(req.headers.host || '');
    return /^(\d{1,3}\.){3}\d{1,3}(:\d+)?$/.test(h) || /^localhost(:\d+)?$/.test(h); // refuse names (DNS rebinding)
  }
  function originOk(req) {
    const o = req.headers.origin;
    return !o || o === 'http://' + req.headers.host;
  }
  const json = (res, code, obj) => {
    const b = JSON.stringify(obj);
    res.writeHead(code, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Length': Buffer.byteLength(b)
    });
    res.end(b);
  };
  const text = (res, code, body, type) => {
    res.writeHead(code, { 'Content-Type': (type || 'text/html') + '; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(body);
  };
  function body(req) {
    return new Promise((resolve, reject) => {
      let n = 0;
      const chunks = [];
      req.on('data', c => {
        n += c.length;
        if (n > 4096) {
          reject(new Error('too large'));
          req.destroy();
        } else chunks.push(c);
      });
      req.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
        } catch (e) {
          reject(e);
        }
      });
      req.on('error', reject);
    });
  }
  function status() {
    return { connected: clients.size, devices: devices.size, address: server ? lanUrls()[0] || '' : '' };
  }
  function notify() {
    try {
      deps.send('remote-status', status());
    } catch (e) {}
  }
  // what the phone gets: the text field state and the look of the PC (theme and accent color of Reactor)
  function stateEvent() {
    const s = (deps.settings && deps.settings()) || {};
    return 'event: state\ndata: ' + JSON.stringify(Object.assign({}, state, { look: { theme: s.theme, rxAccent: s.rxAccent } })) + '\n\n';
  }
  function push() {
    const data = stateEvent();
    for (const c of clients) {
      try {
        c.res.write(data);
      } catch (e) {}
    }
  }

  const PAGE_UNPAIRED =
    '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<body style="font:20px system-ui;background:#0b1626;color:#eaf2ff;display:grid;place-items:center;min-height:90vh;text-align:center;padding:24px">' +
    '<div><h2>Iris PhoneLink</h2><p>Scan the QR code in Iris<br>(Settings → PhoneLink) to connect.</p></div>';

  // The "not paired" page in the colors of the theme Reactor, if the PC uses it (theme 0)
  function unpaired() {
    const s = (deps.settings && deps.settings()) || {};
    return s.theme === 0 ? PAGE_UNPAIRED.replace('background:#0b1626;color:#eaf2ff', 'background:#030a02;color:#effbe6') : PAGE_UNPAIRED;
  }

  // ---------- Requests ----------
  async function handle(req, res) {
    if (!hostOk(req)) return text(res, 400, 'Bad host', 'text/plain');
    const u = new URL(req.url, 'http://x');

    // Pairing: redeem the QR password
    if (req.method === 'GET' && u.pathname === '/' && u.searchParams.has('pair')) {
      const t = u.searchParams.get('pair') || '';
      if (pairHash && Date.now() < pairExp && sha(t) === pairHash) {
        const id = crypto.randomBytes(24).toString('hex');
        devices.add(sha(id));
        save();
        pairHash = null; // valid only once
        res.writeHead(302, {
          'Set-Cookie': `iris_dev=${id}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax`,
          Location: '/',
          'Cache-Control': 'no-store'
        });
        res.end();
        notify();
        return;
      }
      return text(res, 403, unpaired().replace('Scan the QR code', 'This code was already used or expired.<br>Open a new QR code'));
    }

    if (!authed(req)) {
      if (req.method === 'GET' && u.pathname === '/') return text(res, 200, unpaired());
      return json(res, 401, { error: 'not paired' });
    }

    if (req.method === 'GET' && u.pathname === '/') {
      try {
        return text(res, 200, fs.readFileSync(deps.page, 'utf8'));
      } catch (e) {
        return text(res, 500, 'Remote page missing', 'text/plain');
      }
    }

    if (req.method === 'GET' && u.pathname === '/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-store',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no'
      });
      res.write('retry: 1500\n\n');
      const c = { res };
      clients.add(c);
      res.write(stateEvent());
      req.on('close', () => {
        clients.delete(c);
        notify();
      });
      notify();
      return;
    }

    if (req.method === 'GET' && u.pathname === '/api/library') {
      try {
        return json(res, 200, await deps.library());
      } catch (e) {
        return json(res, 500, { error: String((e && e.message) || e) });
      }
    }

    // Cover of an installed game (from the PC's cache) and the Iris logo
    if (req.method === 'GET' && u.pathname === '/api/art') {
      const id = u.searchParams.get('id') || '';
      let f = null;
      try {
        f = id.length <= 200 && deps.art ? deps.art(id) : null;
      } catch (e) {}
      const types = {
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.webp': 'image/webp',
        '.gif': 'image/gif',
        '.avif': 'image/avif',
        '.bmp': 'image/bmp'
      };
      const type = f && types[path.extname(f).toLowerCase()];
      if (!type) {
        res.writeHead(404, { 'Cache-Control': 'no-store' });
        return res.end();
      }
      try {
        const b = fs.readFileSync(f);
        res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'private, max-age=600', 'Content-Length': b.length });
        return res.end(b);
      } catch (e) {
        res.writeHead(404);
        return res.end();
      }
    }
    if (req.method === 'GET' && u.pathname === '/icon.png' && deps.icon) {
      try {
        const b = fs.readFileSync(deps.icon);
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=86400', 'Content-Length': b.length });
        return res.end(b);
      } catch (e) {
        res.writeHead(404);
        return res.end();
      }
    }

    if (req.method === 'GET' && u.pathname === '/api/game') return json(res, 200, deps.game());
    if (req.method === 'GET' && u.pathname === '/api/settings') return json(res, 200, { settings: deps.settings() });
    if (u.pathname === '/api/discord/channels' && req.method === 'GET') {
      try {
        return json(res, 200, await deps.discord.channels(u.searchParams.get('guild') || ''));
      } catch (e) {
        return json(res, 500, { error: String((e && e.message) || e) });
      }
    }
    if (req.method === 'GET' && u.pathname === '/api/discord') {
      try {
        const st = deps.discord.state();
        const guilds = st.status === 'ready' ? await deps.discord.guilds().catch(() => []) : [];
        return json(res, 200, { state: st, guilds });
      } catch (e) {
        return json(res, 500, { error: String((e && e.message) || e) });
      }
    }
    if (req.method === 'POST' && u.pathname === '/api/discord') {
      if (!originOk(req)) return json(res, 403, { error: 'bad origin' });
      let c;
      try {
        c = await body(req);
      } catch (e) {
        return json(res, 400, { error: 'bad request' });
      }
      try {
        return json(res, 200, { state: await discordCmd(c) });
      } catch (e) {
        return json(res, e && e.bad ? 400 : 500, { error: String((e && e.message) || e) });
      }
    }

    if (req.method === 'GET' && u.pathname === '/api/stats') {
      try {
        return json(res, 200, await sysinfo.stats());
      } catch (e) {
        return json(res, 500, { error: String((e && e.message) || e) });
      }
    }
    if (req.method === 'GET' && u.pathname === '/api/procs') {
      try {
        return json(res, 200, { procs: await sysinfo.procs() });
      } catch (e) {
        return json(res, 500, { error: String((e && e.message) || e) });
      }
    }
    if (req.method === 'POST' && u.pathname === '/api/kill') {
      if (!originOk(req)) return json(res, 403, { error: 'bad origin' });
      let c;
      try {
        c = await body(req);
      } catch (e) {
        return json(res, 400, { error: 'bad request' });
      }
      if (!c || typeof c.name !== 'string') return json(res, 400, { error: 'bad request' });
      try {
        const r = await sysinfo.kill(c.name);
        if (deps.log) deps.log('remote kill', c.name, JSON.stringify(r));
        return json(res, 200, r);
      } catch (e) {
        return json(res, 500, { ok: false, error: String((e && e.message) || e) });
      }
    }

    if (req.method === 'POST' && u.pathname === '/api/cmd') {
      if (!originOk(req)) return json(res, 403, { error: 'bad origin' });
      let c;
      try {
        c = await body(req);
      } catch (e) {
        return json(res, 400, { error: 'bad request' });
      }
      const ok = command(c);
      return json(res, ok ? 200 : 400, { ok });
    }

    return json(res, 404, { error: 'not found' });
  }

  // Control Discord: microphone, sound, join/leave a channel, volume and mute of single people
  async function discordCmd(c) {
    const D = deps.discord,
      bad = m => Object.assign(new Error(m), { bad: true });
    if (!c || typeof c.cmd !== 'string') throw bad('bad request');
    const id = v => {
      if (typeof v !== 'string' || !/^\d{1,25}$/.test(v)) throw bad('bad id');
      return v;
    };
    switch (c.cmd) {
      case 'connect':
        await D.connect();
        return D.state();
      case 'mute':
        return D.toggleMute();
      case 'deafen':
        return D.toggleDeafen();
      case 'join':
        return D.joinVoiceChannel(id(c.channelId));
      case 'leave':
        return D.leaveVoiceChannel();
      case 'volume':
        return D.setUserVolume(id(c.userId), c.volume);
      case 'usermute':
        return D.muteUser(id(c.userId), !!c.on);
    }
    throw bad('unknown command');
  }

  function command(c) {
    if (!c || typeof c.t !== 'string') return false;
    switch (c.t) {
      case 'setting': {
        if (!Object.prototype.hasOwnProperty.call(SETTINGS, c.k)) return false;
        if (!Number.isInteger(c.v) || c.v < 0 || c.v > SETTINGS[c.k]) return false;
        deps.send('remote-setting', { k: c.k, v: c.v });
        return true;
      }
      case 'closegame':
        Promise.resolve(deps.closeGame()).catch(() => {});
        return true;
      case 'launch':
        if (typeof c.id !== 'string' || c.id.length > 200) return false;
        deps.send('remote-launch', c.id);
        return true;
      case 'install': {
        const id = parseInt(c.appid, 10);
        if (!id || id < 1) return false;
        deps.install(id);
        return true;
      }
      case 'text':
        if (typeof c.value !== 'string') return false;
        deps.send('remote-text', { value: c.value.slice(0, 500) });
        return true;
      case 'textdone':
        deps.send('remote-text-done', { ok: c.ok !== false });
        return true;
    }
    return false;
  }

  // ---------- Start / stop ----------
  function listen(p) {
    return new Promise((resolve, reject) => {
      const s = http.createServer((req, res) => {
        handle(req, res).catch(() => {
          try {
            json(res, 500, { error: 'server error' });
          } catch (e) {}
        });
      });
      s.once('error', reject);
      s.listen(p, '0.0.0.0', () => {
        s.removeListener('error', reject);
        resolve(s);
      });
    });
  }
  async function serve() {
    if (server) return;
    try {
      server = await listen(PORT);
    } catch (e) {
      server = await listen(0);
    } // port taken → take any free one
    port = server.address().port;
    server.on('error', () => {});
    hb = setInterval(() => {
      for (const c of clients) {
        try {
          c.res.write(': hb\n\n');
        } catch (e) {}
      }
    }, 20000);
  }
  // When Iris starts: if phones are already paired, the server runs right away (without a new password) so they can reconnect with the address
  async function resume() {
    if (!devices.size) return null;
    await serve();
    return { port, urls: lanUrls().slice(0, 3) };
  }
  async function start() {
    await serve();
    const t = crypto.randomBytes(16).toString('hex');
    pairHash = sha(t);
    pairExp = Date.now() + 10 * 60e3;
    const urls = lanUrls().map(u => u + '/?pair=' + t);
    if (!urls.length) throw new Error('No network connection found');
    return Object.assign({ url: urls[0], urls: urls.slice(0, 3), port }, status());
  }
  function stop() {
    if (hb) {
      clearInterval(hb);
      hb = null;
    }
    sysinfo.stopCpu();
    for (const c of clients) {
      try {
        c.res.end();
      } catch (e) {}
    }
    clients.clear();
    if (server) {
      try {
        server.close();
      } catch (e) {}
      server = null;
    }
  }
  function forget() {
    devices.clear();
    save();
    for (const c of clients) {
      try {
        c.res.end();
      } catch (e) {}
    }
    clients.clear();
    notify();
    return status();
  }
  function setOsk(o) {
    state = Object.assign({}, state, { osk: o && o.open ? o : { open: false } });
    push();
  }

  return { start, resume, stop, forget, setOsk, status, refresh: push };
}

module.exports = { create };
