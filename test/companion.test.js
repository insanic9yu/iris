// companion.js: phone remote. Pairing by one-time password and the server's protections
// (runs against a real server started briefly on this machine).
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { create } = require('../main/companion');

let comp = null,
  port = 0,
  skip = false,
  events = [];
const PAGE = '<!doctype html><title>REMOTE-PAGE</title>';

function request({ method = 'GET', url = '/', headers = {}, body, host } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, method, path: url, headers: Object.assign({ Host: host || '127.0.0.1:' + port }, headers) },
      res => {
        let text = '';
        res.on('data', c => {
          text += c;
        });
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
      }
    );
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}
const cmd = (cookie, c, extra = {}) =>
  request({
    method: 'POST',
    url: '/api/cmd',
    headers: Object.assign({ 'Content-Type': 'application/json', Cookie: cookie }, extra.headers),
    body: typeof c === 'string' ? c : JSON.stringify(c),
    host: extra.host
  });

// pairs a new device and returns the cookie ("iris_dev=<ID>")
async function pairDevice() {
  const info = await comp.start(); // every start creates a new one-time password
  const token = new URL(info.url).searchParams.get('pair');
  const r = await request({ url: '/?pair=' + token });
  assert.strictEqual(r.status, 302);
  return { token, cookie: String(r.headers['set-cookie']).split(';')[0], res: r };
}

before(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-comp-'));
  const page = path.join(dir, 'remote.html');
  fs.writeFileSync(page, PAGE);
  events = [];
  comp = create({
    dir,
    page,
    log() {},
    send: (ch, d) => events.push([ch, d]),
    closeGame() {
      events.push(['closeGame']);
    },
    game: () => ({ running: false }),
    settings: () => ({ theme: 0 }),
    discord: {
      state: () => ({ status: 'off' }),
      guilds: async () => [],
      channels: async () => [],
      toggleMute: async () => ({ status: 'ready', mute: true })
    },
    library: async () => ({ installed: [], owned: [], loggedIn: false }),
    install: async () => {}
  });
  try {
    const info = await comp.start();
    port = info.port;
  } catch (e) {
    skip = e.message;
    if (/network/i.test(e.message)) port = 0;
    else throw e;
  }
  // without a network start() reports an error, but the server runs anyway; then the port does not exist: skip tests
});
after(() => {
  if (comp) comp.stop();
});

// Test that is skipped without a network; optionally with options as the second argument
const t = (name, a, b) => {
  const opts = b ? a : {},
    fn = b || a;
  return test(name, opts, async ctx => {
    if (skip) return ctx.skip('no network: ' + skip);
    await fn(ctx);
  });
};

t('without pairing there is only the notice page; interfaces answer 401', async () => {
  const page = await request();
  assert.strictEqual(page.status, 200);
  assert.match(page.text, /Scan the QR/);
  assert.doesNotMatch(page.text, /REMOTE-PAGE/);
  assert.strictEqual((await request({ url: '/api/library' })).status, 401);
  assert.strictEqual((await request({ method: 'POST', url: '/api/cmd', body: '{}' })).status, 401);
});

t('pairing: one-time password gives an HttpOnly cookie and a redirect', async () => {
  const { res, cookie } = await pairDevice();
  assert.strictEqual(res.headers.location, '/');
  assert.match(String(res.headers['set-cookie']), /^iris_dev=[0-9a-f]{48};/);
  assert.match(String(res.headers['set-cookie']), /HttpOnly/);
  assert.match(String(res.headers['set-cookie']), /SameSite=Lax/);
  const page = await request({ headers: { Cookie: cookie } });
  assert.match(page.text, /REMOTE-PAGE/); // paired: real page
});

t('the password is valid only once; a wrong one is rejected', async () => {
  const { token } = await pairDevice();
  assert.strictEqual((await request({ url: '/?pair=' + token })).status, 403); // already used
  assert.strictEqual((await request({ url: '/?pair=wrong' })).status, 403);
  assert.strictEqual((await request({ url: '/?pair=' })).status, 403);
});

t('command "setting" reaches the UI; unknown or broken commands are rejected', async () => {
  const { cookie } = await pairDevice();
  events.length = 0;
  const ok = await cmd(cookie, { t: 'setting', k: 'theme', v: 1 });
  assert.strictEqual(ok.status, 200);
  assert.deepStrictEqual(
    events.find(e => e[0] === 'remote-setting'),
    ['remote-setting', { k: 'theme', v: 1 }]
  );
  assert.strictEqual((await cmd(cookie, { t: 'setting', k: 'dataDir', v: 1 })).status, 400); // key not in the list
  assert.strictEqual((await cmd(cookie, { t: 'setting', k: 'theme', v: 9 })).status, 400); // value outside the choices
  assert.strictEqual((await cmd(cookie, { t: 'act', a: 'a' })).status, 400); // the button remote no longer exists
  assert.strictEqual((await cmd(cookie, { t: 'go', v: 'home' })).status, 400);
  assert.strictEqual((await cmd(cookie, { t: 'unknown' })).status, 400);
  assert.strictEqual((await cmd(cookie, { a: 'a' })).status, 400); // without "t"
  assert.strictEqual((await cmd(cookie, '{broken')).status, 400); // no JSON
  assert.strictEqual((await cmd(cookie, { t: 'install', appid: 'abc' })).status, 400);
  assert.strictEqual((await cmd(cookie, { t: 'text', value: 5 })).status, 400);
});

t('text is cut to 500 characters', async () => {
  const { cookie } = await pairDevice();
  events.length = 0;
  assert.strictEqual((await cmd(cookie, { t: 'text', value: 'x'.repeat(2000) })).status, 200);
  assert.strictEqual(events.find(e => e[0] === 'remote-text')[1].value.length, 500);
});

t('foreign host name (protection against DNS rebinding) is rejected, even with a valid cookie', async () => {
  const { cookie } = await pairDevice();
  assert.strictEqual((await cmd(cookie, { t: 'setting', k: 'theme', v: 1 }, { host: 'evil.example' })).status, 400);
  assert.strictEqual((await request({ headers: { Cookie: cookie }, host: 'evil.example:80' })).status, 400);
  assert.strictEqual((await cmd(cookie, { t: 'setting', k: 'theme', v: 1 }, { host: 'localhost:' + port })).status, 200); // localhost is allowed
});

t('foreign origin (another web page in the browser) is rejected, our own is not', async () => {
  const { cookie } = await pairDevice();
  assert.strictEqual((await cmd(cookie, { t: 'setting', k: 'theme', v: 1 }, { headers: { Origin: 'http://evil.example' } })).status, 403);
  assert.strictEqual(
    (await cmd(cookie, { t: 'setting', k: 'theme', v: 1 }, { headers: { Origin: 'http://127.0.0.1:' + port } })).status,
    200
  );
});

t('a too large request (over 4 KB) is not carried out', async () => {
  const { cookie } = await pairDevice();
  events.length = 0;
  let status = 0;
  try {
    status = (await cmd(cookie, JSON.stringify({ t: 'text', value: 'y'.repeat(6000) }))).status;
  } catch (e) {
    status = -1;
  } // the connection may be dropped
  assert.notStrictEqual(status, 200);
  assert.ok(!events.some(e => e[0] === 'remote-text'));
});

t('the old cookie "irius_dev" of paired phones is still accepted', async () => {
  const { cookie } = await pairDevice();
  const legacy = cookie.replace('iris_dev=', 'irius_dev=');
  assert.strictEqual((await cmd(legacy, { t: 'setting', k: 'theme', v: 1 })).status, 200);
  assert.strictEqual((await cmd('irius_dev=' + 'f'.repeat(48), { t: 'setting', k: 'theme', v: 1 })).status, 401); // unknown value is not
});

t(
  'ending programs: without a name 400, protected programs are refused',
  { skip: process.platform !== 'win32' && 'needs tasklist' },
  async () => {
    const { cookie } = await pairDevice();
    const post = body =>
      request({
        method: 'POST',
        url: '/api/kill',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify(body)
      });
    assert.strictEqual((await post({})).status, 400);
    const r = JSON.parse((await post({ name: 'System' })).text); // "System" is always protected
    assert.strictEqual(r.ok, false);
  }
);

t('"Forget all phones" invalidates existing cookies', async () => {
  const { cookie } = await pairDevice();
  assert.strictEqual((await cmd(cookie, { t: 'setting', k: 'theme', v: 1 })).status, 200);
  comp.forget();
  assert.strictEqual((await cmd(cookie, { t: 'setting', k: 'theme', v: 1 })).status, 401);
});

t('resume: a paired phone reaches the server again after a restart of Iris, without a new password', async () => {
  const http = require('http');
  const get = (port, p, cookie) =>
    new Promise((ok, no) =>
      http
        .get({ host: '127.0.0.1', port, path: p, headers: cookie ? { Cookie: cookie } : {} }, x => {
          let b = '';
          x.on('data', d => (b += d));
          x.on('end', () => ok({ status: x.statusCode, headers: x.headers, b }));
        })
        .on('error', no)
    );
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-resume-'));
  const page = path.join(dir, 'remote.html');
  fs.writeFileSync(page, PAGE);
  const mk = () => create({ dir, page, log() {}, send() {}, library: async () => ({}), install: async () => {} });
  const a = mk();
  assert.strictEqual(await a.resume(), null); // without a paired phone nothing starts
  const info = await a.start();
  const paired = await get(info.port, '/?pair=' + new URL(info.url).searchParams.get('pair'));
  const cookie = String(paired.headers['set-cookie']).split(';')[0];
  a.stop();
  const b = mk(); // "restart": new instance, same folder
  const r = await b.resume();
  assert.ok(r && r.port);
  const res = await get(r.port, '/', cookie);
  b.stop();
  assert.strictEqual(res.status, 200);
  assert.ok(!/Scan the QR/.test(res.b));
});
