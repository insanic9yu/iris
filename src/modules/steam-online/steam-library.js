// Module Steam online (UI): the Steam parts of the library, formerly in electron-bridge.js: games bought but not
// installed (Iris.library.OWN, sort "Not installed"), play time from the Steam account, running Steam downloads in the
// library (Iris.library.INST, placeholders with a progress bar), installing (installOwned) and the Steam entries in the
// options of a game (manager.js). The core calls in through the Iris.mods hooks 'playtime', 'libraryLoaded',
// 'libraryChanged', 'installGame', 'gameOptions' and 'gameOptionRun'; helpers of the core come from Iris.bridge.
(function () {
  var K = window.irisViewKit;
  if (!K || !K.steamHooks) return;
  var invoke = K.invoke,
    listen = K.listen;
  var { clean, hue } = Iris.util;
  var { G, toast } = Iris.app;
  var { INST, OWN, buildLib } = Iris.library;
  var B = Iris.bridge; // ago, loadFavs, toGame, restat, refreshAll, refreshView (electron-bridge.js)

  // ---------- Play time & "Recently played" ----------
  var steamTime = {}; // appid → { mins, last } from the Steam account
  function loadSteamTime() {
    invoke('steam_playtime').then(function (r) {
      if (!r || r.error || !r.games) return;
      steamTime = r.games;
      B.refreshAll();
    });
  }
  window.irisSteamChanged = function (s) {
    if (s && s.loggedIn) loadSteamTime();
    else {
      steamTime = {};
      B.refreshAll();
    }
  };

  // ---------- Steam games already bought but not installed ----------
  // List from the Steam account; installed games (steam:<appid> in the library) are filtered out.
  var ownRaw = null;
  function buildOwn() {
    var have = {};
    G.forEach(function (g) {
      if (/^steam:/.test(g.id)) have[g.id.slice(6)] = true;
    });
    OWN.length = 0;
    (ownRaw || []).forEach(function (x) {
      if (have[x.appid]) return;
      var h = hue(x.name);
      OWN.push({
        id: 'own:' + x.appid,
        appid: x.appid,
        own: true,
        t: clean(x.name),
        g: 'Steam',
        p: 'PC',
        h: h,
        grid: x.cover,
        hero: x.header,
        hrs: x.mins >= 6 ? Math.round(x.mins / 6) / 10 : 0,
        tmin: x.mins || 0,
        lp: x.last || 0,
        last: B.ago(x.last || 0),
        pct: 0,
        fav: false
      });
    });
  }
  window.irisLoadOwned = function (force) {
    Iris.library.ownState = 'loading';
    return invoke('steam_state').then(function (s) {
      if (!s || !s.loggedIn) {
        Iris.library.ownState = 'login';
        ownRaw = null;
        buildOwn();
        if (Iris.app.view === 'library' && Iris.library.lsort === 3) {
          buildLib();
          toast('Sign in to Steam first (Profile)');
        }
        return;
      }
      return invoke('steam_owned', { force: !!force })
        .then(function (r) {
          if (!r || r.error) {
            Iris.library.ownState = 'error';
            toast('Steam: ' + ((r && r.error) || 'no answer'));
          } else {
            ownRaw = r.games || [];
            Iris.library.ownState = 'ready';
          }
          buildOwn();
          if (Iris.app.view === 'library' && Iris.library.lsort === 3) buildLib();
        })
        .catch(function () {
          Iris.library.ownState = 'error';
          if (Iris.app.view === 'library' && Iris.library.lsort === 3) buildLib();
        });
    });
  };
  // Real cover addresses from the store (come after the list, see steam.js enrichOwned)
  listen('steam-owned-art', function (upd) {
    if (!upd || !ownRaw) return;
    ownRaw.forEach(function (x) {
      var u = upd[x.appid];
      if (u) {
        x.cover = u.cover;
        x.header = u.header;
      }
    });
    // Placeholders of running downloads still have their images from the old address
    G.forEach(function (g) {
      var u = g.installing && /^steam:/.test(g.id) ? upd[g.id.slice(6)] : null;
      if (u) {
        g.grid = u.cover;
        g.hero = u.header;
      }
    });
    buildOwn();
    if (Iris.app.view === 'library') buildLib();
  });
  // A game that is downloading right now is already in the library (not launchable, with a progress bar)
  function findG(id) {
    for (var i = 0; i < G.length; i++) if (G[i].id === id) return i;
    return -1;
  }
  window.irisAddInstalling = function (appid) {
    var id = 'steam:' + appid,
      i = findG(id);
    if (i > -1) {
      G[i].installing = true;
      return G[i];
    }
    var x = null;
    (ownRaw || []).forEach(function (o) {
      if (o.appid === appid) x = o;
    });
    if (!x) return null;
    var g = B.toGame(
      { id: id, name: x.name, store: 'Steam', uri: 'steam://rungameid/' + appid, dir: '', lastPlayed: 0, mins: x.mins || 0 },
      B.loadFavs()
    );
    g.installing = true;
    g.grid = x.cover;
    g.hero = x.header;
    G.push(g);
    B.restat();
    buildOwn();
    return g;
  };
  window.irisDropInstalling = function (appid) {
    var i = findG('steam:' + appid);
    if (i > -1 && G[i].installing) G.splice(i, 1);
    B.restat();
    buildOwn();
  };
  // Progress of running Steam installs (main process)
  listen('install-progress', function (m) {
    if (!m) return;
    var gi = findG('steam:' + m.appid),
      name = gi > -1 ? G[gi].t : 'Game';
    OWN.forEach(function (o) {
      if (o.appid === m.appid) name = o.t;
    });
    if (m.state === 'done') {
      delete INST[m.appid];
      irisDropInstalling(m.appid); // the real entry comes from the scan
      toast(name + ' is installed');
      window.irisRescan().then(function () {
        B.refreshView();
      });
    } else if (m.state === 'cancelled' || m.state === 'failed') {
      delete INST[m.appid];
      irisDropInstalling(m.appid);
      toast(m.state === 'failed' ? 'The download did not start' : 'Download canceled');
    } else if (m.state === 'removed') {
      // Uninstall done: out of "installed", back under "Not installed" (from the account)
      delete INST[m.appid];
      if (gi > -1) G.splice(gi, 1);
      B.restat();
      buildOwn();
      toast(name + ' was uninstalled');
    } else if (m.state === 'removefailed') {
      delete INST[m.appid];
      if (gi > -1) G[gi].removing = false;
      toast('Uninstalling ' + name + ' did not finish');
    } else {
      INST[m.appid] = m;
      irisAddInstalling(m.appid); // e.g. started from the phone
    }
    B.refreshView();
  });

  // Not installed Steam game: Steam opens its install dialog
  function installOwned(g) {
    if (!window.irisNative) {
      toast('Only available in the app');
      return;
    }
    if (INST[g.appid]) {
      toast(g.t + ' is already being installed');
      return;
    }
    INST[g.appid] = { state: 'waiting' };
    if (window.irisAddInstalling) irisAddInstalling(g.appid); // appears in the library right away
    var redraw = function () {
      if (Iris.app.view === 'library') buildLib();
    }; // also works from Stores → Steam → My games
    redraw();
    var undo = function () {
      delete INST[g.appid];
      if (window.irisDropInstalling) irisDropInstalling(g.appid);
      redraw();
    };
    invoke('steam_install', { appid: g.appid })
      .then(function (r) {
        if (r && r.error) {
          undo();
          toast('Could not install: ' + r.error);
          return;
        }
        toast(r.mode === 'direct' ? 'Download started: ' + g.t : 'Steam is asking you to confirm. Check the Steam window.');
      })
      .catch(function () {
        undo();
        toast('Could not install');
      });
  }

  // ---------- Options of a Steam game (manager.js, Y in the library) ----------
  // Entries carry mod: 'steam-online'; the core asks for a confirmation (confirm) before gameOptionRun.
  function gameOptions(g) {
    if (!g) return [];
    if (g.own) return [{ mod: 'steam-online', k: 'install', l: 'Install game', s: 'Downloads it with Steam' }];
    var sid = /^steam:/.test(g.id) ? +g.id.slice(6) : 0; // Steam AppID (0 = not a Steam game)
    if (!sid) return [];
    if (g.installing) {
      var paused = INST[sid] && INST[sid].state === 'paused';
      return [
        {
          mod: 'steam-online',
          k: paused ? 'resume' : 'pause',
          l: paused ? 'Resume download' : 'Pause download',
          s: 'Steam keeps the progress'
        },
        { mod: 'steam-online', k: 'cancel', l: 'Cancel download', s: 'Removes the partial download', danger: true, confirm: true }
      ];
    }
    if (g.removing) return [];
    return [
      { mod: 'steam-online', k: 'uninstall', l: 'Uninstall game', s: 'Deletes the game files from this PC', danger: true, confirm: true }
    ];
  }
  function gameOptionRun(o, g, c) {
    if (o.mod !== 'steam-online') return false;
    if (o.k === 'install') {
      c.close();
      installOwned(g);
      return true;
    }
    var sid = +g.id.slice(6);
    invoke('steam_app_cmd', { appid: sid, cmd: o.k }).then(function (r) {
      if (r && r.error) {
        toast(r.error);
        return;
      }
      if (o.k === 'pause' || o.k === 'resume') {
        INST[sid] = Object.assign({}, INST[sid], { state: o.k === 'pause' ? 'paused' : 'downloading' });
        toast(o.k === 'pause' ? 'Download paused' : 'Download resumed');
      } else if (o.k === 'cancel') {
        delete INST[sid];
        irisDropInstalling(sid);
        toast('Download canceled');
      } else {
        g.removing = true;
        INST[sid] = { state: 'removing' };
        toast('Uninstalling ' + g.t + '…');
      }
      c.closeAll();
      c.refresh();
    });
    return true;
  }
  K.installOwned = installOwned; // also Stores → Steam → My games (steam-store.js)

  // Tab Not installed in the library (library-view.js) and its entry in the options (manager.js)
  var notInstalled = {
    l: 'Not installed Steam games',
    s: 'Owned, not downloaded',
    load: function (force) {
      return window.irisLoadOwned(force);
    },
    empty: function () {
      var st = Iris.library.ownState;
      if (st === 'login') return 'Sign in to Steam (Profile) to see the games you own.';
      if (st === 'loading' || st === 'idle') return 'Loading your Steam games…';
      if (st === 'error') return 'Could not load your Steam games. Try again later.';
      return OWN.length || Iris.library.lq ? 'No games match your search.' : 'Everything you own on Steam is already installed.';
    }
  };

  Object.assign(K.steamHooks, {
    notInstalled: function () {
      return notInstalled;
    },
    // A on a game under "Not installed" (library-view.js)
    installGame: function (g) {
      if (!g.own) return false;
      installOwned(g);
      return true;
    },
    gameOptions: gameOptions,
    gameOptionRun: gameOptionRun,
    // { mins, last } of a Steam game from the account (electron-bridge.js stat)
    playtime: function (g) {
      return /^steam:/.test(g.id) ? steamTime[g.id.slice(6)] || null : null;
    },
    // after the first scan
    libraryLoaded: function () {
      invoke('steam_state').then(function (s) {
        if (s && s.loggedIn) loadSteamTime();
      });
      // Downloads that were still running when Iris last quit: watch them again
      G.forEach(function (g) {
        if (g.installing && /^steam:/.test(g.id)) invoke('steam_install_watch', { appid: +g.id.slice(6) });
      });
    },
    // after a rescan: installed games leave "Not installed"
    libraryChanged: buildOwn
  });
})();
