// Module Altstore in the Iris UI: tile in the store list, TorBox entries in the Downloads row (with unpacking
// and installing), rows under Settings → Stores. The store itself is in altstore-view.js (K.views.altstore, downloader texts
// irisAltDl), the key dialog in torbox-key.js, the main process part in main/modules/altstore/. Connected through Iris.mods
// (util.js); formerly in store-hub.js, downloads.js and settings.js. Loads after itch-ui.js: its rows in Settings → Stores
// come after those of itch.io, right before "Downloads folder" and "Clear downloads" of the core.
(function () {
  // from other files of the UI (namespace Iris, see util.js)
  var { go, toast } = Iris.app;

  var N = window.irisNative;
  if (!N) return;
  var invoke = N.invoke,
    listen = N.listen;
  var scrapers = [], // { id, name } of the installed scrapers (altstores_scrapers)
    nScrapers = -1, // for the tile: -1 = no answer yet
    tb = { hasKey: false }; // TorBox key set?

  // ---------- Tile in the store list (store-hub.js) ----------
  var STORE = {
    id: 'altstore',
    order: 20, // after Steam, before itch.io and Recomps
    view: 'altstore',
    name: 'Altstore',
    src: 'Altstore', // badge on the downloads
    c: ['#2A1240', '#7B3FB0'],
    sub: function () {
      var n = nScrapers;
      return (
        (n < 0 ? 'Your scrapers' : n === 0 ? 'No scraper installed yet' : n + (n === 1 ? ' scraper' : ' scrapers')) +
        ' · downloads through TorBox'
      );
    },
    refresh: function (done) {
      invoke('altstores_scrapers')
        .then(function (r) {
          if (!r || !Array.isArray(r.scrapers)) return;
          nScrapers = r.scrapers.length;
          done();
        })
        .catch(function () {});
    }
  };

  // ---------- Downloads row (downloads.js; torbox_list, texts as in the downloader, altstore-view.js) ----------
  var DL = window.irisDownloads;
  var tbTimer = null,
    mine = {}; // keys of our own entries in the row
  function tbActive(d, f) {
    var l = d.local,
      su = d.setup;
    if (su && /^(queued|extracting|installing|uninstalling)$/.test(su.phase)) return true;
    if (l && /^(starting|downloading|paused)$/.test(l.state)) return true;
    if (d.auto && /^(downloading|meta|queued|stalled|ready)$/.test(d.state)) return true;
    return f.cls === 'bad' && !!(l || su);
  }
  // every 20 s, while the row is visible every 4 s (DL.fast)
  function pollTorbox() {
    if (!DL) return;
    clearTimeout(tbTimer);
    var next = function () {
      tbTimer = setTimeout(pollTorbox, DL.fast() ? 4000 : 20000);
    };
    invoke('torbox_list')
      .then(function (r) {
        if (r && r.error) return; // e.g. no TorBox key yet: try again later
        var keep = {};
        ((r && r.items) || []).forEach(function (d) {
          var key = 'tb:' + d.key,
            f = window.irisAltDl ? irisAltDl(d) : { t: d.state, p: d.progress, cls: 'wait' };
          keep[key] = 1;
          mine[key] = 1;
          // not active and never active in this session: put leaves it out (or removes it)
          DL.put(key, {
            src: 'Altstore',
            name: d.name,
            text: f.t,
            p: f.p == null ? null : f.p,
            cls: f.cls === 'ready' ? 'wait' : f.cls,
            active: tbActive(d, f),
            d: d,
            a: f.a
          });
        });
        Object.keys(mine).forEach(function (k) {
          if (!keep[k]) {
            delete mine[k];
            DL.drop(k);
          }
        }); // deleted at TorBox
      })
      .catch(function () {})
      .then(next);
  }
  listen('repack-progress', function () {
    clearTimeout(tbTimer);
    tbTimer = setTimeout(pollTorbox, 300);
  }); // unpacking/installing: look right away
  setTimeout(pollTorbox, 1500); // at start: what is already running

  // Actions of an Altstore entry (A in the Downloads row); true = the entry belongs to this module
  function downloadActions(it, l) {
    if (it.src !== 'Altstore') return false;
    var say = DL.say,
      d = it.d,
      a = { kind: d.kind, id: d.id },
      loc = d.local || {};
    if (/^(starting|downloading)$/.test(loc.state))
      l.push([
        'Pause',
        function () {
          invoke('torbox_pause', a).then(function (r) {
            say(r, 'Paused');
            pollTorbox();
          });
        }
      ]);
    if (loc.state === 'paused' || loc.state === 'error' || (!loc.state && d.state === 'ready'))
      l.push([
        loc.state ? 'Resume' : 'Save to this PC',
        function () {
          invoke('torbox_download', a).then(function (r) {
            say(r, 'Saving to Downloads\\Iris…');
            pollTorbox();
          });
        }
      ]);
    if (it.a === 'install')
      l.push([
        'Install again',
        function () {
          invoke('repack_install', { kind: d.kind, id: d.id }).then(function (r) {
            say(r, 'Installing ' + d.name + '…');
            pollTorbox();
          });
        }
      ]);
    if (/^(starting|downloading|paused)$/.test(loc.state))
      l.push([
        'Cancel download',
        function () {
          invoke('torbox_cancel', a).then(function (r) {
            say(r, 'Download canceled');
            pollTorbox();
          });
        },
        'Deletes the partly saved files'
      ]);
    if (loc.state === 'done')
      l.push([
        'Show in folder',
        function () {
          invoke('torbox_show', a).then(say);
        }
      ]);
    l.push([
      'Open the Altstore downloader',
      function () {
        window.irisStoreWant = 'altstore';
        if (window.irisViewKit && Iris.app.view === 'store') irisViewKit.openStore('altstore');
        else go('store');
      }
    ]);
    return true;
  }

  // ---------- Rows under Settings → Stores (settings.js) ----------
  function storeSettings() {
    return [
      { t: 'head', l: 'Altstore' },
      {
        t: 'info',
        l: 'Scrapers',
        v: scrapers.length
          ? scrapers
              .map(function (x) {
                return x.name;
              })
              .join(', ')
          : 'None installed (add a module to the “scrapers” folder of Iris)'
      },
      {
        k: 'tbkey',
        t: 'action',
        l: 'TorBox key',
        d: tb.hasKey
          ? 'A key is set. The Downloader tab in the Altstore sends links to your TorBox account and saves finished files in Downloads\\Iris'
          : 'Needed for downloads (API key from torbox.app → Settings). Stored encrypted on this PC',
        b: tb.hasKey ? ['Change', 'Remove'] : ['Add key'],
        danger: tb.hasKey ? [false, true] : [false]
      }
    ];
  }
  function settingsRefresh(again) {
    invoke('altstores_scrapers').then(function (r) {
      if (r && Array.isArray(r.scrapers)) {
        scrapers = r.scrapers;
        again();
      }
    });
    invoke('torbox_state').then(function (r) {
      if (r && typeof r.hasKey === 'boolean') {
        tb = r;
        again();
      }
    });
  }
  // true = done (Settings redraws), 'stay' = done, do not redraw
  function settingRun(r, j, again) {
    if (r.k !== 'tbkey') return false;
    if (j === 0) {
      if (window.irisTorbox)
        irisTorbox.askKey(function () {
          if (window.irisSettings) irisSettings.refresh();
        });
      return 'stay';
    }
    invoke('torbox_clear_key').then(function () {
      tb = { hasKey: false };
      toast('TorBox key removed');
      again();
    });
    return true;
  }

  // ---------- Hooks into the core (Iris.mods, util.js) ----------
  Iris.mods.add({
    id: 'altstore',
    stores: function () {
      return STORE;
    },
    downloadActions: downloadActions,
    downloadsPoll: pollTorbox, // the store list opens: fetch the TorBox state right away
    storeSettings: storeSettings,
    settingsRefresh: settingsRefresh,
    settingRun: settingRun
  });
})();
