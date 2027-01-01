// itch.io store in the store list (store-hub.js). Same layout as Steam and Altstore: banner with the selected
// game, below it the cover row, at the top the tabs: Popular, Top rated, New & popular, Free, On sale, Installed, Search.
// Data and install come from the main process (main/modules/itch/itch.js): itch_browse, itch_install, itch_uninstall …
// Installing needs an itch.io API key (Settings → Stores or on the first install).
(function () {
  // from other files of the UI (namespace Iris, see util.js)
  var { irisMorph } = Iris.morph;
  var { apply, irisAnim, save } = Iris.app;
  var { glassPill } = Iris.pill;

  var K = window.irisViewKit;
  if (!K) return;
  var UI = K.UI,
    invoke = K.invoke,
    esc = K.esc,
    toast = K.toast,
    sec = K.sec,
    err = K.err,
    menu = K.menu,
    askText = K.askText,
    img = K.img;
  var CATS = [
    ['popular', 'Popular'],
    ['top', 'Top rated'],
    ['fresh', 'New & popular'],
    ['free', 'Free'],
    ['sale', 'On sale']
  ];
  var JOBS = {}; // game URL → install state (from the main process)
  // "Controller only" (Settings → Stores, S.itchPad: 0 = on, 1 = off): only games that state gamepad/Xbox controller support
  function padOn() {
    return !(Iris.app.S && Iris.app.S.itchPad === 1);
  }
  var redraw = null; // redraws the open itch store (if it is open)

  function hue(s) {
    var h = 0;
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return h % 360;
  }
  function bg(t) {
    var h = hue(t);
    return 'linear-gradient(150deg,hsl(' + h + ' 45% 26%),hsl(' + ((h + 40) % 360) + ' 50% 14%))';
  }
  function mb(n) {
    return n >= 1073741824
      ? (n / 1073741824).toFixed(1) + ' GB'
      : n >= 1048576
        ? Math.round(n / 1048576) + ' MB'
        : Math.round(n / 1024) + ' KB';
  }
  function eta(s) {
    return s >= 3600
      ? Math.floor(s / 3600) + ' h ' + Math.floor((s % 3600) / 60) + ' min'
      : s >= 60
        ? Math.floor(s / 60) + ' min'
        : s + ' s';
  }
  function jobText(j) {
    if (!j) return '';
    if (j.phase === 'queued') return 'Waiting to install…';
    if (j.phase === 'downloading' && j.note) return 'Downloading · ' + j.note;
    if (j.phase === 'downloading')
      return (
        'Downloading' +
        (j.total ? ' · ' + Math.round(j.p * 100) + ' % of ' + mb(j.total) : j.got ? ' · ' + mb(j.got) : '…') +
        (j.speed ? ' · ' + mb(j.speed) + '/s' : '') +
        (j.eta ? ' · ' + eta(j.eta) + ' left' : '')
      );
    if (j.phase === 'extracting') return 'Unpacking…';
    if (j.phase === 'installed') return 'Installed' + (j.added ? ' · in your library' : ' · add the game with “Add games”');
    if (j.phase === 'error') return 'Install failed: ' + j.error;
    if (j.phase === 'canceled') return 'Install canceled';
    return '';
  }
  const busy = j => !!(j && /^(queued|downloading|extracting)$/.test(j.phase));

  // ---------- Key ----------
  function askKey(cb) {
    askText('ITCH.IO', 'Paste your API key (itch.io → Settings → API keys → Generate new API key)', '', 'Save', function (t) {
      if (!t) {
        if (cb) cb(false);
        return;
      }
      invoke('itch_set_key', { key: t })
        .then(function (r) {
          if (r && r.error) {
            toast(r.error);
            if (cb) cb(false);
            return;
          }
          toast('itch.io key saved');
          if (cb) cb(true);
        })
        .catch(function () {
          toast('Could not save the key');
          if (cb) cb(false);
        });
    });
  }
  window.irisItch = { askKey: askKey };

  // ---------- Install state ----------
  function setJob(j) {
    if (!j || !j.url) return;
    if (j.phase === 'uninstalled') delete JOBS[j.url];
    else JOBS[j.url] = j;
  }
  invoke('itch_installs')
    .then(function (r) {
      if (r && Array.isArray(r.items)) {
        r.items.forEach(setJob);
        if (redraw) redraw();
      }
    })
    .catch(function () {});
  if (window.irisNative)
    window.irisNative.listen('itch-progress', function (m) {
      if (!m) return;
      var was = JOBS[m.url];
      setJob(m);
      if (m.phase === 'installed' && (!was || was.phase !== 'installed')) {
        toast(m.name + ' is installed');
        if (window.irisRescan) window.irisRescan();
      } else if (m.phase === 'error' && (!was || was.phase !== 'error')) toast('Install failed: ' + m.error);
      else if (m.phase === 'uninstalled') {
        var G_ = Iris.app.G,
          low = String(m.exe || '').toLowerCase();
        if (Array.isArray(G_) && low)
          for (var i = G_.length - 1; i >= 0; i--) if (String(G_[i].exe || '').toLowerCase() === low) G_.splice(i, 1);
        if (Iris.app.view === 'library' && Iris.library.buildLib) Iris.library.buildLib();
        else if (Iris.app.view === 'home' && Iris.home.build) Iris.home.build();
        toast(m.name + ' was uninstalled');
      }
      if (redraw && !UI.depth()) redraw();
    });

  function install(g, cb) {
    function go() {
      invoke('itch_install', { url: g.url, title: g.title, cover: g.cover }).then(function (r) {
        if (r && r.error) {
          if (/API key/.test(r.error)) {
            askKey(function (ok) {
              if (ok) go();
            });
            return;
          }
          toast(r.error);
          return;
        }
        toast('Installing ' + g.title + '…');
        if (cb) cb();
      });
    }
    go();
  }

  // ================= Detail page =================
  function detailScreen(g) {
    var scr = {},
      foc = 0,
      rows = [],
      conf = '';
    function mk() {
      var j = JOBS[g.url];
      rows = [];
      if (busy(j)) rows.push({ k: 'cancel', l: 'Cancel install', s: jobText(j) });
      else if (j && j.phase === 'installed') {
        rows.push({ k: 'folder', l: 'Open game folder', s: j.target });
        rows.push({ k: 'uninstall', l: 'Uninstall', s: 'Deletes the game folder', danger: true, confirm: true });
      } else {
        rows.push({
          k: 'install',
          l: g.free ? 'Install' : 'Install (if you own it)',
          s: g.free
            ? 'Downloads the Windows version and adds it to your library'
            : 'Paid game: buy it on itch.io first, then install it here'
        });
      }
      rows.push({ k: 'web', l: 'Open on itch.io', s: g.url.replace(/^https:\/\//, '') });
      foc = Math.min(foc, rows.length - 1);
    }
    scr.build = function (r) {
      mk();
      var kv = [['Price', g.price || '—']];
      if (g.genre) kv.push(['Genre', g.genre]);
      var j = JOBS[g.url];
      if (j) kv.push(['Status', jobText(j)]);
      r.innerHTML =
        '<div class="mg-box" style="width:1200px"><div class="mg-t">ITCH.IO</div><div class="mg-sub">' +
        esc(g.title) +
        '</div>' +
        '<div class="it-det">' +
        (g.cover ? img(g.cover, '', 'it-dcov') : '') +
        '<div class="it-dtx">' +
        '<div class="dt-kv" style="margin:0 0 14px">' +
        kv
          .map(function (x) {
            return '<span>' + esc(x[0]) + '</span><span>' + esc(x[1]) + '</span>';
          })
          .join('') +
        '</div>' +
        '<p class="it-desc">' +
        esc(g.text || '') +
        '</p></div></div>' +
        '<div id="itb"></div>' +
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
      var b = document.getElementById('itb');
      if (!b) return;
      irisMorph(
        b,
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
        install(g, function () {
          UI.close();
        });
      else if (x.k === 'cancel')
        invoke('itch_cancel', { url: g.url }).then(function (r) {
          if (r && r.error) toast(r.error);
          else {
            toast('Install canceled');
            UI.close();
          }
        });
      else if (x.k === 'uninstall')
        invoke('itch_uninstall', { url: g.url }).then(function (r) {
          if (r && r.error) {
            toast(r.error);
            return;
          }
          setJob(r);
          UI.close();
          if (redraw) redraw();
        }); // message comes via itch-progress
      else if (x.k === 'folder')
        invoke('itch_show', { url: g.url }).then(function (r) {
          if (r && r.error) toast(r.error);
        });
      else if (x.k === 'web')
        invoke('itch_open', { url: g.url }).then(function (r) {
          if (r && r.error) toast(r.error);
        });
    }
    scr.click = function (e) {
      var b = e.target.closest('.mg-o');
      if (b) {
        foc = +b.dataset.i;
        run();
      }
    };
    scr.act = function (a) {
      if (a === 'b') {
        UI.close();
        return;
      }
      if (a === 'up') {
        foc = Math.max(0, foc - 1);
        conf = '';
      } else if (a === 'down') {
        foc = Math.min(rows.length - 1, foc + 1);
        conf = '';
      } else if (a === 'a') {
        run();
        return;
      }
      scr.update();
    };
    return scr;
  }

  // ================= Loading =================
  function itchView() {
    var V = { mode: 'browse', cat: 0, cache: {}, items: [], c: 0, zone: 'row', chip: 0, loading: false, msg: '', term: '' };
    var mine = ++K.token;

    function chipList() {
      var l = CATS.map(function (c, i) {
        return { k: 'cat', i: i, l: c[1] };
      });
      l.push({ k: 'installed', l: 'Installed' }, { k: 'search', l: 'Search' });
      return l;
    }
    function isActive(c) {
      return c.k === 'cat' ? V.mode === 'browse' && V.cat === c.i : V.mode === c.k;
    }
    function activeChip() {
      var l = chipList();
      for (var i = 0; i < l.length; i++) if (isActive(l[i])) return i;
      return 0;
    }
    function installedList() {
      return Object.keys(JOBS).map(function (u) {
        var j = JOBS[u];
        return { url: u, title: j.name, cover: j.cover, price: '', genre: '', text: jobText(j), free: true };
      });
    }
    function list() {
      if (V.mode === 'installed') return installedList();
      return V.mode === 'browse' ? V.cache[CATS[V.cat][0] + (padOn() ? ':pad' : '')] || [] : V.items;
    }
    function cur1() {
      return list()[V.c];
    }
    function label() {
      if (V.mode === 'installed') return 'Installed through Iris';
      return (V.mode === 'search' ? 'Results for “' + V.term + '”' : CATS[V.cat][1]) + (padOn() ? ' · 🎮 Controller only' : '');
    }

    function infoLine(g, total) {
      var j = JOBS[g.url],
        text = j ? jobText(j) : g.text || '';
      return K.info(
        g.title,
        [
          g.price ? '<span class="rc-st">' + esc(g.price) + '</span>' : '',
          g.genre ? '<span>' + esc(g.genre) + '</span>' : '',
          text ? '<span>' + esc(text) + '</span>' : ''
        ],
        (V.mode === 'browse' && !padOn() ? '' : label() + ' · ') + (V.c + 1) + ' / ' + total
      );
    }
    function card(g, i, on) {
      var j = JOBS[g.url],
        badge = j
          ? j.phase === 'installed'
            ? '✓'
            : busy(j)
              ? j.phase === 'downloading' && j.total
                ? Math.round(j.p * 100) + '%'
                : '…'
              : ''
          : '';
      return (
        '<div class="sv-g' +
        (on ? ' on' : '') +
        '" data-id="' +
        i +
        '"><div class="sv-c it-c' +
        (g.cover ? '' : ' noimg') +
        '" style="background:' +
        bg(g.title) +
        '">' +
        (g.cover ? img(g.cover, '', 'it-cblur') + img(g.cover, '', 'it-cf') : '') +
        '<div class="sv-n">' +
        esc(g.title) +
        '</div>' +
        (badge ? '<i class="sv-w it-badge">' + esc(badge) + '</i>' : '') +
        '</div>' +
        '<div class="sv-t">' +
        esc(g.title) +
        '</div><div class="sv-p"><span>' +
        esc(g.price || '') +
        '</span></div></div>'
      );
    }
    function draw() {
      if (mine !== K.token) return;
      var chips = chipList()
        .map(function (c, i) {
          return (
            '<button class="sv-chip' +
            (V.zone === 'chips' && V.chip === i ? ' foc' : '') +
            '" aria-pressed="' +
            isActive(c) +
            '" data-chip="' +
            i +
            '">' +
            esc(c.l) +
            '</button>'
          );
        })
        .join('');
      var L = list(),
        body;
      if (V.loading) body = '<div class="sv-empty">Loading…</div>';
      else if (!L.length)
        body =
          '<div class="sv-empty">' +
          esc(V.msg || (V.mode === 'installed' ? 'Nothing installed from itch.io yet. Open a game and choose Install.' : 'Nothing here.')) +
          '</div>';
      else {
        V.c = Math.min(V.c, L.length - 1);
        body =
          infoLine(L[V.c], L.length) +
          K.grid(L, V.c, V.zone === 'row', Iris.app.irisAnim && irisAnim(), card) +
          K.keys('Category', [
            ['A', V.zone === 'chips' ? 'Choose' : 'Details'],
            ['Y', 'Options']
          ]);
      }
      irisMorph(
        sec,
        '<div class="sv-head"><h1 class="sh">itch.io</h1><div class="sv-chips">' +
          chips +
          '<i class="navpill"></i></div></div><div class="sv-view">' +
          body +
          '</div>'
      );
      var box = sec.querySelector('.sv-chips');
      if (box) {
        glassPill(box, box.querySelector('.sv-chip[aria-pressed="true"]'));
        var pill = box.querySelector('.navpill');
        if (pill) pill.classList.toggle('foc', !!box.querySelector('.sv-chip.foc[aria-pressed="true"]'));
      }
    }
    V.draw = draw;
    redraw = function () {
      if (K.isActive('itch') && mine === K.token) draw();
    };

    function load(force) {
      if (V.mode === 'installed') {
        draw();
        return;
      }
      var cat = CATS[V.cat][0],
        term = V.mode === 'search' ? V.term : '',
        pad = padOn(),
        ck = cat + (pad ? ':pad' : '');
      if (!term && V.cache[ck] && !force) {
        V.c = 0;
        draw();
        return;
      }
      V.msg = '';
      V.loading = true;
      draw();
      invoke('itch_browse', { cat: cat, term: term, pad: pad }).then(function (r) {
        if (mine !== K.token) return;
        V.loading = false;
        if (err(r)) {
          V.msg = 'itch.io could not be loaded: ' + err(r);
          if (term) V.items = [];
        } else if (term) {
          V.items = r.items || [];
          if (!V.items.length)
            V.msg =
              'Nothing found for “' +
              term +
              '”' +
              (r.via === 'tag'
                ? pad
                  ? ' (with Controller only, Search looks for tags; turn it off under Y for a full search)'
                  : ' (without an itch.io key, Search looks for tags)'
                : '');
        } else V.cache[ck] = r.items || [];
        V.c = 0;
        draw();
      });
    }
    V.start = function () {
      load();
    };

    function setMode(m) {
      if (m === 'search') {
        askText('ITCH.IO SEARCH', 'What are you looking for?', V.term, 'Search', function (t) {
          if (!t) return;
          V.term = t;
          V.mode = 'search';
          V.zone = 'row';
          V.chip = activeChip();
          load();
        });
        return;
      }
      V.mode = m;
      V.zone = 'row';
      V.c = 0;
      V.chip = activeChip();
      load();
    }
    function pickChip(i) {
      var c = chipList()[i];
      if (!c) return;
      V.chip = i;
      if (c.k === 'cat') {
        V.mode = 'browse';
        V.cat = c.i;
        V.zone = 'row';
        V.c = 0;
        load();
      } else setMode(c.k);
    }
    function stepTab(d) {
      var cl = chipList(),
        order = [],
        idx = -1;
      cl.forEach(function (c, i) {
        if (c.k !== 'search') order.push(i);
      });
      order.forEach(function (ci, p) {
        if (isActive(cl[ci])) idx = p;
      });
      if (idx < 0) idx = V.cat;
      var next = Math.max(0, Math.min(order.length - 1, idx + d));
      if (next === idx) return;
      pickChip(order[next]);
    }
    function options() {
      menu('ITCH.IO', 'Options', [
        [
          'Controller only: ' + (padOn() ? 'On' : 'Off'),
          function () {
            if (Iris.app.S) {
              Iris.app.S.itchPad = padOn() ? 1 : 0;
              if (Iris.app.save) save();
              if (Iris.app.apply) apply();
            }
            toast(padOn() ? 'Showing only games with controller support' : 'Showing all games');
            V.c = 0;
            load();
          },
          'Only games whose developers list gamepad or Xbox controller support'
        ],
        [
          'Search…',
          function () {
            setMode('search');
          }
        ],
        [
          'Installed games',
          function () {
            setMode('installed');
          }
        ],
        [
          'Refresh',
          function () {
            load(true);
          }
        ],
        [
          'itch.io API key…',
          function () {
            askKey();
          }
        ]
      ]);
    }

    V.act = function (a) {
      if (a === 'y') {
        options();
        return;
      }
      if (a === 'lt' || a === 'rt') {
        stepTab(a === 'rt' ? 1 : -1);
        return;
      }
      if (a === 'b') {
        if (V.mode !== 'browse') {
          V.mode = 'browse';
          V.chip = activeChip();
          load();
        } else K.storeBack();
        return;
      }
      var L = list();
      if (V.zone === 'chips') {
        var cl = chipList(),
          c;
        if (a === 'left' || a === 'right') {
          V.chip = Math.max(0, Math.min(cl.length - 1, V.chip + (a === 'left' ? -1 : 1)));
          c = cl[V.chip];
          if (c.k === 'cat' && !isActive(c)) {
            V.mode = 'browse';
            V.cat = c.i;
            V.c = 0;
            load();
            return;
          }
        } else if (a === 'down' && L.length) V.zone = 'row';
        else if (a === 'a') {
          c = cl[V.chip];
          if (c.k === 'cat') {
            V.zone = 'row';
            draw();
            return;
          }
          setMode(c.k);
          return;
        } else return;
        draw();
        return;
      }
      if (!L.length) {
        if (a === 'up') {
          V.zone = 'chips';
          V.chip = activeChip();
          draw();
        }
        return;
      }
      if (/^(left|right|up|down)$/.test(a)) {
        var to = K.gridMove(a, V.c, L.length);
        if (to < 0) {
          V.zone = 'chips';
          V.chip = activeChip();
        } else V.c = to;
      } else if (a === 'a') {
        UI.open(detailScreen(cur1()));
        return;
      } else return;
      draw();
    };
    V.click = function (e) {
      var ch = e.target.closest('[data-chip]');
      if (ch) {
        pickChip(+ch.dataset.chip);
        return;
      }
      var gc = e.target.closest('.sv-g');
      if (gc) {
        V.c = +gc.dataset.id;
        V.zone = 'row';
        draw();
        UI.open(detailScreen(cur1()));
      }
    };
    return V;
  }

  K.views.itch = itchView;
})();
