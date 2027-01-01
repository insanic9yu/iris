// Page "Iris Apps" in the store list: a curated list of open source apps that work fully with a controller
// (YouTube and Twitch clients and the like). Data and install: main/modules/apps/ in the main process (apps_list, apps_install …,
// event 'apps-progress'). Installed apps land in the library like games (store "App").
// Controls: D-pad/stick in the grid, A details, B back, LT/RT category, Y options. Detail page: install / open / update /
// uninstall, project page.
(function () {
  // from other files of the UI (namespace Iris, see util.js)
  var { irisMorph } = Iris.morph;
  var { glassPill } = Iris.pill;

  var K = window.irisViewKit;
  if (!K) return;
  var UI = K.UI,
    invoke = K.invoke,
    esc = K.esc,
    toast = K.toast,
    sec = K.sec,
    err = K.err,
    menu = K.menu;
  var CAT = { video: 'Video', music: 'Music', streaming: 'Streaming', social: 'Social', tools: 'Tools' };
  var D = { apps: null, categories: [], error: '', stale: false, warning: '', loading: false }; // catalog (from the main process)
  var redraw = null,
    redrawDetail = null;

  function catName(c) {
    return CAT[c] || 'Tools';
  }
  // brand color of an app (from the catalog, checked here again because it goes into a style)
  function color(a) {
    return /^#[0-9a-f]{6}$/i.test(a.color || '') ? a.color : '#5b6b8c';
  }
  function bg(a) {
    var c = color(a);
    return 'linear-gradient(150deg,color-mix(in srgb,' + c + ' 55%,#0b1020),' + c + ')';
  }
  function icon(a, cls) {
    return (
      '<span class="' +
      cls +
      '">' +
      (a.icon ? '<img alt="" src="' + esc(a.icon) + '">' : '<b>' + esc(a.name.charAt(0)) + '</b>') +
      '</span>'
    );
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
  function busy(s) {
    return !!(s && /^(downloading|verifying|installing|removing)$/.test(s.phase));
  }
  function stText(a) {
    var s = a.state || {};
    if (s.phase === 'downloading')
      return (
        'Downloading' +
        (s.total ? ' · ' + Math.round(s.p * 100) + ' % of ' + mb(s.total) : s.got ? ' · ' + mb(s.got) : '…') +
        (s.speed ? ' · ' + mb(s.speed) + '/s' : '') +
        (s.eta ? ' · ' + eta(s.eta) + ' left' : '')
      );
    if (s.phase === 'verifying') return 'Checking the download…';
    if (s.phase === 'installing') return a.scope === 'machine' ? 'Installing · confirm the Windows prompt' : 'Installing…';
    if (s.phase === 'removing') return 'Uninstalling…';
    if (s.phase === 'error') return 'Failed: ' + s.error;
    if (s.phase === 'canceled') return 'Canceled';
    if (s.installed)
      return a.update ? 'Update available · ' + (s.version || '?') + ' → ' + a.version : 'Installed · version ' + (s.version || a.version);
    return '';
  }

  // ---------- Data ----------
  // done: called once the list is there (store-hub.js: the tile shows how many apps are installed)
  function load(force, done) {
    if (D.loading) return;
    D.loading = true;
    if (redraw) redraw();
    invoke('apps_list', { force: !!force }).then(function (r) {
      D.loading = false;
      if (err(r)) {
        D.error = err(r);
        D.apps = D.apps || [];
      } else {
        D.apps = r.apps || [];
        D.categories = r.categories || [];
        D.error = r.error || '';
        D.stale = !!r.stale;
        D.warning = r.warning || '';
        if (D.stale) toast('Iris Apps: showing the saved catalog (' + D.error + ')');
        if (D.warning) toast(D.warning);
      }
      if (redraw) redraw();
      if (done) done();
    });
  }
  function byId(id) {
    var l = D.apps || [];
    for (var i = 0; i < l.length; i++) if (l[i].id === id) return l[i];
    return null;
  }
  if (window.irisNative)
    window.irisNative.listen('apps-progress', function (s) {
      if (!s || !s.id) return;
      var a = byId(s.id);
      if (a) {
        var was = a.state || {};
        a.state = s;
        if (s.done) a.update = false;
        if (s.done === 'installed') {
          toast(a.name + ' is installed · you find it in your library');
          if (window.irisRescan) window.irisRescan();
        } else if (s.done === 'updated') toast(a.name + ' was updated to ' + a.version);
        else if (s.phase === 'error' && was.phase !== 'error') toast(a.name + ': ' + s.error);
      }
      if (redrawDetail) redrawDetail();
      if (redraw && !UI.depth()) redraw();
    });

  // ---------- Opening (like a game from the library: play time, recently played) ----------
  function libGame(a) {
    var exe = String((a.state && a.state.exe) || '').toLowerCase(),
      G_ = Iris.app.G || [];
    for (var i = 0; i < G_.length; i++) if (String(G_[i].exe || '').toLowerCase() === exe) return G_[i];
    return null;
  }
  function launch(a) {
    var go = function (g) {
      if (!g) {
        toast('Could not find ' + a.name + ' in your library');
        return;
      }
      UI.closeAll();
      var el = sec.querySelector('.ap-g.on') || sec.querySelector('.ap-g');
      if (Iris.app.launch) Iris.app.launch(g, el);
    };
    var g = libGame(a);
    if (g) go(g);
    else if (window.irisRescan)
      irisRescan().then(function () {
        go(libGame(a));
      });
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
      if (busy(s)) {
        if (s.phase !== 'removing' && !(s.phase === 'installing' && a.scope === 'machine'))
          rows.push({ k: 'cancel', l: 'Cancel', s: stText(a) });
        else rows.push({ k: 'wait', l: 'Please wait', s: stText(a) });
      } else if (s.installed) {
        rows.push({ k: 'open', l: 'Open', s: 'Starts the app; Iris counts the time like for a game' });
        if (a.update)
          rows.push({ k: 'install', l: 'Update to ' + a.version, s: 'Runs the new installer of ' + a.name + ' · ' + mb(a.size) });
        rows.push({
          k: 'uninstall',
          l: 'Uninstall',
          s: 'Runs the uninstaller of ' + a.name,
          danger: true,
          confirm: true
        });
      } else
        rows.push({
          k: 'install',
          l: 'Install',
          s:
            (a.size ? mb(a.size) + ' · ' : '') +
            'from the GitHub release of the project' +
            (a.scope === 'machine' ? ' · Windows asks for admin rights' : '') +
            (s.phase === 'error' ? ' · ' + stText(a) : '')
        });
      rows.push({ k: 'repo', l: 'Project page', s: 'github.com/' + a.repo });
      foc = Math.min(foc, rows.length - 1);
    }
    scr.build = function (r) {
      var meta = [
        catName(a.category),
        a.version ? 'version ' + a.version : '',
        a.license ? a.license + ' license' : '',
        a.size ? mb(a.size) : ''
      ]
        .filter(Boolean)
        .join(' · ');
      var shot = (a.screenshots || [])[0];
      r.innerHTML =
        '<div class="mg-box ap-det" style="width:1560px"><div class="ap-dh">' +
        '<div class="ap-dart" style="background:' +
        bg(a) +
        '">' +
        (shot ? '<img class="ap-shot" alt="" src="' + esc(shot) + '">' : '') +
        icon(a, 'ap-dicon') +
        '</div>' +
        '<div class="ap-dtx"><div class="mg-t">IRIS APPS · ' +
        esc(catName(a.category).toUpperCase()) +
        '</div><div class="mg-sub">' +
        esc(a.name) +
        '</div>' +
        '<div class="ap-tag">' +
        esc(a.tagline) +
        '</div><div class="ap-meta">' +
        esc(meta) +
        '</div>' +
        '<p class="ap-desc">' +
        esc(a.description || '') +
        '</p></div></div>' +
        '<div id="apb"></div>' +
        UI.foot(
          [
            ['A', 'Select'],
            ['B', 'Back']
          ],
          'Open source · works with a controller'
        ) +
        '</div>';
      scr.update();
    };
    scr.update = function () {
      var b = document.getElementById('apb');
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
        invoke('apps_install', { id: a.id }).then(function (r) {
          if (err(r)) toast(err(r));
          else {
            a.state = r;
            scr.update();
          }
        });
      else if (x.k === 'cancel')
        invoke('apps_cancel', { id: a.id }).then(function (r) {
          if (err(r)) toast(err(r));
        });
      else if (x.k === 'open') launch(a);
      else if (x.k === 'uninstall')
        invoke('apps_uninstall', { id: a.id }).then(function (r) {
          if (err(r)) {
            toast(err(r));
            return;
          }
          a.state = r;
          a.update = false;
          toast(a.name + ' was uninstalled');
          if (window.irisRescan) irisRescan();
          scr.update();
        });
      else if (x.k === 'repo')
        invoke('apps_open', { id: a.id }).then(function (r) {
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

  // ---------- Grid of tiles ----------
  function appsView() {
    var V = { tab: 0, c: 0, zone: 'grid', chip: 0 },
      mine = ++K.token,
      COLS = 3,
      ROWH = 290,
      VISROWS = 2;
    // All, Installed, then the categories that have apps (in the order of the catalog format)
    function tabs() {
      var T = [
        { k: 'all', l: 'All' },
        { k: 'inst', l: 'Installed' }
      ];
      (D.categories.length ? D.categories : Object.keys(CAT)).forEach(function (c) {
        if (
          (D.apps || []).some(function (a) {
            return a.category === c;
          })
        )
          T.push({ k: c, l: catName(c) });
      });
      return T;
    }
    function list() {
      var t = tabs()[V.tab] || { k: 'all' },
        L = D.apps || [];
      if (t.k === 'inst')
        L = L.filter(function (a) {
          return a.state && (a.state.installed || busy(a.state));
        });
      else if (t.k !== 'all')
        L = L.filter(function (a) {
          return a.category === t.k;
        });
      return L.slice().sort(function (x, y) {
        return x.name.localeCompare(y.name);
      });
    }
    // off: the row is outside the visible ones; it is hidden by opacity, not by the edge of the grid, so the grid can
    // keep room for the glow of the selected tile (--glow-room, css/glass.css)
    function card(a, i, on, off) {
      var s = a.state || {},
        badge = busy(s)
          ? s.phase === 'downloading' && s.total
            ? Math.round(s.p * 100) + '%'
            : '…'
          : s.installed
            ? a.update
              ? 'Update'
              : 'Installed'
            : '';
      return (
        '<button class="ap-g' +
        (on ? ' on' : '') +
        (off ? ' off' : '') +
        '" data-i="' +
        i +
        '" style="background:' +
        bg(a) +
        '">' +
        icon(a, 'ap-icon') +
        '<span class="ap-n">' +
        esc(a.name) +
        '</span><span class="ap-s">' +
        esc(a.tagline) +
        '</span>' +
        (badge ? '<i class="ap-badge' + (a.update ? ' up' : busy(s) ? ' run' : '') + '">' + esc(badge) + '</i>' : '') +
        '</button>'
      );
    }
    function draw() {
      if (mine !== K.token) return;
      var T = tabs();
      if (V.tab >= T.length) V.tab = 0;
      if (V.chip >= T.length) V.chip = 0;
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
      if (!D.apps) body = '<div class="sv-empty">Loading Iris Apps…</div>';
      else if (!D.apps.length && D.error)
        body =
          '<div class="sv-empty">The list of Iris Apps could not be loaded.<br>' + esc(D.error) + '<br><br>Press Y to try again.</div>';
      else if (!L.length)
        body =
          '<div class="sv-empty">' +
          (T[V.tab].k === 'inst' ? 'No apps installed yet. Pick one under All and press A.' : 'Nothing here yet.') +
          '</div>';
      else {
        V.c = Math.min(V.c, L.length - 1);
        var row = Math.floor(V.c / COLS),
          top = Math.max(0, Math.min(row - (VISROWS - 1), Math.ceil(L.length / COLS) - VISROWS)),
          cur = L[V.c],
          st = stText(cur);
        body =
          '<div class="rc-info"><b>' +
          esc(cur.name) +
          '</b><span>' +
          esc(catName(cur.category)) +
          (cur.license ? ' · ' + esc(cur.license) : '') +
          '</span>' +
          (st ? '<span class="rc-st">' + esc(st) + '</span>' : '') +
          '<em>' +
          (V.c + 1) +
          ' / ' +
          L.length +
          '</em></div>' +
          '<div class="ap-grid"><div class="ap-track" style="transform:translateY(' +
          -top * ROWH +
          'px)">' +
          L.map(function (a, i) {
            var r = Math.floor(i / COLS);
            return card(a, i, V.zone === 'grid' && i === V.c, r < top || r > top + VISROWS - 1);
          }).join('') +
          '</div></div>' +
          '<div class="rc-src">Open source apps that work with a controller · installers come from each project\'s GitHub releases</div>' +
          '<div class="al-dh rc-keys"><span><b class="w">LT</b><b class="w">RT</b>Category</span><span><b>A</b>' +
          (V.zone === 'chips' ? 'Choose' : 'Details') +
          '</span><span><b>Y</b>Options</span><span><b>B</b>Stores</span></div>';
      }
      irisMorph(
        sec,
        '<div class="sv-head"><h1 class="sh">Iris Apps</h1><div class="sv-chips">' +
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
      if (K.isActive('apps') && mine === K.token) draw();
    };
    V.start = function () {
      draw();
      if (!D.apps || D.error) load();
    };
    function pickTab(i) {
      if (!tabs()[i]) return;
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
        menu('IRIS APPS', 'Options', [
          [
            'Refresh the list',
            function () {
              load(true);
            },
            'Asks for the newest list of apps (otherwise at most once per hour)'
          ]
        ]);
        return;
      }
      if (a === 'lt' || a === 'rt') {
        var n = Math.max(0, Math.min(T.length - 1, V.tab + (a === 'rt' ? 1 : -1)));
        if (n !== V.tab) pickTab(n);
        return;
      }
      if (a === 'b') {
        K.storeBack();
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
      var g = e.target.closest('.ap-g');
      if (g) {
        V.c = +g.dataset.i;
        V.zone = 'grid';
        draw();
        detail(list()[V.c]);
      }
    };
    return V;
  }
  K.views.apps = appsView;
  window.irisApps = {
    load: load,
    apps: function () {
      return D.apps || [];
    }
  };
})();
