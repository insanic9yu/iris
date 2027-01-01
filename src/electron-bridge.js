// Connects the UI with the Electron main process. In a normal browser nothing happens.
(function () {
  // from other files of the UI (namespace Iris, see util.js)
  var { clean, esc, hue } = Iris.util;
  var { $, DEF, G, apply, closeLaunch, go, save, stage, toast } = Iris.app;
  var { build } = Iris.home;
  var { irisInput } = Iris.input;
  var { buildLib, lib } = Iris.library;
  var { sgKey } = Iris.sgdb;
  var { snd } = Iris.sound;

  var N = window.irisNative;
  if (!N) return;
  var invoke = N.invoke,
    listen = N.listen;
  var FAVKEY = 'iris_favs';

  // ---------- Running game + guide menu ----------
  var cur = null; // game running right now
  var menu = null;
  // Guide short: the guide menu (guide/guide-menu.js), with or without a game

  var badge = document.createElement('div');
  badge.id = 'runbadge';
  stage.appendChild(badge);
  var gameOn = false; // modules know that a game is running (e.g. Spotify: quieter/pause)
  var since = 0, // when the running game was started (guide menu: "This session")
    sinceFor = null;
  function updateBadge() {
    window.irisBusy = !!cur; // menu music pauses while a game is running
    if (!cur) sinceFor = null;
    else if (sinceFor !== cur.id) {
      sinceFor = cur.id;
      since = Date.now();
    }
    if (!!cur !== gameOn) {
      gameOn = !!cur;
      Iris.mods.call('gameState', gameOn);
    }
    badge.classList.toggle('on', !!cur);
    if (cur) badge.innerHTML = '<i></i>' + esc(cur.t) + ' is running · press Guide';
    pushOverlay();
  }
  // Overlay over the game (overlay-window.js): report the setting, title of the game and colors to the main process
  function pushOverlay() {
    invoke('overlay_config', {
      on: Iris.app.S.overlay === 1,
      pause: Iris.app.S.overlayPause === 0,
      away: Iris.app.S.pauseAway === 1,
      layout: Iris.app.S.guideStyle,
      sounds: Iris.app.S.sound === 0 ? Iris.app.S.vol + 1 : 0,
      playing: !!cur,
      title: cur ? cur.t : '',
      cover: cur ? cur.grid || '' : '',
      since: cur ? since : 0,
      hours: cur ? cur.hrs || 0 : 0,
      theme: Iris.app.S.theme,
      accent: Iris.app.accent(),
      turn: Iris.app.rxTurn()
    });
  }
  window.irisPushOverlay = pushOverlay;
  pushOverlay();

  // the music view of a module (Spotify: the SPOTIFY tab)
  function browseMusic() {
    var bv = Iris.mods.any('guideBrowse');
    if (bv && Iris.app.view !== bv) go(bv);
  }
  // a page ('go-…') or a window of a module ('open-…') asked for by the menu without a game
  function openLink(k) {
    closeMenu();
    if (k.indexOf('go-') === 0) {
      var v = k.slice(3);
      if (Iris.app.view !== v) go(v);
    } else Iris.mods.any('menuRun', k.slice(5), { close: closeMenu, reopen: openMenu });
  }
  // what the guide menu asks for
  function guideAction(what) {
    if (what === 'resume') {
      closeMenu();
      if (cur) invoke('resume_game');
    } else if (/^(go|open)-/.test(what)) openLink(what);
    else if (what === 'quit') quitGame();
    else if (what === 'home')
      closeMenu(); // back to the Iris menu, the game keeps running
    else if (what === 'browse') {
      closeMenu();
      browseMusic();
    } else {
      closeMenu();
      if (what === 'restart' || what === 'shutdown') toast(what === 'restart' ? 'Restarting…' : 'Shutting down…');
      invoke('power_action', { action: what === 'exit' ? 'quit' : what });
    }
  }
  function openMenu() {
    if (menu) return;
    menu = Iris.guide.open(stage, {
      playing: !!cur,
      title: cur ? cur.t : '',
      cover: cur ? cur.grid || '' : '',
      since: cur ? since : 0,
      hours: cur ? cur.hrs || 0 : 0,
      layout: Iris.app.S.guideStyle,
      act: guideAction
    });
  }
  function closeMenu() {
    if (menu) {
      Iris.guide.close();
      menu = null;
    }
  }
  // failed: processes Iris could not end (e.g. a game with administrator rights and the UAC prompt declined)
  function closedMsg(r) {
    return r && r.failed && r.failed.length ? 'Could not close the game. It may need admin rights' : 'Game closed';
  }
  function quitGame() {
    return invoke('close_game').then(function (r) {
      cur = null;
      updateBadge();
      closeMenu();
      if (Iris.app.lstate === 'run') closeLaunch();
      toast(closedMsg(r));
    });
  }
  function menuAct(a) {
    snd(a);
    Iris.guide.act(a);
  }

  // ---------- Power menu (long press on Guide) ----------
  var pm = null,
    pfoc = 0,
    pstage = 'list',
    ppick = null;
  var POPTS = [
    ['quit', 'Close Iris'],
    ['relaunch', 'Restart Iris'],
    ['restart', 'Restart PC'],
    ['shutdown', 'Shut down PC'],
    ['cancel', 'Cancel']
  ];
  var PLABEL = { quit: 'Close Iris', restart: 'Restart PC', shutdown: 'Shut down PC' };
  function pmOpts() {
    return pstage === 'list'
      ? POPTS
      : [
          ['yes', 'Yes, ' + PLABEL[ppick].toLowerCase()],
          ['cancel', 'Cancel']
        ];
  }
  function renderPower() {
    if (!pm) return;
    var box = pm.firstChild;
    if (!box || box.getAttribute('data-stage') !== pstage + (ppick || '')) {
      pm.innerHTML =
        '<div class="gm-box" data-stage="' +
        pstage +
        (ppick || '') +
        '"><div class="gm-t">POWER</div><div class="gm-g">' +
        (pstage === 'list' ? 'What now?' : PLABEL[ppick] + '?') +
        '</div>' +
        pmOpts()
          .map(function (o) {
            return '<button class="gm-o' + (o[0] === 'cancel' ? '' : ' danger') + '" data-o="' + o[0] + '">' + o[1] + '</button>';
          })
          .join('') +
        '</div>';
    }
    Array.prototype.forEach.call(pm.querySelectorAll('.gm-o'), function (b, i) {
      b.classList.toggle('foc', i === pfoc);
    });
  }
  function closePower() {
    if (pm) {
      pm.remove();
      pm = null;
    }
  }
  function openPower() {
    if (pm) return;
    Iris.mods.call('powerOpen'); // e.g. close the Discord overlay quietly
    // The game's splash screen ("Starting…") hides everything else, the menu too: close it first (like Guide short)
    if (Iris.app.lstate === 'in' || Iris.app.lstate === 'run' || Iris.app.lstate === 'load') closeLaunch();
    closeMenu(); // game menu and power menu exclude each other
    pstage = 'list';
    ppick = null;
    pfoc = 0;
    pm = document.createElement('div');
    pm.id = 'gmenu';
    pm.addEventListener('click', function (e) {
      var o = e.target.closest('.gm-o');
      if (o) powerDo(o.dataset.o);
    });
    stage.appendChild(pm);
    renderPower();
  }
  function powerDo(k) {
    if (k === 'cancel') {
      closePower();
      return;
    }
    if (k === 'quit' || k === 'relaunch' || k === 'restart' || k === 'shutdown') {
      // Quitting/restarting Iris is harmless and needs no confirmation (restarting/shutting down the PC does)
      if (k === 'quit' || k === 'relaunch') {
        closePower();
        if (k === 'relaunch') toast('Restarting Iris…');
        invoke('power_action', { action: k });
        return;
      }
      pstage = 'confirm';
      ppick = k;
      pfoc = 1; // safety prompt, preselected: Cancel
      renderPower();
      return;
    }
    if (k === 'yes') {
      var act = ppick;
      closePower();
      toast(act === 'restart' ? 'Restarting…' : 'Shutting down…');
      invoke('power_action', { action: act });
    }
  }
  function powerAct(a) {
    snd(a);
    var n = pmOpts().length;
    if (a === 'up') pfoc = (pfoc + n - 1) % n;
    else if (a === 'down') pfoc = (pfoc + 1) % n;
    else if (a === 'a') {
      powerDo(pmOpts()[pfoc][0]);
      return;
    } else if (a === 'b') {
      if (pstage === 'confirm') {
        pstage = 'list';
        ppick = null;
        pfoc = 0;
      } else {
        closePower();
        return;
      }
    }
    renderPower();
  }

  // ---------- Finding games automatically ----------
  function loadFavs() {
    try {
      return JSON.parse(localStorage.getItem(FAVKEY)) || [];
    } catch (e) {
      return [];
    }
  }
  function saveFavs() {
    try {
      localStorage.setItem(
        FAVKEY,
        JSON.stringify(
          G.filter(function (g) {
            return g.fav;
          }).map(function (g) {
            return g.id;
          })
        )
      );
    } catch (e) {}
  }
  window.irisSaveFavs = saveFavs;
  function ago(ts) {
    if (!ts) return 'never';
    var d = Math.floor((Date.now() - ts) / 86400000);
    if (d <= 0) return 'today';
    if (d === 1) return 'yesterday';
    if (d < 7) return d + ' days ago';
    if (d < 14) return 'last week';
    if (d < 30) return Math.floor(d / 7) + ' weeks ago';
    if (d < 60) return 'last month';
    return Math.floor(d / 30) + ' months ago';
  }
  // Remove ®, ™ and © from game names (they look restless in the big title)
  // Hue from the cover/banner (from the main process); nearly colorless images → calm blue
  function artHue(g, a) {
    if (a && 'hue' in a) g.h = a.hue == null ? 212 : a.hue;
  }
  window.irisArtHue = artHue;

  // Turn an entry from the main process list into a UI game
  function toGame(x, favs) {
    var g = {
      id: x.id,
      t: clean(x.name),
      g: x.store,
      p: 'PC',
      h: hue(x.origName || x.name),
      lp: x.lastPlayed || 0,
      mins: x.mins || 0,
      hrs: 0,
      pct: 0,
      last: 'never',
      fav: favs.indexOf(x.id) > -1,
      uri: x.uri,
      exe: x.exe,
      args: x.args || [],
      dir: x.dir,
      custom: !!x.custom,
      origName: clean(x.origName || x.name),
      fit: x.fit || {},
      installing: !!x.installing
    };
    stat(g);
    return g;
  }
  window.irisToGame = function (x) {
    return toGame(x, loadFavs());
  };
  Object.assign(Iris.bridge, { ago, loadFavs, toGame, restat, refreshAll, refreshView }); // for modules (Steam: "Not installed", running downloads)

  // ---------- Play time & "Recently played" ----------
  function stat(g) {
    var s = Iris.mods.any('playtime', g); // { mins, last } from an account (Steam module), otherwise null
    var mins = Math.max(g.mins || 0, s ? s.mins : 0);
    g.lp = Math.max(g.lp || 0, s ? s.last : 0);
    g.tmin = mins; // play time in minutes (display under one hour, playedText in home.js)
    g.hrs = mins >= 6 ? Math.round(mins / 6) / 10 : 0;
    g.last = ago(g.lp);
  }
  function restat() {
    var max = 0;
    G.forEach(function (g) {
      stat(g);
      if (g.hrs > max) max = g.hrs;
    });
    G.forEach(function (g) {
      g.pct = max ? Math.round((100 * g.hrs) / max) : 0;
    });
  }
  function refreshAll() {
    restat();
    if (Iris.app.view === 'library') buildLib();
    else if (Iris.app.view === 'home') build();
  }
  listen('played', function (p) {
    if (!p) return;
    for (var i = 0; i < G.length; i++)
      if (G[i].id === p.id) {
        G[i].lp = p.last;
        G[i].mins = p.mins;
        break;
      }
    refreshAll();
  });

  invoke('scan_games')
    .then(function (list) {
      var favs = loadFavs();
      G.length = 0;
      (list || []).forEach(function (x) {
        G.push(toGame(x, favs));
      });
      Iris.app.libReady = true;
      restat();
      Iris.app.sel = 0;
      if (Iris.app.view === 'library') {
        Iris.library.lsel = 0;
        Iris.library.lr0 = 0;
        buildLib();
      } else if (Iris.app.view === 'home') build();
      if (!G.length) {
        toast('No games found. Press Y to add some');
        return;
      }
      loadArt();
      Iris.mods.call('libraryLoaded'); // Steam module: play time from the account, watch running downloads again
    })
    .catch(function (e) {
      Iris.app.libReady = true;
      build();
      toast('Game scan failed: ' + e);
    });

  // Add newly installed games to the library (without changing existing ones)
  window.irisRescan = function () {
    return invoke('scan_games')
      .then(function (list) {
        var favs = loadFavs(),
          have = {},
          added = 0;
        G.forEach(function (g) {
          have[g.id] = true;
        });
        (list || []).forEach(function (x) {
          if (!have[x.id]) {
            G.push(toGame(x, favs));
            added++;
          }
        });
        if (!added) return;
        restat();
        loadArt();
        Iris.mods.call('libraryChanged'); // Steam module: installed games leave "Not installed"
        refreshView();
      })
      .catch(function () {});
  };
  // After triggering an install: Steam creates the game shortly after → look several times
  window.irisRescanSoon = function () {
    [8000, 25000, 60000].forEach(function (ms) {
      setTimeout(window.irisRescan, ms);
    });
  };

  // ---------- Cover & Banner (SteamGridDB) ----------
  function refreshView() {
    if (Iris.app.view === 'library') buildLib();
    else if (Iris.app.view === 'home') build();
  }
  var rt = null;
  function scheduleRefresh() {
    clearTimeout(rt);
    rt = setTimeout(refreshView, 350);
  }

  function loadArt() {
    invoke('load_art', {
      key: (Iris.sgdb.sgKey ? sgKey() : '') || window.IRIS_SGDB_KEY || '',
      games: G.map(function (g) {
        return { id: g.id, name: g.t };
      })
    })
      .then(function (r) {
        if (!r || r.error) return;
        G.forEach(function (g) {
          var a = r.art[g.id];
          if (a) {
            g.grid = a.grid;
            g.hero = a.hero;
            if (a.grid || a.hero) artHue(g, a);
          }
        });
        refreshView();
        if (r.missing && !r.hasKey)
          setTimeout(function () {
            toast('Add your SteamGridDB key in Settings for covers');
          }, 2200);
        else if (r.missing)
          setTimeout(function () {
            toast('Downloading covers…');
          }, 2200);
      })
      .catch(function () {});
  }
  window.irisReloadArt = loadArt; // is called when a key is saved in Settings
  listen('art-ready', function (d) {
    for (var i = 0; i < G.length; i++) {
      if (G[i].id === d.id) {
        G[i].grid = d.grid;
        G[i].hero = d.hero;
        if (d.grid || d.hero) artHue(G[i], d);
        scheduleRefresh();
        break;
      }
    }
  });
  listen('art-error', function (m) {
    toast('SteamGridDB: ' + m);
  });

  // ---------- Starting / ending a game ----------
  var origLaunch = Iris.app.launch;
  Iris.app.launch = function (g, el) {
    if (g.installing) {
      toast(g.t + ' is still downloading');
      return;
    }
    if (g.removing) {
      toast(g.t + ' is being uninstalled');
      return;
    }
    origLaunch(g, el);
    if (!g.exe && !g.uri) {
      // nothing to start: close the splash screen again instead of showing "Now playing"
      setTimeout(function () {
        toast('No start command for ' + g.t);
        if (Iris.app.lstate === 'in' || Iris.app.lstate === 'load' || Iris.app.lstate === 'run') closeLaunch();
      }, 1200);
      return;
    }
    setTimeout(function () {
      invoke('launch_game', { id: g.id }).then(function (r) {
        // The main process gets the launch command and folder from the library itself
        if (r && r.error) {
          toast('Could not start: ' + r.error);
          if (Iris.app.lstate === 'in' || Iris.app.lstate === 'run' || Iris.app.lstate === 'load') closeLaunch();
          return;
        }
        cur = g;
        updateBadge();
      });
    }, 2200);
    setTimeout(function () {
      var t = document.getElementById('lst');
      if (t && Iris.app.lstate === 'run') t.textContent = 'Now playing. B returns to Iris, Y quits the game.';
    }, 3100);
  };

  // Input layers (priority: phone QR > power menu > game menu > end game)
  irisInput.layer('remote-qr', 700, function (a) {
    if (!rq) return false;
    remoteAct(a);
    return true;
  });
  irisInput.layer('power-menu', 600, function (a) {
    if (!pm) return false;
    powerAct(a);
    return true;
  });
  irisInput.layer('game-menu', 500, function (a) {
    if (!menu) return false;
    menuAct(a);
    return true;
  });
  irisInput.layer('game-quit', 400, function (a) {
    if (Iris.app.lstate === 'run' && a === 'y') {
      quitGame();
      return true;
    }
    return false;
  });

  // ---------- Mouse pointer: hidden while controlling with controller/keyboard ----------
  var curT = 0,
    mx = -1,
    my = -1,
    root = document.documentElement;
  function hideCur() {
    root.classList.add('nocur');
  }
  root.classList.add('nocur');
  window.addEventListener(
    'mousemove',
    function (e) {
      if (mx < 0) {
        mx = e.clientX;
        my = e.clientY;
        return;
      }
      if (Math.abs(e.clientX - mx) + Math.abs(e.clientY - my) < 4) return; // ignore jitter
      mx = e.clientX;
      my = e.clientY;
      root.classList.remove('nocur');
      clearTimeout(curT);
      curT = setTimeout(hideCur, 2500);
    },
    true
  );
  window.addEventListener(
    'mousedown',
    function () {
      root.classList.remove('nocur');
      clearTimeout(curT);
      curT = setTimeout(hideCur, 2500);
    },
    true
  );
  window.addEventListener('keydown', hideCur, true);
  irisInput.layer('hide-cursor', 1000, function () {
    hideCur();
    return false;
  });

  // ---------- Phone remote ----------
  var rq = null,
    rinfo = null,
    rstat = { connected: 0, devices: 0 };
  function rqRender() {
    if (!rq) return;
    var n = rstat.connected;
    var s = rq.querySelector('.rq-s');
    if (s) {
      s.classList.toggle('on', n > 0);
      s.lastChild.textContent = n > 0 ? 'Phone connected' : rstat.devices ? 'Waiting for your phone…' : 'Waiting for a phone…';
    }
  }
  function closeRemote() {
    if (rq) {
      rq.remove();
      rq = null;
    }
  }
  window.irisOpenRemote = function () {
    if (rq) return;
    if (!window.irisNative) {
      toast('Only available in the app');
      return;
    }
    invoke('remote_open')
      .then(function (r) {
        if (!r || r.error) {
          toast((r && r.error) || 'Could not start PhoneLink');
          return;
        }
        rinfo = r;
        rstat = { connected: r.connected || 0, devices: r.devices || 0 };
        rq = document.createElement('div');
        rq.id = 'gmenu';
        var box = document.createElement('div');
        box.className = 'rq-box';
        box.innerHTML =
          '<div class="rq-img"><img alt="QR code"></div><div class="rq-txt"><div class="gm-t">PHONELINK</div>' +
          '<p class="rq-l">Scan this code with your phone camera. Your phone must be on the same Wi-Fi.</p><div class="rq-u"></div>' +
          '<div class="rq-s"><i></i><span></span></div>' +
          '<div class="rq-h"><b>A</b><span>Done</span><b>X</b><span>Forget all phones</span></div></div>';
        box.querySelector('img').src = r.qr;
        box.querySelector('.rq-u').textContent = (r.url || '').replace(/\?pair=.*/, '');
        rq.appendChild(box);
        rq.addEventListener('click', function (e) {
          if (e.target === rq) closeRemote();
        });
        stage.appendChild(rq);
        rqRender();
      })
      .catch(function () {
        toast('Could not start PhoneLink');
      });
  };
  function remoteAct(a) {
    snd(a);
    if (a === 'a' || a === 'b') closeRemote();
    else if (a === 'x')
      invoke('remote_forget').then(function (r) {
        rstat = r || rstat;
        rqRender();
        toast('All phones removed');
      });
  }
  listen('remote-toast', function (m) {
    toast(m);
  });
  listen('remote-status', function (s) {
    rstat = s || rstat;
    rqRender();
    if (window.irisSettings) irisSettings.phones(s);
  });
  listen('remote-setting', function (d) {
    if (!d || !Object.prototype.hasOwnProperty.call(DEF, d.k) || typeof d.v !== 'number') return;
    Iris.app.S[d.k] = d.v;
    save();
    apply();
    if (Iris.app.view === 'settings' && window.renderSettings) renderSettings();
  });
  listen('remote-launch', function (id) {
    if (cur || Iris.app.lstate) {
      toast('A game is already running');
      return;
    }
    closeRemote();
    closePower();
    go('library');
    if (Iris.library.lsort === 3) Iris.library.lsort = 0;
    Iris.library.ltab = 'all';
    Iris.library.lq = '';
    setTimeout(function () {
      var L = lib(),
        i = -1;
      for (var k = 0; k < L.length; k++)
        if (L[k].id === id) {
          i = k;
          break;
        }
      if (i < 0) {
        toast('Game not found');
        return;
      }
      Iris.library.lsel = i;
      buildLib();
      Iris.app.launch(L[i], $('grid').querySelectorAll('.card')[i]);
    }, 420);
  });
  listen('remote-text', function (d) {
    if (d && window.irisOSK) irisOSK.setValue(d.value);
  });
  listen('remote-text-done', function (d) {
    if (window.irisOSK && irisOSK.isOpen()) irisOSK.done(!d || d.ok !== false);
  });
  window.addEventListener('iris-osk', function (e) {
    invoke('remote_osk', e.detail || { open: false }).catch(function () {});
  });

  // Guide button (comes system-wide from the main process)
  listen('power', openPower);
  listen('guide', function () {
    if (pm) {
      closePower();
      return;
    } // Guide closes the power menu again
    if (Iris.mods.any('guidePress')) return; // and the overlay of a module (e.g. Discord) if it is open
    if (menu) {
      guideAction('resume');
      return;
    } // second press: back into the game or close
    if (Iris.app.lstate === 'in' || Iris.app.lstate === 'run' || Iris.app.lstate === 'load') closeLaunch();
    openMenu();
  });
  // From the overlay over the game back into the UI ("Back to Iris" or an entry of a module like "Discord voice")
  listen('overlay-home', function (d) {
    if (Iris.app.lstate === 'in' || Iris.app.lstate === 'run' || Iris.app.lstate === 'load') closeLaunch();
    if (d && d.open === 'browse') browseMusic();
    else if (d && /^go-/.test(d.open || '')) openLink(d.open);
    else if (d && d.open)
      Iris.mods.any('menuRun', d.open.replace(/^open-/, ''), {
        close: function () {},
        reopen: function () {
          if (cur) openMenu();
        }
      });
  });
  listen('game-failed', function () {
    cur = null;
    updateBadge();
    closeMenu();
    if (Iris.app.lstate === 'run') closeLaunch();
    toast('The game did not start');
  });
  listen('game-exited', function (d) {
    cur = null;
    updateBadge();
    closeMenu();
    if (Iris.app.lstate === 'run') closeLaunch();
    toast(closedMsg(d));
  });
})();
