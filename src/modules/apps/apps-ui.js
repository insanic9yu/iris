// Module Iris Apps in the Iris UI: wide tile in the row "Apps" of the store list (section 'apps', store-hub.js) and
// entries in the Downloads row (event apps-progress). The page itself is in apps-view.js (K.views.apps, window.irisApps),
// the main process part in main/modules/apps/. Connected through Iris.mods (util.js).
(function () {
  var N = window.irisNative;
  var DL = window.irisDownloads;
  if (!N || !DL) return;
  var invoke = N.invoke,
    listen = N.listen;

  // ---------- Tile in the store list (store-hub.js) ----------
  var STORE = {
    id: 'apps',
    order: 50,
    section: 'apps', // own row "Apps" below the game stores
    view: 'apps',
    name: 'Iris Apps',
    src: 'Apps', // badge on the downloads
    c: ['#22184a', '#7a4dff'],
    sub: function () {
      var n = window.irisApps
        ? irisApps.apps().filter(function (a) {
            return a.state && a.state.installed;
          }).length
        : 0;
      return 'Open source apps for the couch: video, music, streaming' + (n ? ' · ' + n + ' installed' : '');
    },
    // the list once, so the tile can count the installed apps (cached in the main process)
    refresh: function (done) {
      if (window.irisApps && !irisApps.apps().length) irisApps.load(false, done);
    }
  };

  // ---------- Downloads row (downloads.js, event apps-progress from apps.js) ----------
  listen('apps-progress', function (s) {
    if (!s || !s.id) return;
    var key = 'app:' + s.id,
      a = window.irisApps
        ? irisApps.apps().filter(function (x) {
            return x.id === s.id;
          })[0]
        : null;
    var name = a ? a.name : s.id,
      busy = /^(downloading|verifying|installing|removing)$/.test(s.phase),
      t,
      cls = 'go',
      p = null;
    if (s.phase === 'downloading') {
      p = s.total ? s.p : null;
      t =
        'Downloading' +
        (s.total ? ' · ' + Math.round(s.p * 100) + ' % of ' + DL.mb(s.total) : '') +
        (s.speed ? ' · ' + DL.mb(s.speed) + '/s' : '') +
        (s.eta ? ' · ' + DL.eta(s.eta) + ' left' : '');
    } else if (s.phase === 'verifying') {
      t = 'Checking the download…';
      p = 1;
    } else if (s.phase === 'installing') {
      t = 'Installing…';
      p = 1;
    } else if (s.phase === 'removing') {
      t = 'Uninstalling…';
      cls = 'wait';
    } else if (s.done) {
      t = s.done === 'updated' ? 'Updated' : 'Installed · in your library';
      p = 1;
      cls = 'ok';
    } else if (s.phase === 'error') {
      t = 'Failed: ' + s.error;
      cls = 'bad';
    } else if (s.phase === 'canceled') {
      t = 'Canceled';
      cls = 'bad';
    } else {
      DL.drop(key);
      return;
    }
    DL.put(key, { src: 'Apps', name: name, text: t, p: p, cls: cls, active: busy, id: s.id, phase: s.phase });
  });
  // Actions of an app entry (A in the Downloads row); true = the entry belongs to this module
  function downloadActions(it, l) {
    if (it.src !== 'Apps') return false;
    if (it.active && it.phase === 'downloading')
      l.push([
        'Cancel',
        function () {
          invoke('apps_cancel', { id: it.id }).then(DL.say);
        }
      ]);
    else if (it.phase === 'error')
      l.push([
        'Try again',
        function () {
          invoke('apps_install', { id: it.id }).then(DL.say);
        }
      ]);
    return true;
  }

  // ---------- Hooks into the core (Iris.mods, util.js) ----------
  Iris.mods.add({
    id: 'apps',
    stores: function () {
      return STORE;
    },
    downloadActions: downloadActions
  });
})();
