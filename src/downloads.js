// Downloads of all sources in one place: downloads from the Iris browser and those of the modules (Steam installs and updates,
// Altstore/TorBox with unpacking and installing, itch.io, Recomps). The store list (store-hub.js) shows them as a row below the stores.
//   irisDownloads.list()        running downloads and those finished in this session, newest first
//   irisDownloads.onChange(fn)  fn() on every change
//   irisDownloads.actions(it)   [[text, function, description], …] for the menu (A)
//   irisDownloads.watch(fn)     fn() tells whether the row is visible right now (modules then ask more often, Altstore: TorBox every 4 s instead of 20 s)
//   irisDownloads.fast()        is it visible? (for modules)
//   irisDownloads.poll()        look right away: modules (Iris.mods 'downloadsPoll', e.g. Steam updates)
//   irisDownloads.put(key, it, show?), .drop(key), .say(r, ok), .mb(n), .eta(s)   for modules; actions through Iris.mods ('downloadActions', 'fixed' = no Remove)
// Entry: { key, src, name, text, p (0…1 or null), cls: go | wait | ok | bad, active, t (place in the order) }
// Finished entries only appear if they were active in this session (otherwise every old download would be here).
(function () {
  // from other files of the UI (namespace Iris, see util.js)
  var { toast } = Iris.app;

  var N = window.irisNative;
  if (!N) return;
  var invoke = N.invoke,
    listen = N.listen;
  var ITEMS = {},
    subs = [],
    seen = {},
    seq = 0, // order: counts up when an entry is new or becomes active again
    visible = function () {
      return false;
    };

  function mb(n) {
    return n >= 1073741824
      ? (n / 1073741824).toFixed(1) + ' GB'
      : n >= 1048576
        ? Math.round(n / 1048576) + ' MB'
        : Math.round((n || 0) / 1024) + ' KB';
  }
  function eta(s) {
    return s >= 3600
      ? Math.floor(s / 3600) + ' h ' + Math.floor((s % 3600) / 60) + ' min'
      : s >= 60
        ? Math.floor(s / 60) + ' min'
        : Math.round(s) + ' s';
  }
  function say(r, ok) {
    if (r && r.error) toast(r.error);
    else if (ok) toast(ok);
  }
  function changed() {
    subs.forEach(function (fn) {
      try {
        fn();
      } catch (e) {}
    });
  }
  // show: list it even if it never ran in this session (e.g. a pending Steam update)
  function put(key, it, show) {
    var was = ITEMS[key];
    if (it.active || show) seen[key] = true;
    if (!it.active && !seen[key]) {
      if (was) {
        delete ITEMS[key];
        changed();
      }
      return;
    } // old entry, finished long ago
    it.key = key;
    // Place in the order: new or active again = to the front, otherwise it stays. Formerly a running
    // entry got the clock time on every query (every 1.5 s), and two running downloads swapped places depending on the millisecond.
    it.t = !was || (it.active && !was.active) ? ++seq : was.t;
    var a = JSON.stringify([it.text, it.p, it.cls, it.active, it.name]),
      b = was && JSON.stringify([was.text, was.p, was.cls, was.active, was.name]);
    ITEMS[key] = it;
    if (a !== b) changed();
  }
  function drop(key) {
    if (ITEMS[key]) {
      delete ITEMS[key];
      changed();
    }
  }

  // ---------- Iris-Browser (browser.js → 'browser-download') ----------
  listen('browser-download', function (d) {
    if (!d || !d.id) return;
    var key = 'web:' + d.id,
      prog = d.state === 'progress',
      p = d.total ? Math.min(1, d.received / d.total) : null;
    var t = prog
      ? 'Downloading · ' + mb(d.received) + (d.total ? ' of ' + mb(d.total) : '')
      : d.state === 'completed'
        ? 'Saved in Downloads\\Iris'
        : d.state === 'cancelled'
          ? 'Canceled'
          : 'Failed';
    put(key, {
      src: 'Browser',
      name: d.name,
      text: t,
      p: prog ? p : d.state === 'completed' ? 1 : null,
      cls: prog ? 'go' : d.state === 'completed' ? 'ok' : 'bad',
      active: prog,
      id: d.id,
      state: d.state
    });
  });

  // ---------- Actions (menu on A) ----------
  function actions(it) {
    var l = [];
    var mod = Iris.mods.any('downloadActions', it, l);
    if (mod === 'fixed') return l; // e.g. a pending Steam update cannot be removed from the list
    if (mod) {
      // Entry of a module (Steam, Altstore, itch.io, Recomps): the module has put its actions into l
    } else if (it.src === 'Browser') {
      if (it.state === 'progress')
        l.push([
          'Cancel download',
          function () {
            invoke('browser_download_cancel', { id: it.id }).then(say);
          }
        ]);
      if (it.state === 'completed') {
        if (/\.(exe|msi)$/i.test(it.name))
          l.push([
            'Run it now',
            function () {
              invoke('browser_download_run', { id: it.id }).then(say);
            },
            'Windows may ask for permission'
          ]);
        l.push([
          'Show in folder',
          function () {
            invoke('browser_download_show', { id: it.id }).then(say);
          }
        ]);
      }
    }
    if (!it.active)
      l.push([
        'Remove from this list',
        function () {
          delete seen[it.key];
          drop(it.key);
        }
      ]);
    return l;
  }

  window.irisDownloads = {
    list: function () {
      return Object.keys(ITEMS)
        .map(function (k) {
          return ITEMS[k];
        })
        .sort(function (a, b) {
          return b.active - a.active || b.t - a.t;
        });
    },
    onChange: function (fn) {
      subs.push(fn);
    },
    actions: actions,
    // for modules (e.g. src/modules/itch/itch-ui.js): set/remove own entries, display helpers
    put: put,
    drop: drop,
    say: say,
    mb: mb,
    eta: eta,
    watch: function (fn) {
      visible = fn;
    },
    fast: function () {
      return visible();
    },
    poll: function () {
      Iris.mods.call('downloadsPoll');
    }
  };
})();
