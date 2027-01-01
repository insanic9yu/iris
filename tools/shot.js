// Screenshot test of the UI, without the real main process, Steam or network.
//
//   node_modules/.bin/electron tools/shot.js                 write images to tools/out/
//   node_modules/.bin/electron tools/shot.js --baseline      write images as the reference to tools/baseline/
//   node_modules/.bin/electron tools/shot.js --compare       compare new images against tools/baseline/ (exit code 1 on differences)
//   ... --only home,store                                    only these scenes
//
// Typical flow for a refactor: --baseline before, --compare after. The UI runs with test data (see DATA);
// covers and avatars are embedded images, so nothing depends on the network. Animations are off (reduced motion),
// the clock at the top right is left out of the comparison.
// Every scene also gets the glow check (tools/glow-check.js): each selectable element is selected on trial; if a container
// or the window edge cuts off its ring and glow, the scene fails (in every mode, not only with --compare).
// Every run has a fresh session (localStorage only in memory).
// test/glow-coverage.test.js reads SCENES (module.exports) under plain Node: every view needs a scene here.
// Under plain Node (test/glow-coverage.test.js) require('electron') is only a path: then the file only provides SCENES
const E = require('electron');
const { app, BrowserWindow, ipcMain, nativeImage } = typeof E === 'object' ? E : {};
const fs = require('fs');
const path = require('path');
const GLOW = require('./glow-check');

if (app) {
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('force-prefers-reduced-motion');
}

const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const mode = args.includes('--baseline') ? 'baseline' : args.includes('--compare') ? 'compare' : 'out';
const only = (args.includes('--only') ? args[args.indexOf('--only') + 1] : '').split(',').filter(a => a && !a.startsWith('--'));
const outDir = path.join(__dirname, mode === 'baseline' ? 'baseline' : 'out');
const baseDir = path.join(__dirname, 'baseline');

// ---------- Test data ----------
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const svg = (w, h, hue, label) =>
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue} 70% 45%)"/><stop offset="1" stop-color="hsl(${(hue + 40) % 360} 70% 22%)"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><text x="50%" y="52%" text-anchor="middle" font-family="Arial" font-weight="700" font-size="${Math.round(w / 9)}" fill="white" opacity=".9">${esc(label)}</text></svg>`
  );
const hueOf = id => (Number(String(id).replace(/\D/g, '')) * 47) % 360;
const cover = (id, name) => svg(600, 900, hueOf(id), name);
const header = (id, name) => svg(920, 430, hueOf(id), name);
const hero = (id, name) => svg(1920, 620, hueOf(id), name);
const AV = svg(184, 184, 210, '☺');

const NAMES = [
  'Counter-Strike 2',
  'Red Dead Redemption 2',
  'Cyberpunk 2077',
  "Baldur's Gate 3",
  'ELDEN RING',
  'God of War',
  'Hades',
  'Celeste',
  'Hollow Knight',
  'Portal 2',
  'Half-Life 2',
  'Stardew Valley',
  'Terraria',
  'Among Us',
  'Geometry Dash',
  'Rainbow Six Siege',
  'Overwatch 2',
  'Halo Infinite',
  'It Takes Two',
  'Wallpaper Engine',
  'Deadlock',
  'Destiny 2',
  'Apex Legends',
  "Garry's Mod"
];
const GAMES = NAMES.map((n, i) => ({
  id: 'steam:' + (100 + i),
  name: n,
  store: i % 5 === 3 ? 'Epic' : i % 7 === 4 ? 'GOG' : 'Steam',
  uri: 'steam://rungameid/' + (100 + i),
  dir: '',
  lastPlayed: Date.now() - i * 86400e3 * 3,
  mins: (NAMES.length - i) * 130
}));

const storeGame = (id, name, price, discount, old) => ({
  id,
  name,
  price,
  discount,
  old: old || '',
  cover: cover(id, name),
  header: header(id, name),
  hero: hero(id, name)
});
const STORE = NAMES.slice(0, 9).map((n, i) =>
  storeGame(1000 + i, n, (9.99 + i * 5).toFixed(2).replace('.', ',') + ' €', i % 3 ? 0 : 30 + i, i % 3 ? '' : '59,99 €')
);

const person = (n, name, state, text, game) => ({
  id: '7656119800000000' + String(n).padStart(2, '0'),
  name,
  avatar: AV,
  state,
  stateText: text,
  game: game || '',
  gameId: game ? 1 : 0,
  lastOff: Date.now() - n * 7 * 3600e3
});
const FRIENDS = [
  'Kai',
  'Mara',
  'Jonas_has_a_really_long_name',
  'Lea',
  'Tom',
  'Sven',
  'Nina',
  'Paul',
  'Alex',
  'Mia',
  'Ben',
  'Lukas',
  'Eva',
  'Max'
].map((n, i) => person(i + 1, n, i < 5 ? 1 : 0, i < 5 ? 'Online' : 'Offline', i < 2 ? ['Counter-Strike 2', 'Hades'][i] : ''));
const row = (id, name, h, h2) => ({
  id,
  name,
  cover: cover(id, name),
  header: header(id, name),
  hours: h,
  hours2w: h2 || 0,
  last: Date.now() - 86400e3 * 3
});
const PROFILE = {
  id: '76561198000000099',
  own: true,
  name: 'Sam',
  avatar: AV,
  state: 1,
  stateText: 'Online',
  game: '',
  level: 27,
  games: 214,
  hoursTotal: 3120,
  backlog: 96,
  wishlist: 41,
  privateGames: false,
  banner: svg(1920, 1080, 120, 'banner'),
  top: NAMES.slice(0, 8).map((n, i) => row(100 + i, n, 1300 - i * 150, 0)),
  recent: NAMES.slice(8, 14).map((n, i) => row(200 + i, n, 40 + i * 5, i % 2 ? 6 : 0))
};

// Discord: voice state as the main process delivers it (avatars as embedded images)
const dcm = (id, name, o) =>
  Object.assign(
    {
      id: String(id),
      name,
      avatar: svg(64, 64, hueOf(id), name[0]),
      volume: 100,
      muted: false,
      mute: false,
      deaf: false,
      speaking: false,
      self: false
    },
    o
  );
const DISCORD_MEMBERS = [dcm(2, 'Kai'), dcm(3, 'Mara'), dcm(4, 'Jonas_has_a_really_long_name'), dcm(5, 'Lea'), dcm(6, 'Tom')];
const DISCORD = {
  status: 'ready',
  error: '',
  configured: true,
  authorized: true,
  secure: true,
  user: { id: '1', name: 'Sam', avatar: AV },
  mute: false,
  deaf: false,
  channel: { id: '500', guildId: '900', name: 'Gaming' },
  members: [
    dcm(1, 'Sam', { self: true }),
    dcm(2, 'Kai', { speaking: true, volume: 130 }),
    dcm(3, 'Mara', { mute: true }),
    dcm(4, 'Jonas_has_a_really_long_name', { volume: 60 }),
    dcm(5, 'Lea', { muted: true, deaf: true })
  ]
};

const DATA = {
  discord_state: DISCORD,
  // Kai (Steam 01) is linked with a person in voice, Mara (02) is linked but not in voice right now
  discord_where: {
    ready: true,
    links: { '765611980000000001': '2', '765611980000000002': '3' },
    people: {
      2: {
        id: '2',
        name: 'Kai',
        avatar: AV,
        guildId: '905',
        guildName: 'X Shovel',
        channelId: '500',
        channelName: '🎮 Sweaty zone and another very long channel name',
        self: false
      }
    }
  },
  discord_link: { links: {} },
  discord_guilds: {
    guilds: [
      { id: '900', name: 'Game Night' },
      { id: '901', name: 'Family' },
      { id: '902', name: 'Uni' },
      { id: '903', name: 'Study Group' },
      { id: '904', name: 'Homebrew' },
      { id: '905', name: 'FACEIT' },
      { id: '906', name: 'Nothing going on here' },
      { id: '907', name: 'Shovel' },
      { id: '908', name: 'At the very bottom' }
    ]
  },
  discord_channels: {
    channels: [
      { id: '500', name: 'Gaming', members: DISCORD_MEMBERS.slice(0, 4) },
      { id: '501', name: 'Lobby', members: DISCORD_MEMBERS.slice(4) },
      { id: '502', name: 'AFK', members: [] }
    ]
  },
  discord_overview: {
    guilds: [
      {
        id: '905',
        name: 'FACEIT',
        channels: [
          { id: '500', name: 'Gaming', members: DISCORD_MEMBERS.slice(0, 4) },
          { id: '501', name: 'Lobby', members: DISCORD_MEMBERS.slice(4) }
        ]
      },
      { id: '902', name: 'Uni', channels: [{ id: '510', name: 'Study', members: DISCORD_MEMBERS.slice(1, 2) }] }
    ]
  },
  discord_mute: Object.assign({}, DISCORD, { mute: true }),
  scan_games: GAMES,
  scan_programs: {
    items: ['Celeste', 'Hades', 'Portal 2', 'Notepad++', 'OBS Studio', 'Terraria'].map((n, i) => ({
      name: n,
      exe: 'C:/Games/' + n.replace(/\W/g, '') + '/' + n.replace(/\W/g, '') + '.exe',
      likely: i < 3 || i === 5
    }))
  },
  itch_state: { hasKey: true },
  itch_installs: { items: [] },
  itch_browse: {
    items: ['Celeste Classic', 'Night in the Woods Demo', 'Pocket Raft', 'Baba Is You Jam', 'Tiny Rogue', 'Lumen Drift'].map((t, i) => ({
      id: 'https://dev' + i + '.itch.io/game-' + i,
      url: 'https://dev' + i + '.itch.io/game-' + i,
      title: t,
      cover: header(700 + i, t),
      price: i % 3 ? 'Free' : '$4.99',
      free: !!(i % 3),
      genre: ['Platformer', 'Adventure', 'Puzzle'][i % 3],
      text: 'A small game made for a game jam. Controller supported.',
      windows: true
    }))
  },
  steam_state: { loggedIn: true, name: 'Sam', avatar: AV, steamid: PROFILE.id },
  steam_playtime: { games: {} },
  load_art: a => ({
    art: Object.fromEntries((a.games || []).map(g => [g.id, { grid: cover(g.id, g.name), hero: hero(g.id, g.name), hue: hueOf(g.id) }])),
    missing: 0,
    hasKey: true
  }),
  steam_owned: {
    loggedIn: true,
    games: NAMES.slice(0, 6).map((n, i) => ({
      appid: 900 + i,
      name: n,
      mins: 0,
      last: 0,
      cover: cover(900 + i, n),
      header: header(900 + i, n)
    }))
  },
  store_home: {
    sections: ['Specials', 'Top sellers', 'New releases', 'Coming soon'].map((t, i) => ({ key: t, title: t, items: STORE.slice(i, i + 7) }))
  },
  store_app: a => ({
    id: a.id,
    name: 'x',
    desc: 'A sample text for the description of the selected game. It is long enough to show the line limit and to check the space in the banner.',
    genres: ['Action', 'Adventure', 'Open World'],
    reviews: { desc: 'Very Positive', pct: 92, total: 100000 },
    release: '26 Oct, 2018',
    header: '',
    loggedIn: true,
    wished: false,
    screenshots: []
  }),
  steam_friends: { friends: FRIENDS, requests: 2, requestList: [person(21, 'Ronja', 0, 'Offline'), person(22, 'Fynn', 1, 'Online')] },
  steam_profile: PROFILE,
  hidden_count: 3,
  // Recomps (modules/recomps): sample entries, covers as embedded images
  recomps_list: {
    apps: [
      'Ship of Harkinian',
      'Zelda 64 Recomp',
      'Perfect Dark PC',
      'SM64 Port',
      'Sonic Unleashed Recomp',
      'Jak Port',
      'Banjo Recomp',
      'Kirby Port',
      'Mega Port',
      'Spyro Port'
    ].map((project, i) => ({
      id: 'rc' + i,
      game: NAMES[i],
      project,
      origin: ['n64', 'x360', 'ps2', 'gc'][i % 4],
      art: { cover: cover(700 + i, NAMES[i]), hero: '' },
      size: 40 + i * 13 + ' MB',
      how: i % 3 ? 'self' : 'flag',
      accepts: i === 3 ? 'iso or folder' : 'iso',
      folder: i === 3,
      controller: i % 4 !== 2,
      needs: 'Your own copy of the game',
      version: '1.' + i,
      repo: 'example/' + project.toLowerCase().replace(/\W+/g, '-'),
      license: 'MIT',
      state: i === 3 ? { phase: 'installed', installed: true, version: '1.3' } : { phase: 'none' },
      update: false
    }))
  },
  // file manager (files-view.js): places and a folder
  fs_list: a =>
    a.dir
      ? {
          dir: a.dir,
          parent: '',
          entries: ['Games', 'Music', 'Pictures', 'Videos']
            .map(n => ({ name: n, dir: true, path: a.dir + '\\' + n }))
            .concat(
              ['notes.txt', 'setup.exe', 'photo.jpg'].map((n, i) => ({
                name: n,
                dir: false,
                size: 1024 * (i + 1) * 900,
                mtime: 0,
                path: a.dir + '\\' + n
              }))
            )
        }
      : {
          dir: '',
          parent: null,
          entries: [
            { name: 'Desktop', dir: true, path: 'C:\\Users\\test\\Desktop', place: true },
            { name: 'Downloads', dir: true, path: 'C:\\Users\\test\\Downloads', place: true },
            { name: 'C:\\', dir: true, path: 'C:\\', drive: true, free: 200e9 }
          ]
        },
  // Iris Apps (modules/apps): sample entries, without images
  apps_list: {
    categories: ['video', 'music', 'streaming', 'social', 'tools'],
    apps: [
      [
        'sample-video',
        'Sample Video',
        'video',
        'A TV interface for videos, made for the couch',
        '#d92b2b',
        { phase: 'installed', installed: true, version: '2.1.1' }
      ],
      ['sample-music', 'Sample Music', 'music', 'Your music with big buttons and a queue', '#1f9d63', { phase: 'none', installed: false }],
      [
        'sample-stream',
        'Sample Stream',
        'streaming',
        'Live streams and chat, all with the controller',
        '#7a4dff',
        { phase: 'none', installed: false }
      ],
      ['sample-tool', 'Sample Tool', 'tools', 'A small helper for the PC on the TV', '#2a7fd9', { phase: 'none', installed: false }]
    ].map(([id, name, category, tagline, color, state]) => ({
      id,
      name,
      category,
      tagline,
      description: 'A sample text for the description of the app. It says what the app does and how it works with a controller.',
      color,
      icon: '',
      screenshots: [],
      license: 'MIT',
      repo: 'example/' + id,
      website: '',
      version: '2.1.1',
      size: 241085193,
      scope: 'user',
      state: Object.assign({ id }, state),
      update: false
    }))
  },
  altstores_scrapers: {
    scrapers: [
      { id: 'n64', name: 'N64 Recomp' },
      { id: 'tools', name: 'Tools' }
    ]
  },
  altstores_browse: {
    sections: [
      {
        title: 'All',
        url: '',
        count: 46,
        items: [
          {
            title: 'Super Mario 64 Recomp',
            uris: ['https://example.com/f0'],
            date: '2026-10-01T10:00:00.000Z',
            size: '1.2 GB',
            source: 'N64 Recomp'
          },
          {
            title: 'Zelda Ocarina Port',
            uris: ['https://example.com/f1'],
            date: '2026-11-02T10:00:00.000Z',
            size: '2.4 GB',
            source: 'N64 Recomp'
          },
          {
            title: 'Dolphin Emulator Tools',
            uris: ['https://example.com/f2'],
            date: '2026-12-03T10:00:00.000Z',
            size: '0.4 GB',
            source: 'Tools'
          },
          {
            title: 'Banjo-Kazooie Remake',
            uris: ['https://example.com/f3'],
            date: '2026-10-04T10:00:00.000Z',
            size: '3.1 GB',
            source: 'N64 Recomp'
          },
          {
            title: 'Portable Toolkit',
            uris: ['https://example.com/f4'],
            date: '2026-11-05T10:00:00.000Z',
            size: '0.2 GB',
            source: 'Tools'
          },
          {
            title: 'Star Fox 64 Recomp',
            uris: ['https://example.com/f5'],
            date: '2026-12-06T10:00:00.000Z',
            size: '1.8 GB',
            source: 'N64 Recomp'
          },
          { title: 'Mega Tools Pack', uris: ['https://example.com/f6'], date: '2026-10-07T10:00:00.000Z', size: '0.9 GB', source: 'Tools' },
          {
            title: 'Perfect Dark Port',
            uris: ['https://example.com/f7'],
            date: '2026-11-08T10:00:00.000Z',
            size: '2.2 GB',
            source: 'N64 Recomp'
          }
        ]
      },
      { title: 'N64 Recomp', url: 'a', count: 12, items: [] },
      { title: 'Tools', url: 'b', count: 34, items: [] }
    ]
  },
  altstores_art: {
    art: Object.fromEntries(
      ['Super Mario 64 Recomp', 'Zelda Ocarina Port', 'Banjo-Kazooie Remake', 'Star Fox 64 Recomp', 'Perfect Dark Port']
        .map((t, i) => [t, { cover: cover(300 + i, t), header: header(300 + i, t), hero: hero(300 + i, t) }])
        .concat([
          ['Dolphin Emulator Tools', null],
          ['Portable Toolkit', null],
          ['Mega Tools Pack', null]
        ])
    )
  },
  torbox_state: { hasKey: true },
  torbox_list: {
    folder: 'C:/Users/x/Downloads/Iris',
    items: [
      {
        key: 'torrent:1',
        kind: 'torrent',
        id: 1,
        name: 'Super Mario 64 Recomp [Repack]',
        size: 1288490188,
        progress: 0.42,
        state: 'downloading',
        stateText: 'downloading',
        speed: 8388608,
        eta: 140,
        files: 3,
        local: null
      },
      {
        key: 'torrent:2',
        kind: 'torrent',
        id: 2,
        name: 'Zelda Ocarina Port',
        size: 2576980377,
        progress: 1,
        state: 'ready',
        stateText: 'cached',
        speed: 0,
        eta: 0,
        files: 12,
        local: { state: 'downloading', got: 900000000, total: 2576980377 }
      },
      {
        key: 'web:3',
        kind: 'web',
        id: 3,
        name: 'Dolphin Emulator Tools.zip',
        size: 429496729,
        progress: 1,
        state: 'ready',
        stateText: 'completed',
        speed: 0,
        eta: 0,
        files: 1,
        local: { state: 'done', got: 429496729, total: 429496729 }
      },
      {
        key: 'torrent:4',
        kind: 'torrent',
        id: 4,
        name: 'Banjo-Kazooie Remake',
        size: 0,
        progress: 0,
        state: 'stalled',
        stateText: 'stalled (no seeds)',
        speed: 0,
        eta: 0,
        files: 0,
        local: null
      },
      {
        key: 'web:5',
        kind: 'web',
        id: 5,
        name: 'Star Fox 64 Recomp',
        size: 100,
        progress: 1,
        state: 'ready',
        stateText: 'completed',
        speed: 0,
        eta: 0,
        files: 1,
        local: { state: 'error', got: 0, total: 0, error: 'The download was interrupted' }
      }
    ]
  },
  remote_status: { devices: 2, connected: 1 },
  app_info: { version: '0.1.0', dataDir: 'C:/Users/test/AppData/Roaming/Iris' }
};
if (ipcMain)
  ipcMain.handle('stub', (_e, cmd, a) => {
    const d = DATA[cmd];
    return typeof d === 'function' ? d(a || {}) : d === undefined ? {} : d;
  });

// ---------- Scenes: name, steps (JavaScript in the window), wait time afterwards ----------
const press = (...k) => k.map(x => `Iris.app.act('${x}')`).join(';');
// Game background for the overlay scenes: in real use the menu lies over a game
const GAMEBG =
  "document.body.insertAdjacentHTML('afterbegin', '<div style=\"position:fixed;inset:0;z-index:-1;background:linear-gradient(120deg,#6b3d1e,#2c4a1f 55%,#1d2a4d)\"></div>')";
const key = (...k) => k.map(x => `window.dispatchEvent(new KeyboardEvent('keydown', { key: '${x}' }))`).join(';');
const OV = (kind, title, playing) =>
  `__fire('overlay-open', { kind: '${kind}', playing: ${playing !== false}, title: '${title || ''}', theme: 0, accent: ['#0074E0', '#6FD3F5'] })`;
// Spotify signed in, track paused (fixed time), without images: music card in the guide menu, pill at the top, Settings, Media tab
const SP = JSON.stringify({
  status: 'ready',
  configured: true,
  redirect: 'http://127.0.0.1:43821/callback',
  user: { name: 'Test', premium: true },
  player: {
    id: 't1',
    title: 'Midnight City',
    artist: 'M83',
    playing: false,
    ms: 83000,
    dur: 243000,
    at: 0,
    device: { name: 'Iris PC', volume: 60 }
  },
  device: null
});
const SPFIRE = `__fire('spotify-state', ${SP})`;
// itch.io: one running install (event itch-progress), appears in the Downloads row of the store list
const ITCHDL = `__fire('itch-progress', ${JSON.stringify({ url: 'https://dev0.itch.io/game-0', name: 'Celeste Classic', phase: 'downloading', p: 0.4, total: 52428800, got: 20971520, speed: 2097152, eta: 15 })})`;
// Store list instead of the last visited store (localStorage persists across the scenes of one run)
const HUB = "localStorage.removeItem('iris_store'); Iris.app.go('store')";
const SCENES = [
  { name: 'guide-music', steps: [SPFIRE, "__fire('guide')"] },
  { name: 'overlay-menu-music', page: 'overlay.html', steps: [GAMEBG, SPFIRE, OV('menu', 'Cyberpunk 2077')] },
  {
    name: 'settings-spotify',
    steps: [SPFIRE, "Iris.app.go('settings')", press('down', 'down', 'down', 'down', 'down', 'down', 'down', 'down', 'right')]
  },
  { name: 'media', walk: { rows: 4 }, steps: [SPFIRE, "Iris.app.go('media')"], wait: 1500 },
  { name: 'overlay-menu', page: 'overlay.html', steps: [GAMEBG, OV('menu', 'Cyberpunk 2077')] },
  { name: 'overlay-menu-down', page: 'overlay.html', steps: [GAMEBG, OV('menu', 'Cyberpunk 2077'), key('ArrowDown', 'ArrowDown')] },
  { name: 'overlay-menu-idle', page: 'overlay.html', steps: [GAMEBG, OV('menu', '', false)] },
  { name: 'overlay-power', page: 'overlay.html', steps: [GAMEBG, OV('power')] },
  { name: 'overlay-power-confirm', page: 'overlay.html', steps: [GAMEBG, OV('power'), key('ArrowDown', 'ArrowDown', 'Enter')] },
  { name: 'home', walk: { rows: 2 }, steps: [] },
  { name: 'home-options', steps: [press('y')] },
  // Guided setup: first step, and the step with the extras
  { name: 'setup', steps: ['Iris.setup.open()'] },
  { name: 'setup-extras', steps: ['Iris.setup.open()', press('y', 'y', 'y', 'y', 'y', 'y')] },
  // Game menu in the main window: start a game (runs after 2.2 s), then press Guide
  { name: 'game-menu', steps: [press('a'), "setTimeout(() => __fire('guide'), 2600)"], wait: 3600 },
  {
    name: 'game-menu-discord',
    steps: [press('a'), "setTimeout(() => { __fire('guide'); setTimeout(() => { Iris.app.act('rb'); Iris.app.act('rb'); }, 300); }, 2600)"],
    wait: 4400
  },
  { name: 'power', steps: ["__fire('power')"] },
  { name: 'library', walk: { rows: 4 }, steps: ["Iris.app.go('library')"] },
  { name: 'library-store-filter', steps: ["Iris.app.go('library')", press('rt', 'rt')] },
  { name: 'library-scrolled', steps: ["Iris.app.go('library')", press('down', 'down', 'down', 'right')] },
  { name: 'library-not-installed', steps: ["Iris.app.go('library')", press('x')], wait: 1500 },
  { name: 'store', walk: { rows: 4, cols: 5 }, steps: [HUB], wait: 1500 },
  { name: 'store-tab', steps: [HUB, press('rt', 'right', 'right')], wait: 1500 },
  { name: 'steam-store', walk: { rows: 4 }, steps: ["window.irisStoreWant = 'steam'; Iris.app.go('store')"], wait: 1500 },
  { name: 'recomps', walk: { rows: 4 }, steps: ["window.irisStoreWant = 'recomp'; Iris.app.go('store')"], wait: 1500 },
  {
    name: 'recomps-pick-folder',
    walk: { rows: 3, cols: 1 },
    steps: [
      "window.irisStoreWant = 'recomp'; Iris.app.go('store')",
      'new Promise(r => setTimeout(r, 600))',
      press('a'),
      'new Promise(r => setTimeout(r, 300))',
      press('down', 'a'),
      'new Promise(r => setTimeout(r, 600))',
      press('a')
    ],
    wait: 1200
  },
  { name: 'recomps-detail', steps: ["window.irisStoreWant = 'recomp'; Iris.app.go('store')", press('a')], wait: 1500 },
  { name: 'files', walk: { rows: 4, cols: 2 }, steps: ["irisFiles.open('C:/Users/test')"], wait: 1200 },
  { name: 'browser', walk: { rows: 3 }, steps: ["Iris.app.go('browser')"], wait: 1200 },
  { name: 'store-apps', walk: { rows: 3, cols: 4 }, steps: ["window.irisStoreWant = 'apps'; Iris.app.go('store')"], wait: 1500 },
  { name: 'store-apps-detail', steps: ["window.irisStoreWant = 'apps'; Iris.app.go('store')", press('a')], wait: 1500 },
  // an app in the library (store 'App', as Iris Apps adds it): tab Apps with the tile "Get more apps"
  {
    name: 'library-apps',
    walk: { rows: 2, cols: 3 },
    steps: [
      "Iris.app.G.push(Object.assign({}, Iris.app.G[0], { id: 'custom:app', t: 'Sample Video', g: 'App', fav: false, lp: 0, hrs: 0 }))",
      "Iris.app.go('library')",
      press('rt', 'rt', 'rt', 'right')
    ]
  },
  { name: 'altstore', walk: { rows: 3, cols: 12 }, steps: ["Iris.app.go('altstore')"], wait: 1500 },
  { name: 'itch', walk: { rows: 4 }, steps: ["window.irisStoreWant = 'itch'; Iris.app.go('store')"], wait: 1500 },
  { name: 'itch-detail', steps: ["window.irisStoreWant = 'itch'; Iris.app.go('store')", press('a')], wait: 1500 },
  // the itch.io download only comes once the store list has the Altstore downloads (otherwise before or after them depending on speed)
  {
    name: 'store-itch-download',
    steps: [HUB, `setTimeout(() => { ${ITCHDL}; Iris.app.act('down'); Iris.app.act('down'); }, 700)`],
    wait: 1800
  },
  {
    name: 'store-itch-download-menu',
    steps: [HUB, `setTimeout(() => { ${ITCHDL}; Iris.app.act('down'); Iris.app.act('down'); Iris.app.act('a'); }, 700)`],
    wait: 1800
  },
  { name: 'altstore-downloader', steps: ["Iris.app.go('altstore')", press('up', 'right', 'right', 'right', 'a')], wait: 1500 },
  {
    name: 'altstore-downloader-menu',
    steps: ["Iris.app.go('altstore')", press('up', 'right', 'right', 'right', 'a', 'down', 'y')],
    wait: 1500
  },
  { name: 'altstore-detail', steps: ["Iris.app.go('altstore')", press('a')], wait: 1200 },
  { name: 'friends', walk: { rows: 4 }, steps: ["Iris.app.go('friends')", press('down')], wait: 1800 },
  { name: 'friends-discord-card', steps: ["Iris.app.go('friends')"], wait: 1800 },
  { name: 'friends-discord-join', steps: ["Iris.app.go('friends')", press('y')], wait: 1800 },
  { name: 'friends-discord-menu', steps: ["Iris.app.go('friends')", press('down', 'down', 'y')], wait: 1800 },
  { name: 'friends-requests', steps: ["Iris.app.go('friends')", press('rt', 'rt')], wait: 1800 },
  { name: 'profile', walk: { rows: 4 }, steps: ["Iris.app.go('profile')"], wait: 1800 },
  { name: 'profile-scrolled', steps: ["Iris.app.go('profile')", press('down', 'down')], wait: 1800 },
  { name: 'settings', walk: { rows: 4, cols: 3 }, steps: ["Iris.app.go('settings')"] },
  { name: 'theme-reactor', walk: { rows: 2 }, steps: ['Iris.app.S.theme = 0; Iris.app.apply()'] },
  { name: 'theme-reactor-library', walk: { rows: 3 }, steps: ['Iris.app.S.theme = 0; Iris.app.apply()', "Iris.app.go('library')"] },
  { name: 'theme-reactor-settings', steps: ['Iris.app.S.theme = 0; Iris.app.apply()', "Iris.app.go('settings')", press('right')] },
  { name: 'games-search', walk: { rows: 4, cols: 2 }, steps: ["Iris.app.go('settings')", 'irisGames.search()'], wait: 1500 },
  { name: 'settings-altstores', steps: ["Iris.app.go('settings')", press('down', 'down', 'down', 'down', 'right')] },
  { name: 'settings-discord', steps: ["Iris.app.go('settings')", press('down', 'down', 'down', 'down', 'down', 'down', 'right')] },
  {
    name: 'settings-experimental',
    steps: ["Iris.app.go('settings')", press('down', 'down', 'down', 'down', 'down', 'down', 'down', 'right')]
  },
  {
    name: 'settings-system',
    steps: ["Iris.app.go('settings')", press('down', 'down', 'down', 'down', 'down', 'down', 'down', 'down', 'right')]
  },
  { name: 'discord-voice', walk: { rows: 4 }, steps: ['irisDiscord.open()', press('down')], wait: 700 },
  { name: 'discord-volume', steps: ['irisDiscord.open()', press('down', 'down', 'left', 'left')], wait: 700 },
  { name: 'discord-servers', steps: ['irisDiscord.open()', press('lt'), 'new Promise(r => setTimeout(r, 600))', press('down')], wait: 900 },
  {
    name: 'discord-channels',
    steps: [
      'irisDiscord.open()',
      press('lt'),
      'new Promise(r => setTimeout(r, 400))',
      press('a'),
      'new Promise(r => setTimeout(r, 400))',
      press('down')
    ],
    wait: 1200
  },
  { name: 'message-osk', steps: ["Iris.app.go('friends')", press('down', 'x'), "irisOSK.open(document.getElementById('svx'))"], wait: 1800 }
].filter(s => !only.length || only.includes(s.name));

const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- Comparison ----------
function diff(a, b) {
  const A = a.toBitmap(),
    B = b.toBitmap(),
    sz = a.getSize();
  if (b.getSize().width !== sz.width || b.getSize().height !== sz.height) return { pct: 100, n: -1 };
  let n = 0;
  for (let y = 0; y < sz.height; y++) {
    for (let x = 0; x < sz.width; x++) {
      if (y < 140 && x > 1380) continue; // clock, controller display and avatar at the top right
      const i = (y * sz.width + x) * 4;
      if (Math.abs(A[i] - B[i]) > 8 || Math.abs(A[i + 1] - B[i + 1]) > 8 || Math.abs(A[i + 2] - B[i + 2]) > 8) n++;
    }
  }
  return { n, pct: (100 * n) / (sz.width * sz.height) };
}

module.exports = { SCENES };

if (app)
  app.whenReady().then(async () => {
    fs.mkdirSync(outDir, { recursive: true });
    const win = new BrowserWindow({
      width: 1920,
      height: 1080,
      show: false,
      frame: false,
      useContentSize: true,
      // own session only in memory: localStorage (e.g. favorites via X) does not persist from one run to the next
      webPreferences: { offscreen: true, preload: path.join(__dirname, 'shot-preload.js'), contextIsolation: true, partition: 'iris-shot' }
    });
    const errors = [];
    win.webContents.on('console-message', (e, level, message) => {
      const m = typeof level === 'object' ? level : { level, message }; // newer Electron versions return an object
      if ((m.level === 'error' || m.level >= 3) && !/Electron Security Warning|Insecure Content-Security-Policy/.test(String(m.message)))
        errors.push(String(m.message).slice(0, 200));
    });
    let failed = 0;
    for (const scene of SCENES) {
      errors.length = 0;
      await win.loadFile(path.join(ROOT, 'src', scene.page || 'index.html'));
      await sleep(500);
      // the test session is always a first start: put the guided setup away, the scenes "setup…" open it themselves
      await win.webContents
        .executeJavaScript('Iris.boot.boot && Iris.boot.skipBoot(); Iris.setup.dismiss && Iris.setup.dismiss()')
        .catch(() => {});
      for (const step of scene.steps) {
        await win.webContents.executeJavaScript(step);
        await sleep(250);
      }
      await sleep(scene.wait || 900);
      const img = await win.webContents.capturePage();
      const file = path.join(outDir, scene.name + '.png');
      fs.writeFileSync(file, img.toPNG());
      let line = (mode === 'compare' ? '' : 'saved ') + scene.name;
      if (mode === 'compare') {
        const base = path.join(baseDir, scene.name + '.png');
        if (!fs.existsSync(base)) {
          line += '  NO BASELINE';
          failed++;
        } else {
          const d = diff(img, nativeImage.createFromPath(base));
          line += `  ${d.pct.toFixed(3)} % different`;
          if (d.pct > 0.05) {
            line += '  <-- DIFFERENCE';
            failed++;
          }
        }
      }
      if (errors.length) {
        line += `  ERROR IN THE CONSOLE: ${errors[0]}`;
        failed++;
      }
      const check = js => win.webContents.executeJavaScript(js).catch(e => [{ el: 'glow check', box: String(e.message), side: '', px: 0 }]);
      const cut = await check(GLOW.source);
      // walk: move through the view as a player would (row by row to the right and back) and check what is selected
      // after every move, where the view really puts it (rows scroll, grids move)
      if (scene.walk) {
        const seen = new Set(cut.map(c => c.el + c.box + c.side));
        for (let row = 0; row < (scene.walk.rows || 4); row++) {
          for (const dir of ['right', 'left']) {
            for (let k = 0; k < (scene.walk.cols || 9); k++) {
              await win.webContents.executeJavaScript(`Iris.app.act('${dir}')`);
              await sleep(120);
              for (const c of await check(GLOW.focused)) {
                const key = c.el + c.box + c.side;
                if (!seen.has(key)) {
                  seen.add(key);
                  cut.push(Object.assign(c, { at: 'row ' + (row + 1) + ', ' + dir + ' ' + (k + 1) }));
                }
              }
            }
          }
          await win.webContents.executeJavaScript(`Iris.app.act('down')`);
          await sleep(200);
        }
      }
      if (cut.length) {
        line += `  GLOW CUT OFF (${cut.length})`;
        failed++;
      }
      console.log(line);
      for (const c of cut) console.log(`    ${c.el}  cut by ${c.box}  ${c.side} ${c.px}px${c.at ? '  (walk: ' + c.at + ')' : ''}`);
    }
    app.exit(failed ? 1 : 0);
  });
