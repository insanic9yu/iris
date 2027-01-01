// Shared frame for the store-like tabs (formerly the core of steam-ui.js): the section #steamv, small helpers (images,
// menu, text input) and the integration into Iris (irisViews). The views register in window.irisViewKit.views
// (formerly irisSteamKit, from the time when only Steam used it): Steam (modules/steam-online), Altstore, itch.io, Recomps,
// Spotify, browser, file manager … K.tabs lists the tabs this frame drives; a module adds its own (Steam: friends, profile).
// The tab "Stores" (internally 'store') is a hub for all stores (store-hub.js): Steam (steam-store.js), Altstore (altstore-view.js) …
// Which one is open right now is in storeSub ('' = list); K.openStore / K.storeBack switch, K.isActive asks.
(function () {
  // from other files of the UI (namespace Iris, see util.js)
  var { irisMorph } = Iris.morph;

  var N = window.irisNative,
    UI = window.irisUI;
  if (!N || !UI) return;
  var invoke = N.invoke,
    listen = N.listen;
  var VIEWS = { store: 1, media: 1 }; // media: MEDIA tab (view of a module, e.g. Spotify); modules add more (K.tabs)
  var stage = document.getElementById('stage');
  var esc = Iris.util.esc,
    toast = Iris.app.toast;
  var K = (window.irisViewKit = { token: 0, views: {} }); // token: drops outdated answers

  // The styles are in css/steam.css (shared store styles); Steam's own in modules/steam-online/steam-online.css.
  // Images: on error a fallback (header image), then the name as text
  document.addEventListener(
    'error',
    function (e) {
      var im = e.target;
      if (!im || im.tagName !== 'IMG' || !im.dataset) return;
      if (im._want == null) im._want = im.getAttribute('src'); // for irisMorph: remember the wanted source
      if (im.dataset.fb && im.src !== im.dataset.fb) {
        im.src = im.dataset.fb;
        im.dataset.fb = '';
        return;
      }
      im.style.display = 'none';
      im._dead = true;
      if (im.parentNode) im.parentNode.classList.add('noimg');
    },
    true
  );

  // ================= State =================
  var sec = document.createElement('section');
  sec.id = 'steamv';
  stage.insertBefore(sec, stage.querySelector('.legend'));
  var cur = null; // current Steam window/view

  function img(src, fb, cls) {
    return '<img' + (cls ? ' class="' + cls + '"' : '') + ' src="' + esc(src) + '"' + (fb ? ' data-fb="' + esc(fb) + '"' : '') + ' alt="">';
  }
  function err(r) {
    return r && r.error ? r.error : '';
  }

  // ================= Small menu =================
  function menu(title, sub, items) {
    var scr = {},
      foc = 0;
    scr.build = function (r) {
      r.innerHTML =
        '<div class="mg-box" style="width:820px"><div class="mg-t">' +
        esc(title) +
        '</div><div class="mg-sub">' +
        esc(sub) +
        '</div><div id="mgl"></div>' +
        UI.foot([
          ['A', 'Select'],
          ['B', 'Back']
        ]) +
        '</div>';
      scr.update();
    };
    scr.update = function () {
      var mgl = document.getElementById('mgl');
      mgl.classList.toggle('anim-in', UI.intro());
      // long menus (e.g. 22 consoles): only a slice that follows the selection
      var VIS = 9,
        off = items.length > VIS ? Math.max(0, Math.min(foc - 4, items.length - VIS)) : 0;
      irisMorph(
        mgl,
        items
          .slice(off, off + VIS)
          .map(function (o, j) {
            var i = off + j;
            return (
              '<button class="mg-o' +
              (i === foc ? ' foc' : '') +
              '" data-i="' +
              i +
              '"><span class="ml">' +
              esc(o[0]) +
              '</span>' +
              (o[2] ? '<small>' + esc(o[2]) + '</small>' : '') +
              '</button>'
            );
          })
          .join('') +
          (items.length > VIS
            ? '<div style="margin-top:10px;text-align:center;font-size:18px;color:var(--ink2)">' +
              (foc + 1) +
              ' / ' +
              items.length +
              '</div>'
            : '')
      );
    };
    scr.click = function (e) {
      var b = e.target.closest('.mg-o');
      if (b) {
        foc = +b.dataset.i;
        scr.act('a');
      }
    };
    scr.act = function (a) {
      if (a === 'up') foc = Math.max(0, foc - 1);
      else if (a === 'down') foc = Math.min(items.length - 1, foc + 1);
      else if (a === 'b' || a === 'y') {
        UI.close();
        return;
      } else if (a === 'a') {
        var f = items[foc][1];
        UI.close();
        f();
        return;
      }
      scr.update();
    };
    UI.open(scr);
  }

  // ================= More helpers (time text, text input) =================
  function agoText(ms) {
    if (!ms) return '';
    var d = Math.round((Date.now() - ms) / 864e5);
    return d < 1 ? 'today' : d === 1 ? 'yesterday' : d < 60 ? d + ' days ago' : Math.round(d / 30) + ' months ago';
  }
  // Small input window with one text field (the on-screen keyboard opens automatically with a controller). cb gets the text (may be empty).
  // o.suggest(text, cb): suggestions for the on-screen keyboard (see osk.js)
  function askText(title, sub, initial, okLabel, cb, o) {
    var scr = {},
      inp;
    scr.build = function (r) {
      r.innerHTML =
        '<div class="mg-box" style="width:900px"><div class="mg-t">' +
        esc(title) +
        '</div><div class="mg-sub">' +
        esc(sub) +
        '</div>' +
        '<input id="svx" class="mg-in" type="text" maxlength="400" autocomplete="off" spellcheck="false" style="height:72px;border-radius:20px;border:0;padding:0 26px;font:600 28px Inter,sans-serif;background:color-mix(in srgb,var(--muted) 18%,transparent);color:var(--ink);outline:none">' +
        UI.foot(
          [
            ['A', okLabel],
            ['B', 'Cancel']
          ],
          'Type and press Enter'
        ) +
        '</div>';
      inp = document.getElementById('svx');
      inp.value = initial || '';
      if (o && o.suggest) inp._oskSuggest = o.suggest;
      UI.bindInput(inp, function (k) {
        if (k === 'enter') scr.act('a');
        else if (k === 'esc') scr.act('b');
      });
      setTimeout(function () {
        if (inp) {
          inp.focus();
          inp.select();
        }
      }, 30);
    };
    scr.act = function (a) {
      if (a === 'b') {
        UI.close();
        return;
      }
      if (a === 'a') {
        var t = inp ? inp.value.trim() : '';
        UI.close();
        cb(t);
      }
    };
    UI.open(scr);
  }

  // ================= Cover grid of the stores (laid out like Recomps) =================
  // 8 cards per row, two rows; the other rows get .off (not clipped, so the focus glow stays whole)
  var COLS = 8,
    ROWH = 352, // tile 330 + gap 22, see .sg-grid in css/steam.css
    VISROWS = 2;
  // card(g, i, selected) returns the HTML of one card, starting with <div class="sv-g
  function grid(L, sel, focused, anim, card) {
    var row = Math.floor(sel / COLS),
      top = Math.max(0, Math.min(row - (VISROWS - 1), Math.ceil(L.length / COLS) - VISROWS));
    return (
      '<div class="sg-grid' +
      (anim ? ' anim-in' : '') +
      '" style="transform:translateY(' +
      -top * ROWH +
      'px)">' +
      L.map(function (g, i) {
        var r = Math.floor(i / COLS),
          h = card(g, i, focused && i === sel);
        return r < top || r >= top + VISROWS ? h.replace('class="sv-g', 'class="sv-g off') : h;
      }).join('') +
      '</div>'
    );
  }
  // D-pad in the grid: the new index, or -1 for "up out of the first row" (to the tabs)
  function gridMove(a, i, n) {
    if (a === 'left') return Math.max(0, i - 1);
    if (a === 'right') return Math.min(n - 1, i + 1);
    if (a === 'up') return i < COLS ? -1 : i - COLS;
    if (a === 'down') return Math.floor(i / COLS) < Math.floor((n - 1) / COLS) ? Math.min(n - 1, i + COLS) : i;
    return i;
  }
  // Info line above the grid: title, details (HTML, empty ones are left out), position on the right
  function info(title, parts, pos) {
    return '<div class="rc-info"><b>' + esc(title) + '</b>' + parts.filter(Boolean).join('') + '<em>' + esc(pos) + '</em></div>';
  }
  // Button hints at the bottom right: [['A', 'Details'], …]; LT/RT is named by tabs
  function keys(tabs, list) {
    return (
      '<div class="al-dh rc-keys"><span><b class="w">LT</b><b class="w">RT</b>' +
      esc(tabs) +
      '</span>' +
      list
        .map(function (k) {
          return '<span><b>' + k[0] + '</b>' + esc(k[1]) + '</span>';
        })
        .join('') +
      '</div>'
    );
  }

  // Shared helpers for the views
  K.grid = grid;
  K.gridMove = gridMove;
  K.info = info;
  K.keys = keys;
  K.N = N;
  K.UI = UI;
  K.invoke = invoke;
  K.listen = listen;
  K.esc = esc;
  K.toast = toast;
  K.stage = stage;
  K.sec = sec;
  K.img = img;
  K.err = err;
  K.menu = menu;
  K.agoText = agoText;
  K.askText = askText;
  K.go = go;
  K.tabs = VIEWS; // tabs this frame drives (a module adds its own, e.g. Steam: friends, profile)
  K.render = render; // redraw the current view
  K.current = function () {
    return cur;
  };

  // ================= Integration into Iris =================
  function render() {
    if (cur) {
      cur.draw ? cur.draw() : cur.start();
    }
  }
  function go(v) {
    if (Iris.app.go) Iris.app.go(v);
  }
  sec.addEventListener('click', function (e) {
    if (cur && cur.click) cur.click(e);
  });

  function labels(v) {
    var xl = document.querySelector('.legend [data-act="x"]');
    if (xl && cur && cur.xLabel) xl.lastChild.textContent = cur.xLabel;
    var al = document.querySelector('.legend [data-act="a"]');
    if (al) al.lastChild.textContent = (cur && cur.aLabel) || 'Open'; // a view may name its A action (Steam friends: 'Profile')
  }

  // ---------- Store: store list or one store ----------
  var storeSub = '';
  function lastStore() {
    try {
      return localStorage.getItem('iris_store') || '';
    } catch (e) {
      return '';
    }
  }
  function storeById(id) {
    var l = K.stores || [];
    for (var i = 0; i < l.length; i++) if (l[i].id === id) return l[i];
    return null;
  }
  function showStore(id, anim) {
    var s = id ? storeById(id) : null;
    if (s && !K.views[s.view]) s = null;
    storeSub = s ? s.id : '';
    stage.dataset.sub = storeSub || 'hub';
    if (s) {
      try {
        localStorage.setItem('iris_store', s.id);
      } catch (e) {}
    }
    cur = s ? K.views[s.view]() : K.views.storehub();
    labels('store');
    if (anim && Iris.morph.restartAnim) Iris.morph.restartAnim(sec);
    cur.start();
  }
  K.openStore = function (id) {
    showStore(id, true);
  };
  K.storeBack = function () {
    showStore('', true);
  }; // B at the start of a store
  K.lastStore = lastStore;
  K.isActive = function (id) {
    return (Iris.app.view === 'store' && storeSub === id) || (id === 'media' && Iris.app.view === 'media');
  };

  window.irisViews = {
    owns: function (v) {
      return !!VIEWS[v];
    },
    enter: function (v) {
      if (!VIEWS[v]) {
        cur = null;
        storeSub = '';
        delete stage.dataset.sub;
        K.token++;
        return;
      }
      if (v === 'store') {
        // Setting "Stores opens": 0 = last visited store, 1 = always the list. irisStoreWant: open a specific store
        var want = window.irisStoreWant || '';
        window.irisStoreWant = '';
        var S_ = Iris.app.S || {};
        showStore(want || (S_.storeOpen === 1 ? '' : lastStore()), false);
        return;
      }
      storeSub = '';
      delete stage.dataset.sub;
      if (!K.views[v]) {
        cur = null; // tab without a view (e.g. Media without a module)
        return;
      }
      cur = K.views[v]();
      labels(v);
      cur.start();
    },
    act: function (a) {
      if (cur && cur.act) cur.act(a);
    }
  };
  // All windows were defined before go(); mouse focus is not needed for clicks on swipes.
})();
