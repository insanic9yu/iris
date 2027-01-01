// providers.js: provider list (built-in scanners, checks on registering, shared library scan, modules)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const P = require('../main/providers');

test('modules: activate, errors stay with the one module, start/stop, Steam online, Altstore, Discord, Spotify, itch.io and Recomps register their commands', () => {
  const logs = [],
    calls = [],
    channels = [];
  P.register({
    id: 'm-broken',
    api: 1,
    kinds: [],
    activate: () => {
      throw new Error('broken');
    }
  });
  P.register({
    id: 'm-ok',
    api: 1,
    kinds: [],
    activate: () => ({ start: () => calls.push('start'), stop: () => calls.push('stop') })
  });
  P.register({
    id: 'm-stopfails',
    api: 1,
    kinds: [],
    activate: () => ({
      stop: () => {
        throw new Error('x');
      }
    })
  });
  // Downloader: complete, incomplete (missing from the list), busy throws (counts as "no")
  P.register({
    id: 'd-ok',
    api: 1,
    kinds: ['downloader'],
    activate: () => ({
      downloader: { busy: () => true, keyForExe: exe => (exe === 'C:/x.exe' ? 'k1' : null), uninstall: k => ({ removed: k }) }
    })
  });
  P.register({ id: 'd-half', api: 1, kinds: ['downloader'], activate: () => ({ downloader: { busy: () => false } }) });
  P.register({
    id: 'd-throws',
    api: 1,
    kinds: ['downloader'],
    activate: () => ({
      downloader: {
        busy: () => {
          throw new Error('x');
        },
        keyForExe: () => null,
        uninstall: () => ({})
      }
    })
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-prov-'));
  const custom = [];
  const reg = ch => channels.push(ch);
  const m = P.activate({
    dataDir: () => dir,
    safeStorage: { isEncryptionAvailable: () => false },
    log: (...a) => logs.push(a.join(' ')),
    ipcMain: { handle: reg },
    handle: reg,
    send: () => {},
    overlayPost: () => {},
    openInIris: () => {},
    openExternal: () => Promise.resolve(),
    clipboard: { writeText: () => {} },
    downloadsDir: () => path.join(dir, 'dl'),
    library: { addCustom: l => custom.push(...l), customGame: () => null, customIdByExe: () => '', remove: () => {} },
    artwork: { setFallback: () => {} },
    settings: () => ({}),
    showInIris: () => {},
    showFile: () => {},
    store: { search: () => Promise.resolve([]) },
    bringToFront: () => {}
  });
  assert.ok(m.active.includes('spotify') && m.active.includes('m-ok') && !m.active.includes('m-broken'));
  assert.ok(logs.some(l => /m-broken failed to activate/.test(l)));
  assert.ok(channels.includes('spotify_state') && channels.includes('spotify_control') && channels.includes('spotify_game'));
  assert.ok(m.active.includes('itch'), logs.join(' | '));
  assert.ok(m.active.includes('discord') && channels.includes('discord_state') && channels.includes('discord_join'));
  assert.ok(m.get('discord') && typeof m.get('discord').state === 'function'); // for the phone server
  assert.ok(m.active.includes('steam-online'), logs.join(' | '));
  assert.ok(
    ['store_home', 'steam_state', 'steam_friends', 'steam_install', 'steam_app_cmd', 'steam_updates', 'open_steam'].every(c =>
      channels.includes(c)
    )
  );
  assert.ok(['owned', 'startInstall'].every(f => typeof m.get('steam-online')[f] === 'function')); // for the phone server
  assert.ok(m.active.indexOf('steam-online') < m.active.indexOf('altstore')); // starts and stops before the other built-in modules, as formerly in main.js
  assert.strictEqual(m.get('spotify'), null); // gives nothing under exports
  assert.strictEqual(m.get('doesnotexist'), null);
  assert.ok(['itch_state', 'itch_browse', 'itch_install', 'itch_uninstall', 'itch_installs'].every(c => channels.includes(c)));
  assert.ok(m.active.includes('altstore'), logs.join(' | '));
  assert.ok(['altstores_browse', 'torbox_list', 'repack_install', 'repack_cancel', 'repack_show'].every(c => channels.includes(c)));
  assert.ok(!channels.includes('downloads_clear') && !channels.includes('repack_game_state')); // stay in the core (ipc-downloads.js)
  const dls = m.downloaders();
  const ids = dls.map(d => d.id);
  assert.ok(ids.indexOf('altstore') < ids.indexOf('itch') && ids.indexOf('itch') < ids.indexOf('recomps')); // asks for installed games before itch.io (as repack.js did before)
  assert.deepStrictEqual(dls.map(d => d.id).sort(), ['altstore', 'apps', 'd-ok', 'd-throws', 'itch', 'recomps']);
  assert.ok(logs.some(l => /d-half failed to activate .*downloader/.test(l)));
  const ok = dls.find(d => d.id === 'd-ok'),
    bad = dls.find(d => d.id === 'd-throws'),
    it = dls.find(d => d.id === 'itch');
  assert.strictEqual(ok.keyForExe('C:/x.exe'), 'k1');
  assert.deepStrictEqual(ok.uninstall('k1'), { removed: 'k1' });
  assert.strictEqual(bad.busy(), false);
  assert.ok(logs.some(l => /d-throws busy failed/.test(l)));
  assert.strictEqual(it.busy(), false); // nothing downloading
  assert.ok(!it.keyForExe('C:/not-from-itch.exe'));
  const as = dls.find(d => d.id === 'altstore');
  assert.strictEqual(as.busy(), false);
  assert.ok(!as.keyForExe('C:/not-installed.exe'));
  as.forgetFiles(path.join(dir, 'dl')); // the Altstore has it; d-ok lacks it and it does nothing
  assert.strictEqual(ok.forgetFiles('x'), null);
  assert.deepStrictEqual(ok.argsFor('C:/x.exe'), []); // without argsFor: no launch arguments
  const rc = dls.find(d => d.id === 'recomps');
  assert.ok(['recomps_list', 'recomps_install', 'recomps_set_rom', 'recomps_open'].every(c => channels.includes(c)));
  assert.strictEqual(rc.busy(), false); // never downloads to Downloads\Iris
  assert.ok(!rc.keyForExe('C:/not-a-recomp.exe'));
  assert.deepStrictEqual(rc.argsFor('C:/not-a-recomp.exe'), []);
  const ap = dls.find(d => d.id === 'apps');
  assert.ok(['apps_list', 'apps_install', 'apps_cancel', 'apps_uninstall', 'apps_open'].every(c => channels.includes(c)));
  assert.ok(ids.indexOf('recomps') < ids.indexOf('apps')); // last downloader
  assert.strictEqual(ap.busy(), false); // installers go into the data folder, never to DownloadsIris
  assert.ok(!ap.keyForExe('C:/not-an-app.exe'));
  m.start();
  m.stop();
  assert.deepStrictEqual(calls, ['start', 'stop']);
  assert.deepStrictEqual(custom, []); // Altstore and itch.io: nothing installed yet
  assert.ok(logs.some(l => /m-stopfails stop failed/.test(l)));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('activate without a function is refused', () => {
  assert.throws(() => P.register({ id: 'm-bad', api: 1, kinds: [], activate: 'no' }), /activate is not a function/);
  assert.throws(() => P.register({ id: 'm-empty', api: 1, kinds: [] }), /unknown kind/);
  assert.throws(() => P.register({ id: 'd-noact', api: 1, kinds: ['downloader'] }), /downloader needs activate/);
});

test('built-in library providers in a fixed order', () => {
  assert.deepStrictEqual(
    P.list('library').map(p => p.id),
    ['steam', 'epic', 'gog', 'ubisoft', 'xbox']
  );
});

test('registering checks id, api, kind and scan', () => {
  assert.throws(() => P.register({ id: 'Bad Id', api: 1, kinds: ['library'], scan: () => [] }), /invalid id/);
  assert.throws(() => P.register({ id: 'x-api', api: 2, kinds: ['library'], scan: () => [] }), /api 2/);
  assert.throws(() => P.register({ id: 'x-kind', api: 1, kinds: ['voice'] }), /unknown kind/);
  assert.throws(() => P.register({ id: 'x-scan', api: 1, kinds: ['library'] }), /scan missing/);
  assert.throws(() => P.register({ id: 'steam', api: 1, kinds: ['library'], scan: () => [] }), /already registered/);
});

test('scanLibrary: an error of one provider does not disturb the others, duplicate IDs, sorting', async () => {
  // The built-in scanners find something on the test machine depending on what is installed; only what the test providers deliver is checked
  P.register({ id: 't-broken', api: 1, kinds: ['library'], scan: () => Promise.reject(new Error('broken')) });
  P.register({
    id: 't-throws',
    api: 1,
    kinds: ['library'],
    scan: () => {
      throw new Error('broken');
    }
  });
  P.register({ id: 't-junk', api: 1, kinds: ['library'], scan: () => 'no list' });
  P.register({
    id: 't-a',
    api: 1,
    kinds: ['library'],
    scan: async () => [
      { id: 'test:1', name: 'B', lastPlayed: 0 },
      { id: 'test:2', name: 'A', lastPlayed: 5 }
    ]
  });
  P.register({
    id: 't-b',
    api: 1,
    kinds: ['library'],
    scan: () => [
      { id: 'test:1', name: 'duplicate', lastPlayed: 9 },
      { id: 'test:3', name: 'A', lastPlayed: 0 }
    ]
  });
  const mine = (await P.scanLibrary()).filter(g => g.id.startsWith('test:'));
  assert.deepStrictEqual(
    mine.map(g => g.id + ' ' + g.name),
    ['test:2 A', 'test:3 A', 'test:1 B']
  );
});
