// Module Recomps in the Iris UI: tile in the store list and entries in the Downloads row (event
// recomps-progress). The page itself is in recomp-view.js (K.views.recomp, window.irisRecomps), the main process part in
// main/modules/recomps/. Connected through Iris.mods (util.js); formerly in store-hub.js and downloads.js.
(function () {
  var N = window.irisNative;
  var DL = window.irisDownloads;
  if (!N || !DL) return;
  var invoke = N.invoke,
    listen = N.listen;

  // ---------- Tile in the store list (store-hub.js) ----------
  var STORE = {
    id: 'recomp',
    order: 40, // after Steam, Altstore and itch.io
    view: 'recomp',
    name: 'Recomps',
    src: 'Recomps', // badge on the downloads
    c: ['#10302A', '#1FA37A'],
    sub: function () {
      return 'Console classics as native PC games · bring your own copy';
    }
  };

  // ---------- Downloads row (downloads.js, event recomps-progress from recomps.js) ----------
  listen('recomps-progress', function (s) {
    if (!s || !s.id) return;
    var key = 'recomp:' + s.id,
      a = window.irisRecomps
        ? irisRecomps.apps().filter(function (x) {
            return x.id === s.id;
          })[0]
        : null;
    var name = a ? a.game : s.id,
      busy = /^(resolving|downloading|verifying|extracting|preparing)$/.test(s.phase),
      t,
      cls = 'go',
      p = null;
    if (s.phase === 'resolving') {
      t = 'Looking for the download…';
      cls = 'wait';
    } else if (s.phase === 'downloading') {
      p = s.total ? s.p : null;
      t =
        'Downloading' +
        (s.total ? ' · ' + Math.round(s.p * 100) + ' % of ' + DL.mb(s.total) : '') +
        (s.speed ? ' · ' + DL.mb(s.speed) + '/s' : '') +
        (s.eta ? ' · ' + DL.eta(s.eta) + ' left' : '');
    } else if (s.phase === 'verifying') {
      t = 'Checking the download…';
      p = 1;
    } else if (s.phase === 'extracting') {
      t = 'Unpacking…';
      p = 1;
    } else if (s.phase === 'preparing') {
      t = 'Preparing the game…' + (s.line ? ' · ' + s.line : '');
    } else if (s.needsPrep && s.phase === 'installed') {
      t = 'Downloaded · open the game in Recomps to prepare it';
      p = 1;
      cls = 'ok';
    } else if (s.done || s.phase === 'installed') {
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
    DL.put(key, { src: 'Recomps', name: name, text: t, p: p, cls: cls, active: busy, id: s.id, phase: s.phase, step: s.step });
  });
  // Actions of a recomp entry (A in the Downloads row); true = the entry belongs to this module
  function downloadActions(it, l) {
    if (it.src !== 'Recomps') return false;
    if (it.active)
      l.push([
        'Cancel',
        function () {
          invoke('recomps_cancel', { id: it.id }).then(DL.say);
        }
      ]);
    else if (it.phase === 'error')
      l.push([
        'Try again',
        function () {
          invoke(it.step === 'prepare' ? 'recomps_prepare' : 'recomps_install', { id: it.id }).then(DL.say);
        },
        it.step === 'prepare' ? 'Runs the preparation again' : 'Continues where the download stopped'
      ]);
    return true;
  }

  // ---------- Hooks into the core (Iris.mods, util.js) ----------
  Iris.mods.add({
    id: 'recomps',
    stores: function () {
      return STORE;
    },
    downloadActions: downloadActions
  });
})();
