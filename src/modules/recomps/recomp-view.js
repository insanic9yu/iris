// Page "Recomps" in the store list: list, install and start native PC versions of console games.
// Data and install: recomps.js in the main process (recomps_list, recomps_install, recomps_set_rom …, event 'recomps-progress').
// Controls: D-pad/stick in the grid, A details, B back, LT/RT tabs, Y options. Tab "Console": A opens the list of all platforms. Detail page: install / play /
// update, choose your own file (file picker with the controller), project page, source of the catalog.
// The title is the name of the original game, below it the project name (so it is clear: this is a recomp).
(function () {
  // from other files of the UI (namespace Iris, see util.js)
  var { irisMorph } = Iris.morph;
  var { glassPill } = Iris.pill;
  var { sgKey } = Iris.sgdb;

  var K = window.irisViewKit;
  if (!K) return;
  var UI = K.UI,
    invoke = K.invoke,
    esc = K.esc,
    toast = K.toast,
    sec = K.sec,
    err = K.err,
    menu = K.menu,
    askText = K.askText;
  var ORIGIN = {
    n64: 'Nintendo 64',
    x360: 'Xbox 360',
    xbox: 'Xbox',
    ps1: 'PlayStation',
    ps2: 'PlayStation 2',
    ps4: 'PlayStation 4',
    psp: 'PSP',
    snes: 'SNES',
    nes: 'NES',
    gc: 'GameCube',
    wii: 'Wii',
    ds: 'Nintendo DS',
    '3ds': 'Nintendo 3DS',
    gba: 'Game Boy Advance',
    gb: 'Game Boy',
    gbc: 'Game Boy Color',
    genesis: 'Mega Drive',
    s32x: '32X',
    dc: 'Dreamcast',
    arcade: 'Arcade',
    cdi: 'CD-i',
    amiga: 'Amiga',
    vb: 'Virtual Boy'
  };
  var D = { apps: null, error: '', stale: false, warning: '', loading: false }; // catalog (from the main process)
  var redraw = null,
    redrawDetail = null;
  // Images from SteamGridDB through the image chain of the library (artwork.js, load_art): own IDs "recomp:<id>", searched by the
  // name of the original game and the release year (IGDB). Without a match: cover from the catalog, otherwise a placeholder.
  var ART = {},
    artT = null;
  function loadArt() {
    var L = D.apps || [];
    if (!L.length) return;
    invoke('load_art', {
      key: (Iris.sgdb.sgKey ? sgKey() : '') || window.IRIS_SGDB_KEY || '',
      games: L.map(function (a) {
        return { id: 'recomp:' + a.id, name: a.game, year: a.about && a.about.released ? +a.about.released.slice(0, 4) : 0 };
      })
    })
      .then(function (r) {
        if (!r || r.error) return;
        Object.keys(r.art || {}).forEach(function (k) {
          ART[k.slice(7)] = r.art[k];
        });
        if (redraw && !UI.depth()) redraw();
      })
      .catch(function () {});
  }
  if (window.irisNative)
    window.irisNative.listen('art-ready', function (d) {
      if (!d || String(d.id).indexOf('recomp:') !== 0) return;
      ART[d.id.slice(7)] = d;
      clearTimeout(artT);
      artT = setTimeout(function () {
        if (redraw && !UI.depth()) redraw();
      }, 400);
    });
  window.irisRecompArt = function (a, kind) {
    var x = ART[a.id];
    return x ? (kind === 'hero' ? x.hero : x.grid) || '' : '';
  };

  function originName(o) {
    return ORIGIN[o] || String(o || '').toUpperCase();
  }
  function hue(s) {
    var h = 0;
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return h % 360;
  }
  function bg(t) {
    var h = hue(String(t || ''));
    return 'linear-gradient(150deg,hsl(' + h + ' 45% 26%),hsl(' + ((h + 40) % 360) + ' 50% 14%))';
  }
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
  function cover(a) {
    return (window.irisRecompArt && window.irisRecompArt(a, 'cover')) || a.art.cover;
  }
  function hero(a) {
    return (window.irisRecompArt && window.irisRecompArt(a, 'hero')) || a.art.hero;
  }
  function busy(s) {
    return !!(s && /^(resolving|downloading|verifying|extracting|preparing)$/.test(s.phase));
  }
  function needsFile(a) {
    return a.how === 'flag' || a.how === 'folder' || a.how === 'args';
  }
  function stText(a) {
    var s = a.state || {};
    if (s.phase === 'resolving') return 'Looking for the download…';
    if (s.phase === 'downloading')
      return (
        'Downloading' +
        (s.total ? ' · ' + Math.round(s.p * 100) + ' % of ' + mb(s.total) : s.got ? ' · ' + mb(s.got) : '…') +
        (s.speed ? ' · ' + mb(s.speed) + '/s' : '') +
        (s.eta ? ' · ' + eta(s.eta) + ' left' : '')
      );
    if (s.phase === 'verifying') return 'Checking the download…';
    if (s.phase === 'extracting') return 'Unpacking…';
    if (s.phase === 'preparing') return 'Preparing the game · ' + (s.line || a.prepare);
    if (s.phase === 'error') return 'Failed: ' + s.error;
    if (s.phase === 'canceled') return 'Canceled';
    if (s.installed && s.needsPrep) return 'Installed · not prepared yet';
    if (s.installed)
      return a.update ? 'Update available · ' + (s.version || '?') + ' → ' + a.version : 'Installed · version ' + (s.version || a.version);
    return '';
  }

  // ---------- Data ----------
  function load(force) {
    if (D.loading) return;
    D.loading = true;
    if (redraw) redraw();
    invoke('recomps_list', { force: !!force }).then(function (r) {
      D.loading = false;
      if (err(r)) {
        D.error = err(r);
        D.apps = D.apps || [];
      } else {
        D.apps = r.apps || [];
        D.error = r.error || '';
        D.stale = !!r.stale;
        D.warning = r.warning || '';
        if (D.stale) toast('Recomps: showing the saved catalog (' + D.error + ')');
        if (D.warning) toast(D.warning);
        loadArt();
      }
      if (redraw) redraw();
    });
  }
  function byId(id) {
    var l = D.apps || [];
    for (var i = 0; i < l.length; i++) if (l[i].id === id) return l[i];
    return null;
  }
  if (window.irisNative)
    window.irisNative.listen('recomps-progress', function (s) {
      if (!s || !s.id) return;
      var a = byId(s.id);
      if (a) {
        var was = a.state || {};
        a.state = s;
        if (s.done) a.update = false;
        if (s.installed && s.needsPrep && was.phase === 'extracting') {
          toast(a.game + ' is downloaded · now prepare it');
          if (needsFile(a) && openDetail === a.id)
            setTimeout(function () {
              pickFile(a);
            }, 400);
        } else if (s.done === 'installed') {
          toast(a.game + ' is installed' + (needsFile(a) ? ' · now pick your own copy of the game' : ''));
          if (window.irisRescan) window.irisRescan();
          if (needsFile(a) && !s.rom && openDetail === a.id)
            setTimeout(function () {
              pickFile(a);
            }, 400);
        } else if (s.done === 'updated') toast(a.game + ' was updated to ' + a.version);
        else if (s.phase === 'error' && was.phase !== 'error') toast(a.game + ': ' + s.error);
      }
      if (redrawDetail) redrawDetail();
      if (redraw && !UI.depth()) redraw();
    });

  // ---------- Playing ----------
  function libGame(a) {
    var exe = String((a.state && a.state.exe) || '').toLowerCase(),
      G_ = Iris.app.G || [];
    for (var i = 0; i < G_.length; i++) if (String(G_[i].exe || '').toLowerCase() === exe) return G_[i];
    return null;
  }
  function play(a) {
    if (needsFile(a) && !(a.state && a.state.rom)) {
      pickFile(a, function () {
        play(a);
      });
      return;
    }
    var go = function (g) {
      if (!g) {
        toast('Could not find ' + a.game + ' in your library');
        return;
      }
      UI.closeAll();
      var el = sec.querySelector('.rc-g.on') || sec.querySelector('.rc-g');
      if (Iris.app.launch) Iris.app.launch(g, el);
    };
    var g = libGame(a);
    if (g) go(g);
    else if (window.irisRescan)
      irisRescan().then(function () {
        go(libGame(a));
      });
  }

  // ---------- File picker with the controller (the player's copy) ----------
  var GOOD = /\.(z64|n64|v64|rom|bin|iso|cue|gcm|gcz|rvz|wbfs|cso|chd|xex|sfc|smc|nes|gba|gb|gbc|nds|3ds|md|gen|smd|32x|cdi|gdi|adf|zip)$/i;
  function pickFile(a, done) {
    var scr = {},
      cur = { dir: '', parent: null, entries: [] },
      foc = 0,
      VIS = 8,
      msg = '';
    var last = '';
    try {
      last = localStorage.getItem('iris_recomp_dir') || '';
    } catch (e) {}
    function open(dir) {
      invoke('fs_list', { dir: dir }).then(function (r) {
        if (err(r)) {
          msg = err(r);
          scr.update();
          return;
        }
        cur = r;
        // where a folder is the player's copy, the folder that is open can be picked: first row
        if (a.folder && r.dir) cur.entries = [{ use: true, name: 'Use this folder', path: r.dir }].concat(r.entries || []);
        foc = 0;
        msg = '';
        if (r.dir) {
          try {
            localStorage.setItem('iris_recomp_dir', r.dir);
          } catch (e) {}
        }
        scr.update();
      });
    }
    function choose(p) {
      invoke('recomps_set_rom', { id: a.id, file: p }).then(function (r) {
        if (err(r)) {
          toast(err(r));
          return;
        }
        a.state = r;
        UI.close();
        toast(a.how === 'folder' ? 'Your copy was placed in the game folder' : 'Your copy is set · the game gets it at every start');
        if (redrawDetail) redrawDetail();
        if (done) done();
      });
    }
    scr.build = function (r) {
      r.innerHTML =
        '<div class="mg-box rc-pick" style="width:1300px"><div class="mg-t">PICK YOUR COPY</div><div class="mg-sub">' +
        esc(a.game) +
        '</div>' +
        '<div class="rc-what">' +
        esc(a.what || a.needs) +
        '</div><div class="rc-path"></div><div id="rcpl"></div>' +
        UI.foot(
          [
            ['A', 'Open / pick'],
            ['B', 'Up'],
            ['Y', 'Places']
          ],
          'Iris never downloads games or ROMs'
        ) +
        '</div>';
      open(last);
    };
    scr.update = function () {
      var b = document.getElementById('rcpl');
      if (!b) return;
      var p = b.parentNode.querySelector('.rc-path');
      if (p) p.textContent = cur.dir || 'Places and drives';
      var L = cur.entries || [];
      foc = Math.min(foc, Math.max(0, L.length - 1));
      var off = Math.max(0, Math.min(foc - 3, L.length - VIS));
      var h = L.slice(off, off + VIS)
        .map(function (e, j) {
          var i = off + j,
            good = !e.dir && !e.use && a.accepts !== 'folder' && GOOD.test(e.name);
          return (
            '<button class="mg-o' +
            (i === foc ? ' foc' : '') +
            (good ? ' rc-good' : '') +
            (!e.dir && !e.use && !good ? ' rc-dim' : '') +
            '" data-i="' +
            i +
            '"><span class="ml">' +
            (e.use ? '✓  ' : e.dir ? '📁  ' : good ? '🎮  ' : '') +
            esc(e.name) +
            '</span><small>' +
            (e.dir || e.use ? '' : mb(e.size)) +
            '</small></button>'
          );
        })
        .join('');
      if (!L.length) h = '<div class="spv-note">' + esc(msg || 'This folder is empty') + '</div>';
      else if (L.length > VIS) h += '<div class="spv-note">' + (foc + 1) + ' / ' + L.length + '</div>';
      irisMorph(b, h);
    };
    function run() {
      var e = (cur.entries || [])[foc];
      if (!e) return;
      if (e.dir) open(e.path);
      else choose(e.path);
    }
    scr.click = function (e) {
      var b = e.target.closest('.mg-o');
      if (b) {
        foc = +b.dataset.i;
        run();
      }
    };
    scr.act = function (x) {
      var n = (cur.entries || []).length;
      if (x === 'b') {
        if (cur.dir) open(cur.parent || '');
        else UI.close();
        return;
      }
      if (x === 'y') {
        open('');
        return;
      }
      if (x === 'up') foc = Math.max(0, foc - 1);
      else if (x === 'down') foc = Math.min(n - 1, foc + 1);
      else if (x === 'lt' || x === 'left') foc = Math.max(0, foc - VIS);
      else if (x === 'rt' || x === 'right') foc = Math.min(n - 1, foc + VIS);
      else if (x === 'a') {
        run();
        return;
      } else return;
      scr.update();
    };
    UI.open(scr);
  }

  // ---------- Detail page ----------
  var openDetail = '';
  function detail(a) {
    var scr = {},
      foc = 0,
      conf = '',
      rows = [];
    openDetail = a.id;
    function mk() {
      var s = a.state || {};
      rows = [];
      if (busy(s)) rows.push({ k: 'cancel', l: 'Cancel', s: stText(a) });
      else if (s.installed) {
        if (s.needsPrep)
          rows.push({
            k: 'prepare',
            l: 'Prepare the game',
            s:
              needsFile(a) && !s.rom
                ? 'Pick your own copy of the game first'
                : s.phase === 'error'
                  ? stText(a)
                  : 'Runs the program of the project once: ' + a.prepare,
            confirm: !needsFile(a) || !!s.rom
          });
        else
          rows.push({
            k: 'play',
            l: 'Play',
            s: needsFile(a) && !s.rom ? 'Pick your own copy of the game first' : 'Starts the game; Iris counts your play time'
          });
        if (a.update)
          rows.push({ k: 'install', l: 'Update to ' + (a.version || a.tag), s: 'Keeps your saves and settings in the game folder' });
        if (needsFile(a))
          rows.push({
            k: 'rom',
            l: s.rom ? 'Change your game file' : 'Pick your game file',
            s: s.rom ? s.rom.split(/[\\/]/).pop() : a.what || a.needs
          });
        rows.push({ k: 'folder', l: 'Open game folder', s: s.dir });
        rows.push({
          k: 'uninstall',
          l: 'Uninstall',
          s: 'Deletes the game folder, including saves stored there',
          danger: true,
          confirm: true
        });
      } else
        rows.push({
          k: 'install',
          l: 'Install',
          s: (a.size ? a.size + ' · ' : '') + 'from GitHub · ' + (s.phase === 'error' ? stText(a) : 'you bring your own copy of the game')
        });
      if (a.repo) rows.push({ k: 'repo', l: 'Project page', s: 'github.com/' + a.repo });
      rows.push({ k: 'source', l: 'Catalog: recomplauncher.com', s: 'Where Iris gets this list from' });
      foc = Math.min(foc, rows.length - 1);
    }
    scr.build = function (r) {
      var img = cover(a),
        meta = [originName(a.origin), a.version ? 'v' + a.version : '', a.size, a.released ? a.released.slice(0, 4) : '']
          .filter(Boolean)
          .join(' · ');
      var who = [a.author ? 'by ' + a.author : '', a.license ? a.license + ' license' : 'license not stated'].filter(Boolean).join(' · ');
      r.innerHTML =
        '<div class="mg-box rc-det" style="width:1560px"><div class="rc-dh">' +
        '<div class="rc-dcov" style="background:' +
        bg(a.game) +
        '">' +
        (img ? '<img alt="" src="' + esc(img) + '">' : '<b>' + esc(a.game.charAt(0)) + '</b>') +
        '</div>' +
        '<div class="rc-dtx"><div class="mg-t">RECOMP · ' +
        esc(originName(a.origin).toUpperCase()) +
        '</div><div class="mg-sub">' +
        esc(a.game) +
        '</div>' +
        '<div class="rc-proj">' +
        esc(a.project) +
        (a.project ? ' · ' : '') +
        esc(who) +
        '</div><div class="rc-meta">' +
        esc(meta) +
        '</div>' +
        '<div class="rc-need"><b>You need</b> ' +
        esc(a.what || a.needs || 'your own copy of the game') +
        '</div>' +
        (a.how === 'self' ? '<div class="rc-hint">The game asks for your copy in its own menu the first time it starts.</div>' : '') +
        (a.controller === false
          ? '<div class="rc-hint">The catalog does not say that this game works with a controller. You may need a keyboard or mouse.</div>'
          : '') +
        (a.note ? '<div class="rc-hint">' + esc(a.note) + '</div>' : '') +
        '<p class="rc-desc">' +
        esc(a.blurb || (a.about && a.about.summary) || '') +
        '</p></div></div>' +
        '<div id="rcb"></div>' +
        UI.foot(
          [
            ['A', 'Select'],
            ['B', 'Back']
          ],
          '↑↓ choose'
        ) +
        '</div>';
      scr.update();
    };
    scr.update = function () {
      var b = document.getElementById('rcb');
      if (!b) return;
      mk();
      var s = a.state || {},
        prog = busy(s) ? '<div class="rc-bar"><i style="width:' + Math.round((s.p || 0) * 100) + '%"></i></div>' : '';
      irisMorph(
        b,
        prog +
          rows
            .map(function (x, i) {
              var asking = conf === x.k;
              return (
                '<button class="mg-o' +
                (x.danger ? ' danger' : '') +
                (i === foc ? ' foc' : '') +
                '" data-i="' +
                i +
                '"><span class="ml">' +
                esc(asking ? 'Press A again to confirm' : x.l) +
                '</span><small>' +
                esc(asking ? '' : x.s || '') +
                '</small></button>'
              );
            })
            .join('')
      );
    };
    redrawDetail = function () {
      if (openDetail === a.id) scr.update();
    };
    scr.dispose = function () {
      if (openDetail === a.id) openDetail = '';
      redrawDetail = null;
    };
    function run() {
      var x = rows[foc];
      if (!x) return;
      if (x.confirm && conf !== x.k) {
        conf = x.k;
        scr.update();
        return;
      }
      conf = '';
      if (x.k === 'install')
        invoke('recomps_install', { id: a.id }).then(function (r) {
          if (err(r)) toast(err(r));
          else {
            a.state = r;
            scr.update();
          }
        });
      else if (x.k === 'cancel')
        invoke('recomps_cancel', { id: a.id }).then(function (r) {
          if (err(r)) toast(err(r));
        });
      else if (x.k === 'play') play(a);
      else if (x.k === 'prepare') {
        if (needsFile(a) && !(a.state && a.state.rom)) pickFile(a);
        else
          invoke('recomps_prepare', { id: a.id }).then(function (r) {
            if (err(r)) toast(err(r));
            else {
              a.state = r;
              scr.update();
            }
          });
      } else if (x.k === 'rom') pickFile(a);
      else if (x.k === 'folder')
        invoke('recomps_show', { id: a.id }).then(function (r) {
          if (err(r)) toast(err(r));
        });
      else if (x.k === 'uninstall')
        invoke('recomps_uninstall', { id: a.id }).then(function (r) {
          if (err(r)) {
            toast(err(r));
            return;
          }
          a.state = r;
          toast(a.game + ' was uninstalled');
          if (window.irisRescan) irisRescan();
          scr.update();
        });
      else if (x.k === 'repo')
        invoke('recomps_open', { url: 'https://github.com/' + a.repo }).then(function (r) {
          if (err(r)) toast(err(r));
          else UI.closeAll();
        });
      else if (x.k === 'source')
        invoke('recomps_open', { url: 'https://recomplauncher.com' }).then(function (r) {
          if (err(r)) toast(err(r));
          else UI.closeAll();
        });
    }
    scr.click = function (e) {
      var b = e.target.closest('.mg-o');
      if (b) {
        foc = +b.dataset.i;
        run();
      }
    };
    scr.act = function (x) {
      if (x === 'b') {
        UI.close();
        return;
      }
      if (x === 'up') {
        foc = Math.max(0, foc - 1);
        conf = '';
      } else if (x === 'down') {
        foc = Math.min(rows.length - 1, foc + 1);
        conf = '';
      } else if (x === 'a') {
        run();
        return;
      } else return;
      scr.update();
    };
    UI.open(scr);
  }

  // ---------- Grid ----------
  function recompView() {
    var V = { tab: 0, c: 0, zone: 'grid', chip: 0, term: '', origin: '' },
      mine = ++K.token,
      COLS = 8,
      ROWH = 352,
      VISROWS = 2;
    function tabs() {
      return [
        { k: 'all', l: 'All' },
        { k: 'inst', l: 'Installed' },
        { k: 'console', l: V.origin ? originName(V.origin) : 'Console' },
        { k: 'search', l: 'Search' }
      ];
    }
    // all platforms with a count, the most common first
    function counts() {
      var n = {};
      (D.apps || []).forEach(function (a) {
        n[a.origin] = (n[a.origin] || 0) + 1;
      });
      return Object.keys(n)
        .sort(function (x, y) {
          return n[y] - n[x] || originName(x).localeCompare(originName(y));
        })
        .map(function (o) {
          return [o, n[o]];
        });
    }
    function chooseConsole() {
      var L = counts();
      if (!L.length) return;
      menu(
        'RECOMPS',
        'Pick a console',
        L.map(function (x) {
          return [
            originName(x[0]),
            function () {
              V.origin = x[0];
              V.tab = 2;
              V.chip = 2;
              V.c = 0;
              V.zone = 'grid';
              draw();
            },
            x[1] + (x[1] === 1 ? ' game' : ' games')
          ];
        })
      );
    }
    function list() {
      var t = tabs()[V.tab] || { k: 'all' },
        L = D.apps || [];
      if (t.k === 'inst')
        L = L.filter(function (a) {
          return a.state && (a.state.installed || busy(a.state));
        });
      else if (t.k === 'console' && V.origin)
        L = L.filter(function (a) {
          return a.origin === V.origin;
        });
      else if (t.k === 'search') {
        var q = V.term.toLowerCase();
        L = L.filter(function (a) {
          return (a.game + ' ' + a.project + ' ' + originName(a.origin)).toLowerCase().indexOf(q) >= 0;
        });
      }
      return L.slice().sort(function (x, y) {
        return x.game.localeCompare(y.game);
      });
    }
    // off: the row is outside the two visible ones; it is hidden by opacity, not by the edge of the grid, so the
    // grid can keep room for the glow of the selected cover (--glow-room, css/glass.css)
    function card(a, i, on, off) {
      var s = a.state || {},
        img = cover(a),
        badge = busy(s)
          ? s.phase === 'downloading' && s.total
            ? Math.round(s.p * 100) + '%'
            : '…'
          : s.installed
            ? a.update
              ? '↑'
              : '✓'
            : '';
      return (
        '<div class="rc-g' +
        (on ? ' on' : '') +
        (off ? ' off' : '') +
        '" data-i="' +
        i +
        '"><div class="rc-c" style="background:' +
        bg(a.game) +
        '">' +
        (img ? '<img alt="" loading="lazy" src="' + esc(img) + '">' : '<b>' + esc(a.game) + '</b>') +
        (a.controller === false ? '<span class="rc-nopad">No controller info</span>' : '') +
        '<span class="rc-o">' +
        esc(originName(a.origin)) +
        '</span>' +
        (badge ? '<i class="rc-badge' + (a.update ? ' up' : '') + '">' + esc(badge) + '</i>' : '') +
        '</div>' +
        '<div class="rc-t">' +
        esc(a.game) +
        '</div><div class="rc-s">' +
        esc(a.project) +
        '</div></div>'
      );
    }
    function info(a, n) {
      var s = stText(a);
      return (
        '<div class="rc-info"><b>' +
        esc(a.game) +
        '</b><span>' +
        esc(a.project) +
        '</span><span>' +
        esc(originName(a.origin)) +
        (a.size ? ' · ' + esc(a.size) : '') +
        '</span>' +
        (s ? '<span class="rc-st">' + esc(s) + '</span>' : '<span>' + esc(a.needs) + '</span>') +
        '<em>' +
        (V.c + 1) +
        ' / ' +
        n +
        '</em></div>'
      );
    }
    function draw() {
      if (mine !== K.token) return;
      var T = tabs();
      if (V.tab >= T.length) V.tab = 0;
      var chips = T.map(function (t, i) {
        return (
          '<button class="sv-chip' +
          (V.zone === 'chips' && V.chip === i ? ' foc' : '') +
          '" aria-pressed="' +
          (V.tab === i) +
          '" data-chip="' +
          i +
          '">' +
          esc(t.l) +
          '</button>'
        );
      }).join('');
      var L = list(),
        body;
      if (!D.apps) body = '<div class="sv-empty">Loading the recomp catalog…</div>';
      else if (!D.apps.length && D.error)
        body = '<div class="sv-empty">The recomp catalog could not be loaded.<br>' + esc(D.error) + '<br><br>Press Y to try again.</div>';
      else if (!L.length)
        body =
          '<div class="sv-empty">' +
          (T[V.tab].k === 'inst'
            ? 'No recomps installed yet. Pick one under All and press A.'
            : T[V.tab].k === 'search'
              ? 'Nothing found for “' + esc(V.term) + '”'
              : 'Nothing here.') +
          '</div>';
      else {
        V.c = Math.min(V.c, L.length - 1);
        var row = Math.floor(V.c / COLS),
          top = Math.max(0, Math.min(row - (VISROWS - 1), Math.ceil(L.length / COLS) - VISROWS));
        body =
          info(L[V.c], L.length) +
          '<div class="rc-grid"><div class="rc-track" style="transform:translateY(' +
          -top * ROWH +
          'px)">' +
          L.map(function (a, i) {
            var r = Math.floor(i / COLS);
            return card(a, i, V.zone === 'grid' && i === V.c, r < top || r > top + VISROWS - 1);
          }).join('') +
          '</div></div>' +
          '<div class="rc-src">Catalog: recomplauncher.com · games come from each project\'s GitHub releases · you bring your own copy of each game</div>' +
          '<div class="al-dh rc-keys"><span><b class="w">LT</b><b class="w">RT</b>Category</span><span><b>A</b>' +
          (V.zone === 'chips' ? 'Choose' : 'Details') +
          '</span><span><b>Y</b>Options</span><span><b>B</b>Stores</span></div>';
      }
      irisMorph(
        sec,
        '<div class="sv-head"><h1 class="sh">Recomps</h1><div class="sv-chips">' +
          chips +
          '<i class="navpill"></i></div></div><div class="sv-view">' +
          body +
          '</div>'
      );
      var box = sec.querySelector('.sv-chips');
      if (box) glassPill(box, box.querySelector('.sv-chip[aria-pressed="true"]'));
    }
    V.draw = draw;
    redraw = function () {
      if (K.isActive('recomp') && mine === K.token) draw();
    };
    V.start = function () {
      draw();
      if (!D.apps || D.error) load();
    };
    function pickTab(i) {
      var t = tabs()[i];
      if (!t) return;
      if (t.k === 'console') {
        chooseConsole();
        return;
      }
      if (t.k === 'search') {
        askText('RECOMP SEARCH', 'Game, project or console', V.term, 'Search', function (q) {
          if (!q) return;
          V.term = q;
          V.tab = i;
          V.chip = i;
          V.c = 0;
          V.zone = 'grid';
          draw();
        });
        return;
      }
      V.tab = i;
      V.chip = i;
      V.c = 0;
      V.zone = 'grid';
      draw();
    }
    V.act = function (a) {
      var L = list(),
        T = tabs();
      if (a === 'y') {
        menu('RECOMPS', 'Options', [
          [
            'Pick a console …',
            function () {
              chooseConsole();
            }
          ],
          [
            'Search …',
            function () {
              pickTab(T.length - 1);
            }
          ],
          [
            'Refresh the catalog',
            function () {
              load(true);
            },
            'Asks recomplauncher.com again (otherwise at most once per hour)'
          ],
          [
            'Catalog: recomplauncher.com',
            function () {
              invoke('recomps_open', { url: 'https://recomplauncher.com' });
            }
          ]
        ]);
        return;
      }
      if (a === 'lt' || a === 'rt') {
        // All and Installed; "Console" only if one is already chosen
        var max = V.origin ? 2 : 1,
          n = Math.max(0, Math.min(max, V.tab + (a === 'rt' ? 1 : -1)));
        if (n === V.tab) return;
        V.tab = n;
        V.chip = n;
        V.c = 0;
        V.zone = 'grid';
        draw();
        return;
      }
      if (a === 'b') {
        if (T[V.tab] && T[V.tab].k === 'search') {
          V.tab = 0;
          V.chip = 0;
          draw();
        } else K.storeBack();
        return;
      }
      if (V.zone === 'chips') {
        if (a === 'left') V.chip = Math.max(0, V.chip - 1);
        else if (a === 'right') V.chip = Math.min(T.length - 1, V.chip + 1);
        else if (a === 'down') {
          if (L.length) V.zone = 'grid';
        } else if (a === 'a') {
          pickTab(V.chip);
          return;
        } else return;
        draw();
        return;
      }
      if (!L.length) {
        if (a === 'up') {
          V.zone = 'chips';
          V.chip = V.tab;
          draw();
        }
        return;
      }
      if (a === 'left') {
        if (V.c % COLS) V.c--;
      } else if (a === 'right') {
        if (V.c % COLS < COLS - 1 && V.c < L.length - 1) V.c++;
      } else if (a === 'down') V.c = Math.min(L.length - 1, V.c + COLS);
      else if (a === 'up') {
        if (V.c < COLS) {
          V.zone = 'chips';
          V.chip = V.tab;
        } else V.c -= COLS;
      } else if (a === 'a') {
        detail(L[V.c]);
        return;
      } else return;
      draw();
    };
    V.click = function (e) {
      var ch = e.target.closest('[data-chip]');
      if (ch) {
        pickTab(+ch.dataset.chip);
        return;
      }
      var g = e.target.closest('.rc-g');
      if (g) {
        V.c = +g.dataset.i;
        V.zone = 'grid';
        draw();
        detail(list()[V.c]);
      }
    };
    return V;
  }
  K.views.recomp = recompView;
  window.irisRecomps = {
    load: load,
    apps: function () {
      return D.apps || [];
    }
  };
})();
