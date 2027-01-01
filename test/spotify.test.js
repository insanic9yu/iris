// Spotify (spotify.js): sign-in with PKCE, refreshing tokens, reading the player, controls, game start. Network and server are replaced.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const S = require('../main/modules/spotify/spotify');

const seal = { isEncryptionAvailable: () => true, encryptString: s => Buffer.from('x' + s), decryptString: b => b.toString().slice(1) };
const CID = '0123456789abcdef0123456789abcdef';
const res = (body, status = 200, hdr = {}) => ({
  ok: status < 400,
  status,
  headers: { get: k => hdr[k.toLowerCase()] || null },
  json: async () => body,
  text: async () => (body == null ? '' : JSON.stringify(body)),
  arrayBuffer: async () => new ArrayBuffer(8)
});
const TRACK = {
  is_playing: true,
  progress_ms: 61000,
  shuffle_state: false,
  repeat_state: 'off',
  device: { id: 'pc1', name: 'GAMING-PC', type: 'Computer', volume_percent: 80, is_active: true },
  item: {
    id: 't1',
    uri: 'spotify:track:t1',
    type: 'track',
    name: 'Night Drive',
    duration_ms: 234000,
    artists: [{ name: 'Kessler' }, { name: 'Mira' }],
    album: {
      name: 'Neon',
      images: [
        { url: 'https://i.scdn.co/image/big', width: 640 },
        { url: 'https://i.scdn.co/image/mid', width: 300 },
        { url: 'https://evil.example/x', width: 64 }
      ]
    }
  }
};

function mk(route, o = {}) {
  const dir = o.dir || fs.mkdtempSync(path.join(os.tmpdir(), 'iris-sp-'));
  const calls = [],
    states = [],
    opened = [];
  const sp = S.create(
    Object.assign(
      {
        dir,
        safeStorage: seal,
        log() {},
        emit: s => states.push(s),
        openUrl: u => opened.push(u),
        settle: 0,
        deviceWait: 0,
        listen: () => ({ close() {} }),
        fetch: async (u, init) => {
          calls.push({ u, init: init || {} });
          return route(u, init || {});
        }
      },
      o.deps || {}
    )
  );
  return { sp, dir, calls, states, opened };
}
// Default Spotify: token, /me (Premium), player
function spotify(extra) {
  return (u, init) => {
    const r = extra && extra(u, init);
    if (r) return r;
    if (u === 'https://accounts.spotify.com/api/token') return res({ access_token: 'AT', expires_in: 3600, refresh_token: 'RT' });
    if (u === 'https://api.spotify.com/v1/me') return res({ display_name: 'Sam', product: 'premium' });
    if (u.startsWith('https://api.spotify.com/v1/me/player?')) return res(TRACK);
    if (u.startsWith('https://api.spotify.com/v1/me/tracks/contains')) return res([true]);
    if (u.startsWith('https://i.scdn.co/')) return res(null, 200, { 'content-type': 'image/jpeg' });
    return res({ error: { status: 404, message: 'not found' } }, 404);
  };
}
async function signedIn(route, o) {
  const t = mk(route, o);
  t.sp.setClientId(CID);
  const r = await t.sp.startLogin();
  const state = new URL(r.url).searchParams.get('state');
  await t.sp.finish({ code: 'CODE', state });
  t.sp.want(false);
  return t;
}

test('client ID is checked; sign-in: PKCE (S256), redirect, scopes, state; the code is exchanged with the verifier', async () => {
  const { sp, calls, opened, dir } = mk(spotify());
  assert.throws(() => sp.setClientId('nope'), /client ID/);
  sp.setClientId(CID);
  assert.strictEqual(sp.state().status, 'signin');
  const r = await sp.startLogin();
  const q = new URL(r.url).searchParams;
  assert.strictEqual(opened[0], r.url);
  assert.deepStrictEqual(
    [q.get('client_id'), q.get('response_type'), q.get('redirect_uri'), q.get('code_challenge_method')],
    [CID, 'code', 'http://127.0.0.1:43821/callback', 'S256']
  );
  assert.match(q.get('scope'), /user-modify-playback-state/);
  assert.strictEqual(sp.state().status, 'waiting');
  await assert.rejects(sp.finish({ code: 'X', state: 'wrong' }), /does not belong/);
  await sp.finish({ code: 'CODE', state: q.get('state') });
  sp.want(false);
  const body = new URLSearchParams(calls.find(c => c.u.endsWith('/api/token')).init.body);
  assert.deepStrictEqual([body.get('grant_type'), body.get('code'), body.get('client_id')], ['authorization_code', 'CODE', CID]);
  const challenge = crypto
    .createHash('sha256')
    .update(body.get('code_verifier'))
    .digest('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  assert.strictEqual(challenge, q.get('code_challenge'));
  const st = sp.state();
  assert.deepStrictEqual([st.status, st.user.name, st.user.premium], ['ready', 'Sam', true]);
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'spotify.json'), 'utf8'));
  assert.strictEqual(saved.clientId, CID);
  assert.notStrictEqual(saved.refresh, 'RT'); // encrypted
  assert.strictEqual(seal.decryptString(Buffer.from(saved.refresh, 'base64')), 'RT');
});

test('restart: refresh token from the file, player read (covers only from Spotify, device, liked song); key only to Spotify', async () => {
  const first = await signedIn(spotify());
  const { sp, calls } = mk(spotify(), { dir: first.dir });
  const st = await sp.refresh();
  const p = st.player;
  assert.deepStrictEqual(
    [p.title, p.artist, p.album, p.playing, p.ms, p.dur],
    ['Night Drive', 'Kessler, Mira', 'Neon', true, 61000, 234000]
  );
  assert.strictEqual(p.art, 'https://i.scdn.co/image/big');
  assert.match(p.thumb, /^data:image\/jpeg;base64,/); // for the overlay
  assert.strictEqual(p.liked, true);
  assert.deepStrictEqual([p.device.name, p.device.volume], ['GAMING-PC', 80]);
  assert.strictEqual(new URLSearchParams(calls[0].init.body).get('grant_type'), 'refresh_token');
  assert.ok(calls.filter(c => c.u.startsWith('https://api.spotify.com')).every(c => c.init.headers.Authorization === 'Bearer AT'));
  assert.ok(calls.filter(c => !c.u.startsWith('https://api.spotify.com')).every(c => !(c.init.headers || {}).Authorization));
});

test('controls without an active device: Iris takes the PC from the device list; a free account gets a clear notice', async () => {
  const plays = [];
  const { sp } = await signedIn(
    spotify((u, init) => {
      if (u.startsWith('https://api.spotify.com/v1/me/player?')) return res(null, 204);
      if (u === 'https://api.spotify.com/v1/me/player/devices')
        return res({
          devices: [
            { id: 'ph', name: 'Phone', type: 'Smartphone' },
            { id: 'pc1', name: 'PC', type: 'Computer' }
          ]
        });
      if (u.startsWith('https://api.spotify.com/v1/me/player/play')) {
        plays.push(u);
        return u.includes('device_id=')
          ? res(null, 204)
          : res({ error: { status: 404, message: 'Player command failed: No active device found', reason: 'NO_ACTIVE_DEVICE' } }, 404);
      }
    })
  );
  const st = await sp.control('toggle');
  assert.ok(!st.error);
  assert.deepStrictEqual(plays, ['https://api.spotify.com/v1/me/player/play', 'https://api.spotify.com/v1/me/player/play?device_id=pc1']);

  const free = await signedIn(spotify(u => (u === 'https://api.spotify.com/v1/me' ? res({ id: 'f', product: 'free' }) : null)));
  await assert.rejects(free.sp.control('next'), /needs Spotify Premium/);
});

test('game start: "quieter" sets 30 % and restores the old volume when the game ends; "pause" pauses and plays on afterwards', async () => {
  const cmds = [];
  const route = spotify((u, init) => {
    if (/\/me\/player\/(volume|pause|play)/.test(u)) {
      cmds.push(init.method + ' ' + u.replace('https://api.spotify.com/v1/me/player/', ''));
      return res(null, 204);
    }
  });
  const { sp } = await signedIn(route);
  await sp.gameState(true, 1);
  await sp.gameState(false);
  await sp.gameState(true, 2);
  await sp.gameState(false);
  await sp.gameState(true, 0); // "keep playing": nothing
  assert.deepStrictEqual(cmds, ['PUT volume?volume_percent=24', 'PUT volume?volume_percent=80', 'PUT pause', 'PUT play?device_id=pc1']); // continue on the same device
});

test('revoked sign-in (invalid_grant): Iris forgets the token and shows "Sign in" again', async () => {
  let revoked = false;
  const first = await signedIn(
    spotify(u =>
      revoked && u.endsWith('/api/token') ? res({ error: 'invalid_grant', error_description: 'Refresh token revoked' }, 400) : null
    )
  );
  revoked = true;
  const { sp } = mk(
    spotify(u => (u.endsWith('/api/token') ? res({ error: 'invalid_grant', error_description: 'Refresh token revoked' }, 400) : null)),
    { dir: first.dir }
  );
  await assert.rejects(sp.refresh(), /revoked/);
  assert.strictEqual(sp.state().status, 'signin');
});

test('normPlayer: nothing playing, only one device, podcast episode', () => {
  assert.strictEqual(S.normPlayer(null), null);
  assert.deepStrictEqual(S.normPlayer({ device: { id: 'a', name: 'PC', type: 'Computer', volume_percent: 50 } }).idle, true);
  const ep = S.normPlayer({
    is_playing: false,
    progress_ms: 5,
    item: {
      id: 'e',
      uri: 'spotify:episode:e',
      type: 'episode',
      name: 'Episode 1',
      duration_ms: 9,
      show: { name: 'Podcast' },
      images: [{ url: 'https://i.scdn.co/image/p', width: 300 }]
    }
  });
  assert.deepStrictEqual([ep.title, ep.artist, ep.art], ['Episode 1', 'Podcast', 'https://i.scdn.co/image/p']);
});

test('browsing: playlists, search (artists first), playlist tracks with fallback address; foreign images are removed', async () => {
  const PL = {
    id: 'p1',
    uri: 'spotify:playlist:p1',
    type: 'playlist',
    name: 'Chill',
    owner: { display_name: 'Sam' },
    tracks: { total: 12 },
    images: [
      { url: 'https://mosaic.scdn.co/640/x', width: 640 },
      { url: 'https://evil.example/a.jpg', width: 300 }
    ]
  };
  const TR = {
    id: 't9',
    uri: 'spotify:track:t9',
    type: 'track',
    name: 'Song',
    duration_ms: 125000,
    artists: [{ name: 'A' }],
    album: { name: 'Al', images: [] }
  };
  const { sp } = await signedIn(
    spotify(u => {
      if (u.startsWith('https://api.spotify.com/v1/me/playlists')) return res({ items: [PL, PL, { uri: 'javascript:alert(1)' }] });
      if (u.startsWith('https://api.spotify.com/v1/search'))
        return res({
          tracks: { items: [TR] },
          artists: {
            items: [
              { id: 'a1', uri: 'spotify:artist:a1', type: 'artist', name: 'A', images: [] },
              { id: 'a2', uri: 'spotify:artist:a2', type: 'artist', name: 'B' }
            ]
          },
          albums: { items: [] },
          playlists: { items: [null, PL] }
        });
      if (u.startsWith('https://api.spotify.com/v1/playlists/p1/tracks')) return res({ error: { status: 403, message: 'Forbidden' } }, 403);
      if (u.startsWith('https://api.spotify.com/v1/playlists/p1/items')) return res({ items: [{ item: TR }, { track: null }] });
    })
  );
  const pl = await sp.browse('playlists');
  assert.strictEqual(pl.items.length, 1);
  assert.deepStrictEqual(
    [pl.items[0].kind, pl.items[0].sub, pl.items[0].cover],
    ['playlist', 'Playlist · Sam · 12 songs', 'https://mosaic.scdn.co/640/x']
  );
  const se = await sp.browse('search', 'a');
  assert.deepStrictEqual(
    se.items.map(x => x.uri),
    ['spotify:artist:a1', 'spotify:track:t9', 'spotify:playlist:p1', 'spotify:artist:a2']
  );
  const op = await sp.browse('open', { uri: 'spotify:playlist:p1', cover: 'https://i.scdn.co/image/c' });
  assert.deepStrictEqual([op.items.length, op.items[0].time, op.items[0].cover], [1, '2:05', 'https://i.scdn.co/image/c']);
  await assert.rejects(sp.browse('open', { uri: 'spotify:track:t9' }), /cannot be opened/);
});

test('playing from the list: playlist from a track, track list from a position, shuffle fixed on, switching device', async () => {
  const sent = [];
  const { sp } = await signedIn(
    spotify((u, init) => {
      if (/\/me\/player(\/play|\/shuffle)?(\?|$)/.test(u) && init.method === 'PUT') {
        sent.push(init.method + ' ' + u.replace('https://api.spotify.com/v1/me/player', '') + (init.body ? ' ' + init.body : ''));
        return res(null, 204);
      }
    })
  );
  await sp.control('start', { context: 'spotify:playlist:p1', uri: 'spotify:track:t2' });
  await sp.control('start', { context: 'spotify:artist:a1', uri: 'spotify:track:t2' });
  await sp.control('start', { uris: ['spotify:track:a', 'nope', 'spotify:track:b'], index: 1 });
  await sp.control('shuffle', true);
  await sp.control('transfer', 'phone1234');
  assert.deepStrictEqual(sent, [
    'PUT /play {"context_uri":"spotify:playlist:p1","offset":{"uri":"spotify:track:t2"}}',
    'PUT /play {"context_uri":"spotify:artist:a1"}',
    'PUT /play {"uris":["spotify:track:a","spotify:track:b"],"offset":{"position":1}}',
    'PUT /shuffle?state=true',
    'PUT  {"device_ids":["phone1234"],"play":true}'
  ]);
  await assert.rejects(sp.control('start', { context: 'https://evil' }), /cannot be played/);
});

test('liked songs page by page: offset goes along, "next" only while Spotify reports more pages', async () => {
  const qs = [];
  const tr = i => ({
    id: 'x' + i,
    uri: 'spotify:track:x' + i,
    type: 'track',
    name: 'S' + i,
    duration_ms: 119999,
    artists: [],
    album: { images: [] }
  });
  const { sp } = await signedIn(
    spotify(u => {
      if (u.startsWith('https://api.spotify.com/v1/me/tracks?')) {
        const q = new URL(u).searchParams,
          off = +q.get('offset');
        qs.push(off);
        return res({
          items: [{ track: tr(off) }, { track: tr(off + 1) }],
          next: off === 0 ? 'https://api.spotify.com/v1/me/tracks?offset=2' : null
        });
      }
    })
  );
  const a = await sp.browse('liked');
  const b = await sp.browse('liked', { offset: a.next });
  assert.deepStrictEqual([a.next, b.next, qs, a.items[0].time], [2, 0, [0, 2], '1:59']);
});

test('volume itself: LT/RT (vol+/vol-) in steps of 10 from the current value, limited to 0 to 100', async () => {
  const vols = [];
  const { sp } = await signedIn(
    spotify((u, init) => {
      if (u.includes('/me/player/volume')) {
        vols.push(new URL(u).searchParams.get('volume_percent'));
        return res(null, 204);
      }
    })
  );
  await sp.refresh(); // device at 80 %
  await sp.control('vol+');
  await sp.control('vol+');
  await sp.control('vol-');
  assert.deepStrictEqual(vols.slice(0, 2), ['90', '100']);
  assert.strictEqual(vols.length, 3);
});

test('queue: lists what comes next and adds a song at the end', async () => {
  const sent = [];
  const { sp } = await signedIn(
    spotify((u, init) => {
      if (!u.startsWith('https://api.spotify.com/v1/me/player/queue')) return;
      if (init.method === 'POST') {
        sent.push(u.replace('https://api.spotify.com/v1/me/player/queue', ''));
        return res(null, 204);
      }
      return res({ queue: [TRACK.item] });
    })
  );
  const q = await sp.browse('queue');
  assert.deepStrictEqual([q.items.map(x => x.uri), q.next], [['spotify:track:t1'], 0]);
  await sp.control('queue', 'spotify:track:t9');
  assert.deepStrictEqual(sent, ['?uri=spotify%3Atrack%3At9']);
  await assert.rejects(sp.control('queue', 'spotify:album:a1'), /Only songs/);
});
