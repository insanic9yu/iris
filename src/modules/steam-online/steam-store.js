// Steam in Iris: store (with wishlist) and detail page of a game. Uses the shared frame from view-kit.js (window.irisViewKit).
(function () {
  // from other files of the UI (namespace Iris, see util.js)
  var { irisMorph } = Iris.morph;
  var { irisAnim } = Iris.app;
  var { glassPill } = Iris.pill;
  var { OWN } = Iris.library;

  var K = window.irisViewKit;
  var installOwned = K && K.installOwned; // steam-library.js
  if (!K) return;
  var UI = K.UI,
    invoke = K.invoke,
    esc = K.esc,
    toast = K.toast,
    sec = K.sec,
    A = K.A,
    img = K.img,
    gameCard = K.gameCard,
    moneyLine = K.moneyLine,
    err = K.err,
    signIn = K.signIn,
    needLogin = K.needLogin,
    menu = K.menu,
    go = K.go;

  // ================= Detail page =================
  function detailScreen(id, onChange) {
    var scr = {},
      D = null,
      E = '',
      shot = 0,
      vid = false,
      foc = 0,
      busy = false;
    function acts() {
      var a = [];
      if (D) {
        a.push({ k: 'wish', l: !D.loggedIn ? 'Sign in to wishlist' : D.wished ? '★ On your wishlist' : '☆ Add to wishlist' });
        a.push({ k: 'steam', l: 'Open in Steam' });
        if (D.trailer && D.trailer.url) a.push({ k: 'trailer', l: vid ? 'Stop trailer' : '▶ Trailer' });
      }
      return a;
    }
    function shotHTML() {
      if (vid && D.trailer && D.trailer.url)
        return '<video src="' + esc(D.trailer.url) + '" poster="' + esc(D.trailer.thumb || '') + '" autoplay controls></video>';
      var s = D.screenshots[shot];
      return img(s ? s.full : D.header, D.header);
    }
    scr.build = function (r) {
      r.innerHTML =
        '<div class="mg-box" id="dtbox"><div class="mg-t">STORE</div><div class="mg-sub" id="dtn">Loading…</div><div id="dtb"></div>' +
        UI.foot(
          [
            ['A', 'Select'],
            ['X', 'Wishlist'],
            ['B', 'Back']
          ],
          '↑↓ screenshots · ←→ buttons'
        ) +
        '</div>';
      scr.update();
    };
    scr.update = function () {
      var n = document.getElementById('dtn'),
        b = document.getElementById('dtb');
      if (!n || !b) return;
      if (E) {
        n.textContent = 'Not available';
        irisMorph(b, '<div class="sv-empty">' + esc(E) + '</div>');
        return;
      }
      if (!D) {
        irisMorph(b, '<div class="sv-empty" style="padding:60px 300px">Loading…</div>');
        return;
      }
      n.textContent = D.name;
      var kv = [];
      if (D.release) kv.push(['Release', D.release]);
      if (D.developers.length) kv.push(['Developer', D.developers.join(', ')]);
      if (D.publishers.length) kv.push(['Publisher', D.publishers.join(', ')]);
      if (D.genres.length) kv.push(['Genres', D.genres.join(', ')]);
      if (D.reviews) kv.push(['Reviews', D.reviews.desc + ' (' + D.reviews.pct + '% of ' + D.reviews.total.toLocaleString() + ')']);
      if (D.metacritic) kv.push(['Metacritic', D.metacritic]);
      var th = D.screenshots.slice(
        Math.max(0, Math.min(shot - 3, D.screenshots.length - 6)),
        Math.max(0, Math.min(shot - 3, D.screenshots.length - 6)) + 6
      );
      var base = Math.max(0, Math.min(shot - 3, D.screenshots.length - 6));
      irisMorph(
        b,
        '<div class="dt"><div class="dt-l"><div class="dt-shot">' +
          shotHTML() +
          '</div><div class="dt-th">' +
          th
            .map(function (s, i) {
              return (
                '<img class="' +
                (base + i === shot && !vid ? 'on' : '') +
                '" src="' +
                esc(s.thumb) +
                '" data-s="' +
                (base + i) +
                '" alt="">'
              );
            })
            .join('') +
          '</div></div>' +
          '<div class="dt-r"><div class="dt-price">' +
          moneyLine(D) +
          '</div><div class="dt-desc">' +
          esc(D.desc) +
          '</div><div class="dt-kv">' +
          kv
            .map(function (x) {
              return '<span>' + esc(x[0]) + '</span><span>' + esc(x[1]) + '</span>';
            })
            .join('') +
          '</div><div class="dt-acts">' +
          acts()
            .map(function (a, i) {
              return (
                '<button class="sv-btn' +
                (a.k === 'wish' && D.wished ? '' : a.k === 'wish' ? '' : ' alt') +
                (i === foc ? ' foc' : '') +
                '" data-i="' +
                i +
                '">' +
                esc(a.l) +
                '</button>'
              );
            })
            .join('') +
          '</div></div></div>'
      );
    };
    function wish() {
      if (!D) return;
      if (!D.loggedIn) {
        UI.close();
        signIn(function () {
          UI.open(detailScreen(id, onChange));
        });
        return;
      }
      if (busy) return;
      busy = true;
      var on = !D.wished;
      invoke('steam_wish_set', { appid: id, on: on }).then(function (r) {
        busy = false;
        if (err(r)) {
          toast(err(r));
          return;
        }
        D.wished = on;
        toast(on ? 'Added to your wishlist' : 'Removed from your wishlist');
        if (onChange) onChange(id, on);
        scr.update();
      });
    }
    function steamOpen() {
      invoke('open_steam', { uri: 'steam://url/StoreAppPage/' + id }).then(function (r) {
        if (err(r)) invoke('open_external', { url: 'https://store.steampowered.com/app/' + id });
        else toast('Opening Steam…');
      });
    }
    function run(k) {
      if (k === 'wish') wish();
      else if (k === 'steam') steamOpen();
      else if (k === 'trailer') {
        vid = !vid;
        scr.update();
      }
    }
    scr.click = function (e) {
      var b = e.target.closest('.sv-btn');
      if (b) {
        foc = +b.dataset.i;
        var a = acts()[foc];
        if (a) run(a.k);
        return;
      }
      var t = e.target.closest('[data-s]');
      if (t) {
        shot = +t.dataset.s;
        vid = false;
        scr.update();
      }
    };
    scr.act = function (a) {
      if (a === 'b') {
        UI.close();
        return;
      }
      if (!D) return;
      if (a === 'x') {
        wish();
        return;
      }
      var n = D.screenshots.length;
      if (a === 'up' && n) {
        shot = (shot + n - 1) % n;
        vid = false;
      } else if (a === 'down' && n) {
        shot = (shot + 1) % n;
        vid = false;
      } else if (a === 'left') foc = Math.max(0, foc - 1);
      else if (a === 'right') foc = Math.min(acts().length - 1, foc + 1);
      else if (a === 'a') {
        var x = acts()[foc];
        if (x) run(x.k);
        return;
      }
      scr.update();
    };
    invoke('store_app', { id: id }).then(function (r) {
      if (scr.dead) return;
      if (err(r)) E = err(r);
      else D = r;
      scr.update();
    });
    return scr;
  }
  function openGame(id, onChange) {
    UI.open(detailScreen(id, onChange));
  }

  // ================= Store =================
  // Laid out like Recomps: the categories (Specials, Top sellers, …) are tabs, plus Wishlist and Search; below them an info
  // line for the selected game and a grid of covers (K.grid, view-kit.js). The description is on the detail page.
  // Focus: tab row (zone 'chips') or grid (zone 'row'). store_app fetches details for the info line,
  // slightly delayed and cached (V.det).
  function storeView() {
    var V = {
      mode: 'browse',
      tab: 0,
      secs: [],
      items: [],
      c: 0,
      zone: 'row',
      chip: 0,
      wish: {},
      loading: false,
      msg: '',
      term: '',
      det: {}
    };
    var mine = ++K.token,
      detT = 0;

    function chipList() {
      var l = V.secs.map(function (s, i) {
        return { k: 'tab', i: i, l: s.title };
      });
      l.push({ k: 'mine', l: 'My games' }, { k: 'wishlist', l: 'Wishlist' }, { k: 'search', l: 'Search' });
      return l;
    }
    function isActive(c) {
      return c.k === 'tab' ? V.mode === 'browse' && V.tab === c.i : V.mode === c.k;
    }
    function activeChip() {
      var l = chipList();
      for (var i = 0; i < l.length; i++) if (isActive(l[i])) return i;
      return 0;
    }
    // "My games": bought but not installed games (OWN from library-view.js/electron-bridge.js), in the form of the store cards
    function myGames() {
      return OWN.slice()
        .sort(function (a, b) {
          return a.t.localeCompare(b.t);
        })
        .map(function (o) {
          return { id: o.appid, name: o.t, cover: o.grid, header: o.hero, price: o.hrs ? o.hrs + ' h played' : 'Never played', own: o };
        });
    }
    function list() {
      return V.mode === 'browse' ? (V.secs[V.tab] || {}).items || [] : V.mode === 'mine' ? myGames() : V.items;
    }
    function needsLogin() {
      return (V.mode === 'wishlist' || V.mode === 'mine') && !A.loggedIn;
    }
    function cur1() {
      return list()[V.c];
    }
    function label() {
      if (V.mode === 'browse') return (V.secs[V.tab] || {}).title || 'Store';
      if (V.mode === 'mine') return 'Not installed';
      return V.mode === 'wishlist' ? 'Your wishlist' : 'Results for “' + V.term + '”';
    }

    // Load details (genres, rating, release) for the selected game
    function want() {
      clearTimeout(detT);
      var g = cur1();
      if (!g || V.det[g.id]) return;
      detT = setTimeout(function () {
        invoke('store_app', { id: g.id }).then(function (r) {
          if (mine !== K.token) return;
          V.det[g.id] = err(r) ? { fail: true } : r;
          if (!err(r) && r.wished) V.wish[g.id] = 1;
          var c = cur1();
          if (c && c.id === g.id && !UI.depth()) draw();
        });
      }, 250);
    }

    function infoLine(g, total) {
      var d = V.det[g.id] || {};
      return K.info(
        g.name,
        [
          '<span class="rc-st">' +
            esc((g.discount ? '-' + g.discount + '% · ' : '') + (g.price || '') + (g.discount && g.old ? ' (was ' + g.old + ')' : '')) +
            '</span>',
          d.genres && d.genres.length ? '<span>' + esc(d.genres.slice(0, 3).join(', ')) + '</span>' : '',
          d.reviews ? '<span>' + esc(d.reviews.desc + ' · ' + d.reviews.pct + '%') + '</span>' : '',
          d.release ? '<span>' + esc(d.release) + '</span>' : ''
        ],
        (V.mode === 'browse' ? '' : label() + ' · ') + (V.c + 1) + ' / ' + total
      );
    }
    function keyHints() {
      var a = V.zone === 'chips' ? 'Choose' : V.mode === 'mine' ? 'Install' : 'Details';
      return K.keys('Category', [
        ['A', a],
        ['X', V.mode === 'mine' ? 'Details' : 'Wishlist'],
        ['Y', 'Options']
      ]);
    }

    function draw() {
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
      if (needsLogin())
        body = needLogin(V.mode === 'mine' ? 'Sign in to see the games you own.' : 'Sign in to see and change your Steam wishlist.');
      else if (V.loading) body = '<div class="sv-empty">Loading…</div>';
      else if (!L.length) body = '<div class="sv-empty">' + esc(V.msg || 'Nothing here.') + '</div>';
      else {
        V.c = Math.min(V.c, L.length - 1);
        body =
          infoLine(L[V.c], L.length) +
          K.grid(L, V.c, V.zone === 'row', Iris.app.irisAnim && irisAnim(), function (g, i, on) {
            return gameCard(g, on, V.wish[g.id] || V.mode === 'wishlist');
          }) +
          keyHints();
      }
      irisMorph(
        sec,
        '<div class="sv-head"><h1 class="sh">Steam</h1><div class="sv-chips">' +
          chips +
          '<i class="navpill"></i></div></div><div class="sv-view">' +
          body +
          '</div>'
      );
      var box = sec.querySelector('.sv-chips');
      if (box) {
        glassPill(box, box.querySelector('.sv-chip[aria-pressed="true"]'));
        var pill = box.querySelector('.navpill'); // the focus ring moves with the pill instead of jumping to the tab while the pill is still sliding
        if (pill) pill.classList.toggle('foc', !!box.querySelector('.sv-chip.foc[aria-pressed="true"]'));
      }
    }
    V.draw = draw;

    function load(force) {
      V.msg = '';
      if (V.mode === 'browse') {
        if (V.secs.length && !force) {
          V.c = 0;
          draw();
          want();
          return;
        } // categories are already loaded: tab switches are instant
        V.loading = true;
        draw();
        invoke('store_home').then(function (r) {
          if (mine !== K.token) return;
          V.loading = false;
          if (Iris.app.irisEnter) Iris.app.irisEnter();
          if (err(r)) V.msg = err(r);
          else {
            V.secs = r.sections || [];
            V.tab = Math.min(V.tab, Math.max(0, V.secs.length - 1));
            if (!V.secs.length) V.msg = 'The store has nothing to show right now.';
          }
          V.c = 0;
          draw();
          want();
        });
        return;
      }
      V.items = [];
      V.c = 0;
      if (V.mode === 'mine') {
        if (!A.loggedIn) {
          V.loading = false;
          draw();
          return;
        }
        V.loading = !OWN.length;
        draw();
        Promise.resolve(window.irisLoadOwned && irisLoadOwned(force)).then(function () {
          if (mine !== K.token || V.mode !== 'mine') return;
          V.loading = false;
          if (Iris.app.irisEnter) Iris.app.irisEnter();
          V.msg =
            Iris.library.ownState === 'error'
              ? 'Could not load your Steam games. Try again later.'
              : 'Everything you own on Steam is already installed.';
          draw();
          want();
        });
        return;
      }
      if (V.mode === 'wishlist') {
        if (!A.loggedIn) {
          V.loading = false;
          draw();
          return;
        }
        V.loading = true;
        draw();
        invoke('steam_wishlist', { force: true }).then(function (r) {
          if (mine !== K.token) return;
          V.loading = false;
          if (Iris.app.irisEnter) Iris.app.irisEnter();
          if (err(r)) V.msg = err(r);
          else {
            V.items = r.items;
            V.wish = {};
            r.items.forEach(function (g) {
              V.wish[g.id] = 1;
            });
            if (!r.items.length) V.msg = 'Your wishlist is empty. Add games from the store with X.';
          }
          V.c = 0;
          draw();
          want();
        });
      } else {
        V.loading = true;
        draw();
        invoke('store_search', { term: V.term }).then(function (r) {
          if (mine !== K.token) return;
          V.loading = false;
          if (Iris.app.irisEnter) Iris.app.irisEnter();
          if (err(r)) V.msg = err(r);
          else {
            V.items = r.items;
            if (!r.items.length) V.msg = 'Nothing found for “' + V.term + '”';
          }
          V.c = 0;
          draw();
          want();
        });
      }
    }
    V.start = function () {
      load();
    };

    function setMode(m) {
      if (m === 'search') {
        askSearch(function (t) {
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
      V.chip = activeChip();
      load();
    }
    function pickChip(i) {
      var c = chipList()[i];
      if (!c) return;
      V.chip = i;
      if (c.k === 'tab') {
        V.mode = 'browse';
        V.tab = c.i;
        V.zone = 'row';
        load();
      } else setMode(c.k);
    }
    function askSearch(cb) {
      var scr = {},
        inp;
      scr.build = function (r) {
        r.innerHTML =
          '<div class="mg-box" style="width:900px"><div class="mg-t">STORE SEARCH</div><div class="mg-sub">What are you looking for?</div>' +
          '<input id="svq" class="mg-in" type="text" autocomplete="off" spellcheck="false" placeholder="Game title" style="height:72px;border-radius:20px;border:0;padding:0 26px;font:600 28px Inter,sans-serif;background:color-mix(in srgb,var(--muted) 18%,transparent);color:var(--ink);outline:none">' +
          UI.foot(
            [
              ['A', 'Search'],
              ['B', 'Cancel']
            ],
            'Type and press Enter'
          ) +
          '</div>';
        inp = document.getElementById('svq');
        UI.bindInput(inp, function (k) {
          if (k === 'enter') scr.act('a');
          else if (k === 'esc') scr.act('b');
        });
        setTimeout(function () {
          if (inp) inp.focus();
        }, 30);
      };
      scr.act = function (a) {
        if (a === 'b') {
          UI.close();
          return;
        }
        if (a === 'a') {
          var t = inp && inp.value.trim();
          if (t) {
            UI.close();
            cb(t);
          }
        }
      };
      UI.open(scr);
    }
    function options() {
      var items = [
        [
          'Browse the store',
          function () {
            setMode('browse');
          }
        ],
        [
          'My games (not installed)',
          function () {
            setMode('mine');
          }
        ],
        [
          'Wishlist',
          function () {
            setMode('wishlist');
          }
        ],
        [
          'Search…',
          function () {
            setMode('search');
          }
        ],
        [
          'Refresh',
          function () {
            V.det = {};
            load(true);
          }
        ]
      ];
      items.push(
        A.loggedIn
          ? [
              'Sign out of Steam (' + (A.name || 'account') + ')',
              function () {
                invoke('steam_logout').then(function () {
                  toast('Signed out');
                  V.mode = 'browse';
                  V.wish = {};
                  V.items = [];
                  V.chip = activeChip();
                  load();
                });
              }
            ]
          : [
              'Sign in with QR code',
              function () {
                signIn(function () {
                  load();
                });
              }
            ]
      );
      menu('STORE', 'Options', items);
    }

    // L2/R2: one category back/forward (Specials … Coming soon, then Wishlist; Search opens a window and is not included)
    function stepTab(d) {
      var cl = chipList(),
        idx = -1,
        order = [];
      cl.forEach(function (c, i) {
        if (c.k !== 'search') order.push(i);
      });
      order.forEach(function (ci, p) {
        if (isActive(cl[ci])) idx = p;
      });
      var next = Math.max(0, Math.min(order.length - 1, idx + d));
      if (next === idx) return;
      pickChip(order[next]);
      V.zone = 'row';
      draw();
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
        if (V.mode !== 'browse') setMode('browse');
        else K.storeBack();
        return;
      } // back to the store list
      if (needsLogin()) {
        if (a === 'a')
          signIn(function () {
            load();
          });
        return;
      }
      var L = list();
      if (V.zone === 'chips') {
        // tab row
        var cl = chipList(),
          c;
        if (a === 'left' || a === 'right') {
          V.chip = Math.max(0, Math.min(cl.length - 1, V.chip + (a === 'left' ? -1 : 1)));
          c = cl[V.chip];
          if (c.k === 'tab' && !isActive(c)) {
            V.mode = 'browse';
            V.tab = c.i;
            V.c = 0;
            want();
          } // categories switch along right away
        } else if (a === 'down' && L.length) V.zone = 'row';
        else if (a === 'a') {
          c = cl[V.chip];
          if (c.k === 'tab') {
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
        if (V.mode === 'mine') {
          installOwned(cur1().own);
          draw();
          want();
        } else openGame(cur1().id, onWish);
        return;
      } else if (a === 'x') {
        if (V.mode === 'mine') openGame(cur1().id, onWish);
        else toggleWish(cur1());
        return;
      } else return;
      want();
      draw();
    };
    function onWish(id, on) {
      if (on) V.wish[id] = 1;
      else delete V.wish[id];
      if (V.mode === 'wishlist' && !on) {
        load();
        return;
      }
      draw();
    }
    function toggleWish(g) {
      if (!g) return;
      if (!A.loggedIn) {
        signIn(function () {
          load();
        });
        return;
      }
      var on = !(V.wish[g.id] || V.mode === 'wishlist');
      invoke('steam_wish_set', { appid: g.id, on: on }).then(function (r) {
        if (err(r)) {
          toast(err(r));
          return;
        }
        toast(on ? g.name + ' added to your wishlist' : g.name + ' removed from your wishlist');
        onWish(g.id, on);
      });
    }
    V.click = function (e) {
      var ch = e.target.closest('[data-chip]');
      if (ch) {
        pickChip(+ch.dataset.chip);
        return;
      }
      if (e.target.closest('#svin')) {
        signIn(function () {
          load();
        });
        return;
      }
      var gc = e.target.closest('.sv-g');
      if (gc) {
        var id = +gc.dataset.id,
          L = list();
        for (var i = 0; i < L.length; i++) if (L[i].id === id) V.c = i;
        V.zone = 'row';
        want();
        openGame(id, onWish);
      }
    };
    V.xLabel = 'Wishlist';
    return V;
  }

  K.openGame = openGame;
  K.views.store = storeView;
})();
