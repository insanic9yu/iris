// Module itch.io in the Iris UI: tile in the store list, entries in the Downloads row, rows under
// Settings → Stores and its own defaults. The store itself is in itch-view.js (K.views.itch), the
// main process part in main/modules/itch/. Connected through Iris.mods (util.js); formerly in store-hub.js, downloads.js and settings.js.
(function () {
  // from other files of the UI (namespace Iris, see util.js)
  var { toast } = Iris.app;

  // Own settings: add the defaults (Reset in Settings uses DEF)
  var DEF = Iris.app.DEF,
    S0 = Iris.app.S;
  if (DEF.itchArt === undefined) DEF.itchArt = 0; // covers of installed games: 0 itch.io first, 1 SteamGridDB first (read by the main process)
  if (DEF.itchPad === undefined) DEF.itchPad = 0; // store: 0 only games with controller, 1 all
  if (S0.itchArt == null) S0.itchArt = 0;
  if (S0.itchPad == null) S0.itchPad = 0;

  var N = window.irisNative;
  if (!N) return;
  var invoke = N.invoke,
    listen = N.listen;
  var hasKey; // itch.io API key set? (undefined until the main process has answered)

  function state(done) {
    invoke('itch_state')
      .then(function (r) {
        if (r && typeof r.hasKey === 'boolean') {
          hasKey = r.hasKey;
          done();
        }
      })
      .catch(function () {});
  }

  // ---------- Tile in the store list (store-hub.js) ----------
  var STORE = {
    id: 'itch',
    order: 30, // after Steam and Altstore, before Recomps
    view: 'itch',
    name: 'itch.io',
    src: 'itch.io', // badge on the downloads
    c: ['#5C1420', '#FA5C5C'],
    sub: function () {
      return 'Indie games · free ones install right here' + (hasKey === false ? ' (add your itch.io key in Settings to install)' : '');
    },
    refresh: state
  };

  // ---------- Downloads row (downloads.js, event itch-progress from itch.js) ----------
  var DL = window.irisDownloads;
  function itchItem(j) {
    if (!j || !j.url || !DL) return;
    var key = 'itch:' + j.url;
    if (j.phase === 'uninstalled') {
      DL.drop(key);
      return;
    }
    var busy = /^(queued|downloading|extracting)$/.test(j.phase),
      t,
      cls = 'go',
      p = null;
    if (j.phase === 'queued') {
      t = 'Waiting…';
      cls = 'wait';
    } else if (j.phase === 'downloading') {
      p = j.total ? j.p : null;
      t = j.note
        ? 'Downloading · ' + j.note
        : 'Downloading' +
          (j.total ? ' · ' + Math.round(j.p * 100) + ' % of ' + DL.mb(j.total) : j.got ? ' · ' + DL.mb(j.got) : '…') +
          (j.speed ? ' · ' + DL.mb(j.speed) + '/s' : '') +
          (j.eta ? ' · ' + DL.eta(j.eta) + ' left' : '');
    } else if (j.phase === 'extracting') {
      t = 'Unpacking…';
      p = 1;
    } else if (j.phase === 'installed') {
      t = 'Installed' + (j.added ? ' · in your library' : '');
      p = 1;
      cls = 'ok';
    } else if (j.phase === 'error') {
      t = 'Failed: ' + j.error;
      cls = 'bad';
    } else if (j.phase === 'canceled') {
      t = 'Canceled';
      cls = 'bad';
    } else return;
    DL.put(key, { src: 'itch.io', name: j.name || 'itch.io game', text: t, p: p, cls: cls, active: busy, url: j.url, phase: j.phase });
  }
  listen('itch-progress', itchItem);
  // At start: what is already running
  invoke('itch_installs')
    .then(function (r) {
      ((r && r.items) || []).forEach(function (j) {
        if (/^(queued|downloading|extracting)$/.test(j.phase)) itchItem(j);
      });
    })
    .catch(function () {});
  // Actions of an itch.io entry (A in the Downloads row); true = the entry belongs to this module
  function downloadActions(it, l) {
    if (it.src !== 'itch.io') return false;
    if (/^(queued|downloading|extracting)$/.test(it.phase))
      l.push([
        'Cancel install',
        function () {
          invoke('itch_cancel', { url: it.url }).then(function (r) {
            DL.say(r, 'Install canceled');
          });
        }
      ]);
    if (it.phase === 'installed')
      l.push([
        'Open game folder',
        function () {
          invoke('itch_show', { url: it.url }).then(DL.say);
        }
      ]);
    return true;
  }

  // ---------- Rows under Settings → Stores (settings.js) ----------
  function storeSettings() {
    return [
      { t: 'head', l: 'itch.io' },
      {
        k: 'itchkey',
        t: 'action',
        l: 'API key',
        d: hasKey
          ? 'A key is set. Games from the itch.io store install into C:\\Games\\itch'
          : 'Needed to install itch.io games and for full search (itch.io → Settings → API keys). Stored encrypted on this PC',
        b: hasKey ? ['Change', 'Remove'] : ['Add key'],
        danger: hasKey ? [false, true] : [false]
      },
      {
        k: 'itchPad',
        t: 'choice',
        l: 'Controller games only',
        d: 'Show only games whose developers list gamepad or Xbox controller support. Also in the itch.io store under Y',
        o: ['On', 'Off']
      },
      {
        k: 'itchArt',
        t: 'choice',
        l: 'Covers',
        d: 'Which cover installed itch.io games get. The other one is used when the first has none. Change it for one game under Edit game',
        o: ['itch.io cover', 'SteamGridDB']
      }
    ];
  }
  // true = done (Settings redraws), 'stay' = done, do not redraw
  function settingRun(r, j, again) {
    if (r.k !== 'itchkey') return false;
    if (j === 0) {
      if (window.irisItch)
        irisItch.askKey(function () {
          if (window.irisSettings) irisSettings.refresh();
        });
      return 'stay';
    }
    invoke('itch_clear_key').then(function () {
      hasKey = false;
      toast('itch.io key removed');
      again();
    });
    return true;
  }

  // ---------- Row and page in the guided setup (setup.js) ----------
  var KEYS = 'https://itch.io/user/settings/api-keys';
  function setupOpen(ctx) {
    ctx.push({
      kick: 'itch.io · API key',
      title: 'Your itch.io\nkey',
      text: 'Needed to install itch.io games and for the full search. It is stored encrypted on this PC.',
      view: function () {
        return {
          html: Iris.setup.qrBox(Iris.setup.qr(KEYS), 'Scan, sign in and choose<br><b>Generate new API key</b>.') + Iris.setup.phoneHint(),
          items: [
            {
              label: hasKey ? 'Change the key' : 'Enter the key',
              primary: true,
              run: function () {
                if (window.irisItch)
                  irisItch.askKey(function (ok) {
                    if (!ok) return;
                    hasKey = true;
                    ctx.top();
                  });
              }
            }
          ]
        };
      }
    });
  }
  function setupExtra() {
    return {
      order: 30,
      label: 'itch.io',
      color: '#fa5c5c',
      desc: 'Indie games, installed right from Iris',
      status: function () {
        return hasKey ? { text: '✓ Connected', ok: true } : { text: 'Set up · 1 min' };
      },
      refresh: state,
      open: setupOpen
    };
  }

  // ---------- Hooks into the core (Iris.mods, util.js) ----------
  Iris.mods.add({
    id: 'itch',
    setupExtra: setupExtra,
    stores: function () {
      return STORE;
    },
    downloadActions: downloadActions,
    storeSettings: storeSettings,
    settingsRefresh: state,
    settingRun: settingRun
  });
})();
