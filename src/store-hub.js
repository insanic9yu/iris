// Stores: list of the stores (Steam, Altstore, itch.io, Recomp, all as modules). Spotify has its own tab (MEDIA). At the top there is only one tab "Stores" instead of one per store.
// Depending on the setting (Settings → Stores → "Stores opens") "Stores" opens the last visited store or this list.
// (Internally the view is still called 'store'.)
// B at the start of a store comes back here (K.storeBack in view-kit.js), B here goes to Home.
// A new store only needs an entry in STORES (or as a module the hook 'stores', see Iris.mods in util.js)
// and a view in K.views.
// A store with section: 'apps' (Iris Apps) is not a game store: it gets its own row "Apps" below the game stores.
// Below that: the row "Downloads" from all sources (downloads.js). Down moves into it, A opens the actions.
(function () {
  // from other files of the UI (namespace Iris, see util.js)
  var { irisMorph } = Iris.morph;
  var { irisAnim } = Iris.app;

  var K = window.irisViewKit;
  if (!K) return;
  var esc = K.esc,
    invoke = K.invoke,
    sec = K.sec,
    go = K.go,
    toast = K.toast;

  // id: remembered as the last visited store; view: view in K.views; c: color gradient of the tile (c[1] also for the
  // badge on downloads with src); order: place in the row. Modules bring their store through Iris.mods ('stores'),
  // with refresh(done) for values from the main process (done redraws the list).
  var STORES = []; // own stores of the core (none at the moment; Steam comes from modules/steam-online)
  // all stores: own ones and those of the modules, by order (view-kit.js reads K.stores for K.openStore)
  function stores() {
    return STORES.concat(Iris.mods.collect('stores')).sort(function (a, b) {
      return (a.order || 0) - (b.order || 0);
    });
  }
  Object.defineProperty(K, 'stores', { get: stores });

  function hubView() {
    var V = { c: 0, zone: 'tiles', apps: 0, dl: 0, up: 0 },
      ALL = stores(),
      SL = ALL.filter(function (s) {
        return s.section !== 'apps';
      }),
      AL = ALL.filter(function (s) {
        return s.section === 'apps';
      }),
      mine = ++K.token,
      DL = window.irisDownloads,
      DVIS = 4;
    // Rows below the game stores: 'apps' = Iris Apps, 'dl' = Downloads, 'up' = Steam updates
    var ROWS = ['apps', 'dl', 'up'];
    function items(z) {
      if (z === 'apps') return AL;
      return (DL ? DL.list() : []).filter(function (x) {
        return (x.src === 'Steam update') === (z === 'up');
      });
    }
    // next non-empty row in direction d (otherwise back to the stores or stay)
    function step(d) {
      for (var i = ROWS.indexOf(V.zone) + d; i >= 0 && i < ROWS.length; i += d) if (items(ROWS[i]).length) return ROWS[i];
      return d < 0 ? 'tiles' : V.zone;
    }
    var SRC = {
      Steam: '#2A5D8C',
      'Steam update': '#2A5D8C',
      Browser: '#3B8FD9'
    };
    // Badge on a download: fixed color or that of a module's store (src, c[1])
    function tagColor(src) {
      if (SRC[src]) return SRC[src];
      for (var i = 0; i < ALL.length; i++) if (ALL[i].src === src) return ALL[i].c[1];
      return '#7F8CA5';
    }
    function card(it, z, i) {
      var pct = it.p == null ? null : Math.round(it.p * 100);
      return (
        '<button class="hub-d ' +
        it.cls +
        (V.zone === z && i === V[z] ? ' on' : '') +
        '" data-z="' +
        z +
        '" data-d="' +
        i +
        '">' +
        '<span class="hub-dtag" style="background:' +
        tagColor(it.src) +
        '">' +
        esc(it.src === 'Steam update' ? 'Steam' : it.src) +
        '</span>' +
        '<span class="hub-dn">' +
        esc(it.name) +
        '</span><span class="hub-dt">' +
        esc(it.text) +
        '</span>' +
        '<span class="hub-db' +
        (pct == null && it.active ? ' busy' : '') +
        '"><i style="width:' +
        (pct == null ? (it.active ? 30 : 0) : pct) +
        '%"></i></span></button>'
      );
    }
    function row(z, title, none) {
      var L = items(z);
      if (!L.length) {
        if (V.zone === z) V.zone = 'tiles';
        return '<div class="hub-dl"><div class="hub-dh">' + title + '<span class="hub-du">' + none + '</span></div></div>';
      }
      V[z] = Math.min(V[z], L.length - 1);
      var off = Math.max(0, Math.min(V[z] - (DVIS - 1), L.length - DVIS));
      var act = L.filter(function (x) {
        return x.active;
      }).length;
      var wait =
        z === 'up'
          ? L.filter(function (x) {
              return !x.done && !x.active;
            }).length
          : 0;
      return (
        '<div class="hub-dl"><div class="hub-dh">' +
        title +
        (act ? '<span>' + act + ' running</span>' : '') +
        (wait ? '<span class="hub-du">' + wait + ' waiting</span>' : '') +
        (L.length > DVIS ? '<em>' + (V[z] + 1) + ' / ' + L.length + '</em>' : '') +
        '</div><div class="hub-drow">' +
        L.slice(off, off + DVIS)
          .map(function (it, j) {
            return card(it, z, off + j);
          })
          .join('') +
        '</div></div>'
      );
    }
    function openDl(z, i) {
      var it = items(z)[i];
      if (!it) return;
      var acts = DL.actions(it);
      if (!acts.length) {
        toast(it.text);
        return;
      }
      K.menu(it.src.toUpperCase(), it.name, acts.concat([['Close', function () {}]]));
    }
    var last = K.lastStore();
    SL.forEach(function (s, i) {
      if (s.id === last) V.c = i;
    });
    AL.forEach(function (s, i) {
      if (s.id === last) {
        V.zone = 'apps';
        V.apps = i;
      }
    });
    // Row "Apps": wide tiles, one per app store
    function appsRow() {
      if (!AL.length) return '';
      return (
        '<div class="hub-dl hub-apps"><div class="hub-dh">Apps</div><div class="hub-drow">' +
        AL.map(function (s, i) {
          return (
            '<button class="hub-t hub-wide' +
            (V.zone === 'apps' && i === V.apps ? ' on' : '') +
            '" data-a="' +
            i +
            '" style="--c:' +
            s.c[1] +
            ';background:linear-gradient(120deg,' +
            s.c[0] +
            ',' +
            s.c[1] +
            ')"><span class="hub-n">' +
            esc(s.name) +
            '</span><span class="hub-s">' +
            esc(s.sub()) +
            '</span>' +
            (s.id === last ? '<span class="hub-l">Last visited</span>' : '') +
            '</button>'
          );
        }).join('') +
        '</div></div>'
      );
    }

    function draw() {
      var tiles = SL.map(function (s, i) {
        return (
          '<button class="hub-t' +
          (i === V.c && V.zone === 'tiles' ? ' on' : '') +
          '" data-i="' +
          i +
          '" style="--c:' +
          s.c[1] +
          ';background:linear-gradient(150deg,' +
          s.c[0] +
          ',' +
          s.c[1] +
          ')">' +
          '<span class="hub-n">' +
          esc(s.name) +
          '</span><span class="hub-s">' +
          esc(s.sub()) +
          '</span>' +
          (s.id === last ? '<span class="hub-l">Last visited</span>' : '') +
          '</button>'
        );
      }).join('');
      var rows = appsRow() + row('dl', 'Downloads', 'Nothing right now') + row('up', 'Updates', 'All up to date');
      var any = AL.length || items('dl').length || items('up').length,
        inRow = V.zone !== 'tiles';
      irisMorph(
        sec,
        '<div class="sv-head"><h1 class="sh">Stores</h1></div><div class="sv-view"><div class="hub-row' +
          (Iris.app.irisAnim && irisAnim() ? ' anim-in' : '') +
          '">' +
          tiles +
          '</div>' +
          rows +
          '<div class="hub-h"><span><b>A</b>' +
          (V.zone === 'apps' ? 'Open' : inRow ? 'Options' : 'Open store') +
          '</span><span><b>B</b>' +
          (inRow ? 'Back to stores' : 'Home') +
          '</span>' +
          (any ? '<span><b class="w">↑</b><b class="w">↓</b>Switch row</span>' : '') +
          '</div></div>'
      );
    }
    V.draw = draw;
    hubDraw = function () {
      if (mine === K.token && K.isActive('') && !K.UI.depth()) draw();
    };
    if (DL) DL.poll(); // fetch the current state right away (Steam updates, modules like the Altstore: TorBox)
    V.start = function () {
      draw();
      ALL.forEach(function (s) {
        if (s.refresh)
          s.refresh(function () {
            if (mine === K.token) draw();
          }); // e.g. itch.io: key set? Altstore: how many scrapers?
      });
    };
    V.act = function (a) {
      if (V.zone !== 'tiles') {
        var z = V.zone,
          n = items(z).length;
        if (a === 'left') V[z] = Math.max(0, V[z] - 1);
        else if (a === 'right') V[z] = Math.min(n - 1, V[z] + 1);
        else if (a === 'up') V.zone = step(-1);
        else if (a === 'down') V.zone = step(1);
        else if (a === 'a') {
          if (z === 'apps') K.openStore(AL[V.apps].id);
          else openDl(z, V[z]);
          return;
        } else if (a === 'b') {
          V.zone = 'tiles';
        } else return;
        draw();
        return;
      }
      if (a === 'left') V.c = Math.max(0, V.c - 1);
      else if (a === 'right') V.c = Math.min(SL.length - 1, V.c + 1);
      else if (a === 'down') {
        V.zone = step(1);
        if (V.zone === 'tiles') return;
      } else if (a === 'a') {
        K.openStore(SL[V.c].id);
        return;
      } else if (a === 'b') {
        go('home');
        return;
      } else return;
      draw();
    };
    V.click = function (e) {
      var ap = e.target.closest('[data-a]');
      if (ap) {
        V.zone = 'apps';
        V.apps = +ap.dataset.a;
        K.openStore(AL[V.apps].id);
        return;
      }
      var dc = e.target.closest('.hub-d');
      if (dc) {
        var z = dc.dataset.z;
        V.zone = z;
        V[z] = +dc.dataset.d;
        draw();
        openDl(z, V[z]);
        return;
      }
      var t = e.target.closest('.hub-t');
      if (t) {
        V.c = +t.dataset.i;
        K.openStore(SL[V.c].id);
      }
    };
    return V;
  }
  K.views.storehub = hubView;
  // Downloads change all the time: redraw the open list; while it is open, poll more often (Altstore: TorBox)
  var hubDraw = null;
  if (window.irisDownloads) {
    irisDownloads.onChange(function () {
      if (hubDraw) hubDraw();
    });
    irisDownloads.watch(function () {
      return K.isActive('');
    });
  }
})();
