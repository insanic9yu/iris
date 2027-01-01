const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const D = require('../main/modules/discord/discord');

const ID = '123456789012345678',
  SECRET = 'abcdefghijklmnopqrstuvwxyz012345';
const ME = { id: '100100000000000001', username: 'sam', avatar: 'abc' };
const OTHER = { id: '100200000000000002', username: 'friend', global_name: 'Friend', avatar: null };

const fakeSafe = {
  isEncryptionAvailable: () => true,
  encryptString: s => Buffer.from('enc:' + s),
  decryptString: b => String(b).replace(/^enc:/, '')
};

// Fake Discord client: answers commands from "handlers" and can send events
function fakeDiscord(handlers) {
  const log = []; // all requests of the program
  const sockets = [];
  const connect = async p => {
    if (!handlers) throw new Error('ENOENT ' + p);
    const s = new EventEmitter();
    const reader = new D.FrameReader();
    s.destroyed = false;
    s.write = buf => {
      for (const f of reader.push(buf)) {
        if (f.op === D.OP.HANDSHAKE) {
          log.push({ cmd: 'HANDSHAKE', args: f.data });
          setImmediate(() => s.emit('data', D.encodeFrame(D.OP.FRAME, { cmd: 'DISPATCH', evt: 'READY', data: { v: 1 } })));
        } else if (f.op === D.OP.FRAME) {
          const { cmd, args, nonce, evt } = f.data;
          log.push({ cmd, args, evt });
          const h = handlers[cmd];
          const out = h ? h(args || {}, evt) : {};
          setImmediate(() =>
            s.emit(
              'data',
              D.encodeFrame(
                D.OP.FRAME,
                out && out.__error
                  ? { cmd, evt: 'ERROR', data: { code: out.code || 4000, message: out.__error }, nonce }
                  : { cmd, evt: evt || null, data: out, nonce }
              )
            )
          );
        }
      }
    };
    s.destroy = () => {
      s.destroyed = true;
    };
    s.dispatch = (evt, data) => s.emit('data', D.encodeFrame(D.OP.FRAME, { cmd: 'DISPATCH', evt, data }));
    sockets.push(s);
    return s;
  };
  return { connect, log, sockets, last: () => sockets[sockets.length - 1], sent: cmd => log.filter(l => l.cmd === cmd) };
}

const okFetch = calls => async (url, init) => {
  calls.push({ url, body: String(init.body) });
  return { ok: true, status: 200, json: async () => ({ access_token: 'AT', refresh_token: 'RT', expires_in: 3600 }) };
};

const CHANNEL = {
  id: '500100000000000001',
  name: 'General',
  guild_id: '900100000000000001',
  voice_states: [
    { user: ME, nick: null, voice_state: { self_mute: false }, volume: 100, mute: false },
    { user: OTHER, nick: 'Fri', voice_state: { self_mute: true }, volume: 80, mute: false }
  ]
};
function normalHandlers(extra) {
  return Object.assign(
    {
      AUTHORIZE: () => ({ code: 'CODE' }),
      AUTHENTICATE: () => ({ user: ME }),
      GET_VOICE_SETTINGS: () => ({ mute: false, deaf: false }),
      SUBSCRIBE: () => ({}),
      UNSUBSCRIBE: () => ({}),
      GET_SELECTED_VOICE_CHANNEL: () => CHANNEL,
      SET_VOICE_SETTINGS: a => ({ mute: !!a.mute, deaf: !!a.deaf }),
      SET_USER_VOICE_SETTINGS: () => ({}),
      SELECT_VOICE_CHANNEL: () => ({}),
      GET_GUILDS: () => ({
        guilds: [
          { id: '900100000000000001', name: 'Home' },
          { id: '900200000000000002', name: 'Empty' }
        ]
      }),
      GET_CHANNEL: a => ({ id: a.channel_id, voice_states: a.channel_id === '500100000000000001' ? CHANNEL.voice_states : [] }),
      GET_CHANNELS: a =>
        a.guild_id === '900200000000000002'
          ? { channels: [{ id: '500400000000000004', name: 'Empty channel', type: 2 }] }
          : {
              channels: [
                { id: '500100000000000001', name: 'General', type: 2 },
                { id: '500200000000000002', name: 'chat', type: 0 },
                { id: '500300000000000003', name: 'Stage', type: 13 }
              ]
            }
    },
    extra
  );
}
function make(handlers, o) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-dc-'));
  const fd = fakeDiscord(handlers);
  const events = [],
    fetches = [];
  const d = D.create(
    Object.assign(
      {
        dir: () => dir,
        safeStorage: fakeSafe,
        emit: (c, p) => events.push([c, p]),
        connect: fd.connect,
        fetch: okFetch(fetches),
        throttle: 0
      },
      o
    )
  );
  return { d, fd, dir, events, fetches };
}
const setup = d => d.configure({ clientId: ID, clientSecret: SECRET });
const tick = () => new Promise(r => setImmediate(r));

test('frames: encoding, assembling from parts, several frames, too large length', () => {
  const a = D.encodeFrame(D.OP.FRAME, { cmd: 'X' }),
    b = D.encodeFrame(D.OP.PING, { n: 1 });
  const r = new D.FrameReader();
  assert.deepStrictEqual(r.push(a.subarray(0, 5)), []);
  assert.deepStrictEqual(r.push(Buffer.concat([a.subarray(5), b])), [
    { op: 1, data: { cmd: 'X' } },
    { op: 3, data: { n: 1 } }
  ]);
  const bad = Buffer.alloc(8);
  bad.writeUInt32LE(1, 0);
  bad.writeUInt32LE(5 * 1024 * 1024, 4);
  assert.throws(() => new D.FrameReader().push(bad), /oversized/);
  const junk = Buffer.concat([Buffer.from([1, 0, 0, 0, 3, 0, 0, 0]), Buffer.from('{x}')]);
  assert.deepStrictEqual(new D.FrameReader().push(junk), [{ op: 1, data: null }]);
});

test('socket addresses: Windows pipe, Linux with XDG and Flatpak', () => {
  const w = D.socketPaths('win32', {});
  assert.strictEqual(w.length, 10);
  assert.strictEqual(w[0], '\\\\?\\pipe\\discord-ipc-0');
  const l = D.socketPaths('linux', { XDG_RUNTIME_DIR: '/run/user/1000' });
  assert.ok(l.includes(path.join('/run/user/1000', 'discord-ipc-0')));
  assert.ok(l.includes(path.join('/run/user/1000', 'app', 'com.discordapp.Discord', 'discord-ipc-3')));
});

test('avatar: own or default image', () => {
  assert.strictEqual(D.avatarUrl('5', 'h'), 'https://cdn.discordapp.com/avatars/5/h.png?size=64');
  assert.match(D.avatarUrl('100200000000000002', null), /embed\/avatars\/[0-5]\.png$/);
  assert.match(D.avatarUrl('broken', null), /embed\/avatars\/0\.png$/);
});

test('configure checks input; the state never contains the secret', () => {
  const { d } = make(normalHandlers());
  assert.throws(() => d.configure({ clientId: 'abc', clientSecret: SECRET }), /client ID/);
  assert.throws(() => d.configure({ clientId: ID, clientSecret: 'short' }), /client secret/);
  const s = setup(d);
  assert.strictEqual(s.configured, true);
  assert.ok(!JSON.stringify(s).includes(SECRET));
});

test('connect without setup: permanent error (fatal)', async () => {
  const { d } = make(normalHandlers());
  await assert.rejects(d.connect(), e => e.fatal === true && /not set up/.test(e.message));
});

test('Discord not running: readable error, not fatal, state "off"', async () => {
  const { d } = make(null);
  setup(d);
  await assert.rejects(d.connect(), e => !e.fatal && /not running/.test(e.message));
  assert.strictEqual(d.state().status, 'off');
  d.shutdown();
});

test('first sign-in: handshake, AUTHORIZE, fetch token, AUTHENTICATE, read state; token stored encrypted', async () => {
  const { d, fd, fetches, dir } = make(normalHandlers());
  setup(d);
  const s = await d.connect();
  assert.strictEqual(s.status, 'ready');
  assert.deepStrictEqual(fd.sent('HANDSHAKE')[0].args, { v: 1, client_id: ID });
  assert.deepStrictEqual(fd.sent('AUTHORIZE')[0].args.scopes, ['rpc', 'rpc.voice.read', 'rpc.voice.write']);
  assert.match(fetches[0].body, /grant_type=authorization_code/);
  assert.match(fetches[0].body, /code=CODE/);
  assert.strictEqual(fd.sent('AUTHENTICATE')[0].args.access_token, 'AT');
  assert.strictEqual(s.user.name, 'sam');
  assert.strictEqual(s.channel.name, 'General');
  const files = fs.readdirSync(dir);
  assert.deepStrictEqual(files.sort(), ['discord-auth.json', 'discord.json']);
  for (const f of files)
    assert.ok(!fs.readFileSync(path.join(dir, f), 'utf8').includes(SECRET) && !fs.readFileSync(path.join(dir, f), 'utf8').includes('"AT"'));
  d.shutdown();
});

test('stored token: no AUTHORIZE; an expired token is renewed', async () => {
  const a = make(normalHandlers());
  setup(a.d);
  await a.d.connect();
  a.d.shutdown();
  // new program, same data folder: the token is loaded
  const fd = fakeDiscord(normalHandlers());
  const fetches = [];
  const d2 = D.create({ dir: () => a.dir, safeStorage: fakeSafe, emit() {}, connect: fd.connect, fetch: okFetch(fetches), throttle: 0 });
  d2.start();
  await tick();
  await tick();
  await tick();
  await tick();
  await d2.connect();
  assert.strictEqual(fd.sent('AUTHORIZE').length, 0);
  assert.strictEqual(fd.sent('AUTHENTICATE')[0].args.access_token, 'AT');
  d2.shutdown();
  // expired → refresh_token
  const authPath = path.join(a.dir, 'discord-auth.json');
  const sealed = JSON.parse(fs.readFileSync(authPath, 'utf8'));
  const tok = JSON.parse(fakeSafe.decryptString(Buffer.from(sealed.t, 'base64')));
  tok.expires_at = Date.now() - 1000;
  fs.writeFileSync(authPath, JSON.stringify({ v: 1, t: fakeSafe.encryptString(JSON.stringify(tok)).toString('base64') }));
  const fd3 = fakeDiscord(normalHandlers()),
    f3 = [];
  const d3 = D.create({ dir: () => a.dir, safeStorage: fakeSafe, emit() {}, connect: fd3.connect, fetch: okFetch(f3), throttle: 0 });
  d3.start();
  await new Promise(r => setTimeout(r, 30));
  assert.match(f3[0].body, /grant_type=refresh_token/);
  assert.match(f3[0].body, /refresh_token=RT/);
  assert.strictEqual(fd3.sent('AUTHORIZE').length, 0);
  d3.shutdown();
});

test('sign-in declined (AUTHORIZE error) is fatal; token exchange 401 too', async () => {
  const a = make(normalHandlers({ AUTHORIZE: () => ({ __error: 'User cancelled', code: 5000 }) }));
  setup(a.d);
  await assert.rejects(a.d.connect(), e => e.fatal === true && /cancelled/.test(e.message));
  assert.strictEqual(a.d.state().status, 'off');
  const b = make(normalHandlers(), { fetch: async () => ({ ok: false, status: 401 }) });
  setup(b.d);
  await assert.rejects(b.d.connect(), e => e.fatal === true && /login failed \(401\)/.test(e.message));
});

test('voice state: members, talking, joining, leaving, channel switch', async () => {
  const { d, fd, events } = make(normalHandlers());
  setup(d);
  const s = await d.connect();
  assert.deepStrictEqual(
    s.members.map(m => [m.name, m.mute, m.volume, m.self]),
    [
      ['sam', false, 100, true],
      ['Fri', true, 80, false]
    ]
  );
  assert.strictEqual(fd.sent('SUBSCRIBE').filter(x => x.args.channel_id === '500100000000000001').length, 5);
  const sock = fd.last();
  sock.dispatch('SPEAKING_START', { user_id: '100200000000000002', channel_id: '500100000000000001' });
  assert.strictEqual(d.state().members.find(m => m.id === '100200000000000002').speaking, true);
  sock.dispatch('SPEAKING_STOP', { user_id: '100200000000000002', channel_id: '500100000000000001' });
  assert.strictEqual(d.state().members.find(m => m.id === '100200000000000002').speaking, false);
  sock.dispatch('VOICE_STATE_CREATE', { user: { id: '100300000000000003', username: 'new' }, voice_state: {}, volume: 100 });
  assert.strictEqual(d.state().members.length, 3);
  sock.dispatch('VOICE_STATE_UPDATE', { user: OTHER, nick: 'Fri', voice_state: { self_deaf: true }, volume: 50 });
  const f = d.state().members.find(m => m.id === '100200000000000002');
  assert.strictEqual(f.deaf, true);
  assert.strictEqual(f.volume, 50);
  sock.dispatch('VOICE_STATE_DELETE', { user: { id: '100300000000000003' } });
  assert.strictEqual(d.state().members.length, 2);
  // Leave the channel
  sock.dispatch('VOICE_CHANNEL_SELECT', { channel_id: null });
  await tick();
  assert.strictEqual(d.state().channel, null);
  assert.strictEqual(d.state().members.length, 0);
  assert.strictEqual(fd.sent('UNSUBSCRIBE').length, 5);
  assert.ok(events.length > 5);
  assert.strictEqual(events.at(-1)[0], 'discord-voice-state');
  d.shutdown();
});

test('commands: microphone, sound, join and leave channel, volume, mute user', async () => {
  const { d, fd } = make(normalHandlers());
  setup(d);
  await d.connect();
  let s = await d.toggleMute();
  assert.deepStrictEqual(fd.sent('SET_VOICE_SETTINGS').at(-1).args, { mute: true });
  assert.strictEqual(s.mute, true);
  s = await d.toggleMute();
  assert.deepStrictEqual(fd.sent('SET_VOICE_SETTINGS').at(-1).args, { mute: false });
  assert.strictEqual(s.mute, false);
  s = await d.toggleDeafen();
  assert.deepStrictEqual(fd.sent('SET_VOICE_SETTINGS').at(-1).args, { deaf: true });
  assert.strictEqual(s.deaf, true);
  await d.joinVoiceChannel('500100000000000001');
  assert.deepStrictEqual(fd.sent('SELECT_VOICE_CHANNEL').at(-1).args, { channel_id: '500100000000000001', force: true });
  await d.leaveVoiceChannel();
  assert.deepStrictEqual(fd.sent('SELECT_VOICE_CHANNEL').at(-1).args, { channel_id: null });
  await d.setUserVolume('100200000000000002', 250);
  assert.deepStrictEqual(fd.sent('SET_USER_VOICE_SETTINGS').at(-1).args, { user_id: '100200000000000002', volume: 200 });
  s = await d.setUserVolume('100200000000000002', -5);
  assert.strictEqual(fd.sent('SET_USER_VOICE_SETTINGS').at(-1).args.volume, 0);
  assert.strictEqual(s.members.find(m => m.id === '100200000000000002').volume, 0);
  s = await d.muteUser('100200000000000002', true);
  assert.deepStrictEqual(fd.sent('SET_USER_VOICE_SETTINGS').at(-1).args, { user_id: '100200000000000002', mute: true });
  assert.strictEqual(s.members.find(m => m.id === '100200000000000002').muted, true);
  await assert.rejects(d.joinVoiceChannel('../x'), /Unknown Discord id/);
  d.shutdown();
});

test('list servers and only voice channels', async () => {
  const { d } = make(normalHandlers());
  setup(d);
  await d.connect();
  assert.deepStrictEqual(await d.guilds(), [
    { id: '900100000000000001', name: 'Home' },
    { id: '900200000000000002', name: 'Empty' }
  ]);
  const ch = await d.channels('900100000000000001');
  assert.deepStrictEqual(
    ch.map(c => [c.id, c.name, c.members.length]),
    [
      ['500100000000000001', 'General', 2],
      ['500300000000000003', 'Stage', 0]
    ]
  );
  assert.deepStrictEqual(
    ch[0].members.map(m => [m.id, m.name, m.mute]),
    [
      ['100100000000000001', 'sam', false],
      ['100200000000000002', 'Fri', true]
    ]
  );
  d.shutdown();
});

test('commands without a connection and error answers from Discord', async () => {
  const { d } = make(normalHandlers({ SET_VOICE_SETTINGS: () => ({ __error: 'Missing scope' }) }));
  setup(d);
  await assert.rejects(d.toggleMute(), /not connected/);
  await d.connect();
  await assert.rejects(d.toggleMute(), /Missing scope/);
  assert.strictEqual(d.state().status, 'ready'); // an error in one command does not disconnect
  d.shutdown();
});

test('Discord quits: state "off", requests fail, voice data gone', async () => {
  const { d, fd, events } = make(normalHandlers());
  setup(d);
  await d.connect();
  fd.last().emit('close');
  const s = d.state();
  assert.strictEqual(s.status, 'off');
  assert.strictEqual(s.members.length, 0);
  assert.strictEqual(events.at(-1)[1].status, 'off');
  await assert.rejects(d.toggleMute(), /not connected/);
  d.shutdown();
});

test('PING is answered with PONG', async () => {
  const { d, fd } = make(normalHandlers());
  setup(d);
  await d.connect();
  const sock = fd.last(),
    sent = [];
  const orig = sock.write;
  sock.write = b => {
    sent.push(new D.FrameReader().push(b)[0]);
    return orig(b);
  };
  sock.emit('data', D.encodeFrame(D.OP.PING, { n: 7 }));
  assert.deepStrictEqual(sent[0], { op: D.OP.PONG, data: { n: 7 } });
  d.shutdown();
});

test('forget deletes token and setup', async () => {
  const { d, dir } = make(normalHandlers());
  setup(d);
  await d.connect();
  const s = d.forget();
  assert.deepStrictEqual(fs.readdirSync(dir), []);
  assert.strictEqual(s.configured, false);
  assert.strictEqual(s.authorized, false);
  assert.strictEqual(s.status, 'off');
});

test('without available encryption nothing is written to disk', async () => {
  const { d, dir } = make(normalHandlers(), { safeStorage: { isEncryptionAvailable: () => false } });
  const s = setup(d);
  assert.strictEqual(s.secure, false);
  await d.connect();
  assert.deepStrictEqual(fs.readdirSync(dir), []);
  d.shutdown();
});

test('overview: only servers with people in voice, with channel and names; parallel calls share the query', async () => {
  const { d, fd } = make(normalHandlers());
  setup(d);
  await d.connect();
  const [a, b] = await Promise.all([d.overview(), d.overview()]);
  assert.strictEqual(fd.sent('GET_GUILDS').length, 1);
  assert.deepStrictEqual(a, b);
  assert.strictEqual(a.length, 1);
  assert.strictEqual(a[0].name, 'Home');
  assert.deepStrictEqual(
    a[0].channels.map(c => [c.name, c.members.map(m => m.name)]),
    [['General', ['sam', 'Fri']]]
  );
  d.shutdown();
});

test('overview: an unreadable channel or server aborts nothing', async () => {
  const { d } = make(normalHandlers({ GET_CHANNEL: () => ({ __error: 'No access' }) }));
  setup(d);
  await d.connect();
  assert.deepStrictEqual(await d.overview(), []);
  const ch = await d.channels('900100000000000001');
  assert.deepStrictEqual(
    ch.map(c => c.members.length),
    [0, 0]
  );
  d.shutdown();
});

const STEAM = '76561198000000001',
  STEAM2 = '76561198000000002';

test('link: store, one person belongs to one friend, remove, checks, survives a restart', () => {
  const a = make(normalHandlers());
  assert.throws(() => a.d.link('abc', '100200000000000002'), /Unknown Steam friend/);
  assert.throws(() => a.d.link(STEAM, 'x'), /Unknown Discord person/);
  assert.deepStrictEqual(a.d.link(STEAM, '100200000000000002'), { [STEAM]: '100200000000000002' });
  assert.deepStrictEqual(a.d.link(STEAM2, '100200000000000002'), { [STEAM2]: '100200000000000002' }); // the person switches friend
  a.d.link(STEAM, '100100000000000001');
  const d2 = D.create({ dir: () => a.dir, safeStorage: fakeSafe, emit() {}, connect: fakeDiscord(null).connect, throttle: 0 });
  return d2.where().then(r => {
    assert.deepStrictEqual(r.links, { [STEAM2]: '100200000000000002', [STEAM]: '100100000000000001' });
    assert.deepStrictEqual(d2.unlink(STEAM2), { [STEAM]: '100100000000000001' });
  });
});

test('where: quiet without a connection, no Discord requests without links, with links server and channel; cache', async () => {
  const { d, fd } = make(normalHandlers());
  setup(d);
  assert.deepStrictEqual(await d.where(), { ready: false, people: {}, links: {} }); // Discord not connected: no error
  await d.connect();
  const before = fd.log.length;
  assert.deepStrictEqual(await d.where(), { ready: true, people: {}, links: {} });
  assert.strictEqual(fd.log.length, before); // nothing asked
  d.link(STEAM, '100200000000000002');
  const r = await d.where();
  assert.deepStrictEqual(r.links, { [STEAM]: '100200000000000002' });
  const p = r.people['100200000000000002'];
  assert.deepStrictEqual([p.name, p.guildName, p.channelName, p.self], ['Fri', 'Home', 'General', false]);
  assert.strictEqual(r.people['100100000000000001'].self, true);
  await d.where();
  assert.strictEqual(fd.sent('GET_GUILDS').length, 1); // second call from the cache
  await d.where(true);
  assert.strictEqual(fd.sent('GET_GUILDS').length, 2); // force asks again
  d.shutdown();
});

test('where with force returns the people even without links (for linking)', async () => {
  const { d } = make(normalHandlers());
  setup(d);
  await d.connect();
  const r = await d.where(true);
  assert.deepStrictEqual(Object.keys(r.people).sort(), ['100100000000000001', '100200000000000002']);
  d.shutdown();
});
