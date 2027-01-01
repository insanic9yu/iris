// Iris – Library: tabs, sorting, store filter, grid, info line, the tab Not installed (from app.js).
// lsort: 0 = A–Z, 1 = Most played, 3 = Not installed (from an account, Iris.mods 'notInstalled': Steam). The value 2 is free so 3 stays the same everywhere.
(function () {
  // from other files of the UI (namespace Iris, see util.js)
  var { esc } = Iris.util;
  var { irisMorph } = Iris.morph;
  var { $, G, cs, go, introOnce, irisAnim, stage, toast } = Iris.app;
  var { playedText, shortTitle } = Iris.home;
  var { glassPill } = Iris.pill;
  // for other files: Iris.library.<name>
  Object.assign(Iris.library, { ownBadge, lib, setTab, librarySearch, libStoreMenu, buildLib, libAct });
  var SORTS = ['A–Z', 'Most played'];
  Iris.library.lq = '';
  Iris.library.lstore = '';
  Iris.library.lsort = 0;
  Iris.library.lsel = 0;
  Iris.library.lr0 = 0;
  var COLS = 8,
    ROWS_SHOWN = 2,
    ROW_PITCH = 352; // tile 330 + gap 22 (as in Recomps), see .grid .lg in css/library.css
  Iris.library.SORTS = SORTS;
  Iris.library.COLS = COLS;
  // Tabs of the library: all | fav | recent | apps | own (not installed) | search; lzone: grid | chips
  // apps: only apps (store 'App', installed through Iris Apps, modules/apps), with the tile "Get more apps" at the end
  Iris.library.ltab = 'all';
  Iris.library.lzone = 'grid';
  var lchip = 0;
  var LTABS = ['all', 'fav', 'recent', 'apps']; // 'own' (not installed games) is only reached through the Y menu
  var APP = 'App'; // store of the apps (main/modules/apps/apps.js)
  // Games in an account that are not installed yet (filled by a module: Steam, src/modules/steam-online/steam-library.js)
  var OWN = [];
  Iris.library.ownState = 'idle'; // idle | loading | ready | login | error
  Iris.library.OWN = OWN;
  // running installs: appid → { state: waiting | downloading | paused, pct } (comes from the main process)
  var INST = {};
  Iris.library.INST = INST;
  function ownBadge(g) {
    if (!g.own && !g.installing && !g.removing) return '';
    var p = INST[g.own ? g.appid : +String(g.id).slice(6)];
    if (!p) return g.removing ? '<i class="fav dl">…</i>' : '<i class="fav dl">⇩</i>';
    var t = p.state === 'downloading' ? (p.pct == null ? '…' : p.pct + '%') : p.state === 'paused' ? '❚❚' : '…';
    return '<i class="fav dl" style="font-size:' + (t.length > 2 ? 15 : 22) + 'px">' + t + '</i>';
  }
  // Stores the library has games from (fixed order for the known ones, then by name)
  var STORE_ORDER = ['Steam', 'Epic', 'GOG', 'Ubisoft', 'Xbox', 'FitGirl'];
  function libStores() {
    var seen = {};
    G.forEach(function (g) {
      if (g.g && g.g !== APP) seen[g.g] = 1; // apps have their own tab
    });
    return Object.keys(seen).sort(function (a, b) {
      var i = STORE_ORDER.indexOf(a),
        j = STORE_ORDER.indexOf(b);
      if (i < 0) i = 99;
      if (j < 0) j = 99;
      return i - j || a.localeCompare(b);
    });
  }
  function lib() {
    if (Iris.library.lstore && libStores().indexOf(Iris.library.lstore) < 0) Iris.library.lstore = ''; // this store has no games anymore
    var own = Iris.library.lsort === 3;
    var a = (own ? OWN : G).filter(function (g) {
      if (g.t.toLowerCase().indexOf(Iris.library.lq) < 0) return false;
      if (own) return true;
      if (Iris.library.lstore && g.g !== Iris.library.lstore) return false;
      if (Iris.library.ltab === 'fav') return !!g.fav;
      if (Iris.library.ltab === 'recent') return (g.lp || 0) > 0;
      if (Iris.library.ltab === 'apps') return g.g === APP;
      return true;
    });
    if (Iris.library.ltab === 'recent' && !own)
      a.sort(function (x, y) {
        return (y.lp || 0) - (x.lp || 0);
      });
    else if (Iris.library.lsort === 1)
      a.sort(function (x, y) {
        return y.hrs - x.hrs || x.t.localeCompare(y.t);
      });
    else
      a.sort(function (x, y) {
        return x.t.localeCompare(y.t);
      });
    return a;
  }
  function emptyLib() {
    if (Iris.library.lsort === 3) {
      var ni = Iris.mods.any('notInstalled');
      return (ni && ni.empty()) || 'No games match your search.';
    }
    if (!G.length) return 'No games yet. Press Y to add some.';
    if (Iris.library.ltab === 'fav') return 'No favorites yet. Select a game and press X.';
    if (Iris.library.ltab === 'recent') return 'Nothing played yet.';
    if (Iris.library.ltab === 'apps') return 'No apps match your search.';
    return 'No games match your search.';
  }
  // Tabs at the top as in the stores: the three lists and the search. "Not installed" and the store filter come from the
  // Y menu and only appear as tabs while they are active (so you can see what is shown right now)
  function libChips() {
    var c = [
      { k: 'all', l: 'All' },
      { k: 'fav', l: 'Favorites' },
      { k: 'recent', l: 'Recently played' },
      { k: 'apps', l: 'Apps' }
    ];
    if (Iris.library.ltab === 'own') c.push({ k: 'own', l: 'Not installed' });
    else if (Iris.library.lstore) c.push({ k: 'store', l: Iris.library.lstore + ' only' });
    c.push({ k: 'search', l: Iris.library.lq ? '“' + Iris.library.lq + '”' : 'Search' });
    return c;
  }
  function drawChips() {
    var box = $('lchips'),
      cur = Iris.library.lq ? 'search' : Iris.library.ltab;
    irisMorph(
      box,
      libChips()
        .map(function (c, i) {
          return (
            '<button class="sv-chip' +
            (Iris.library.lzone === 'chips' && lchip === i ? ' foc' : '') +
            '" aria-pressed="' +
            (cur === c.k) +
            '" data-chip="' +
            i +
            '">' +
            esc(c.l) +
            '</button>'
          );
        })
        .join('') + '<i class="navpill"></i>'
    );
    glassPill(box, box.querySelector('.sv-chip[aria-pressed="true"]'));
  }
  function setTab(k) {
    var wasOwn = Iris.library.lsort === 3;
    Iris.library.ltab = k;
    if (k === 'own' && !wasOwn) {
      Iris.library.lprev = Iris.library.lsort;
      Iris.library.lsort = 3;
      var ni = Iris.mods.any('notInstalled');
      if (ni) ni.load();
    } else if (k !== 'own' && wasOwn) {
      Iris.library.lsort = Iris.library.lprev;
      if (window.irisRescan) irisRescan(); // add freshly installed games
    }
    Iris.library.lq = '';
    Iris.library.lsel = 0;
    Iris.library.lr0 = 0;
    buildLib();
  }
  function librarySearch() {
    var K = window.irisViewKit;
    if (!K || !K.askText) return;
    K.askText('LIBRARY SEARCH', 'Which game are you looking for?', Iris.library.lq, 'Search', function (t) {
      if (Iris.library.ltab !== 'own') Iris.library.ltab = 'all';
      Iris.library.lq = String(t || '')
        .trim()
        .toLowerCase();
      Iris.library.lzone = 'grid';
      Iris.library.lsel = 0;
      Iris.library.lr0 = 0;
      buildLib();
    });
  }
  function libStoreMenu() {
    var K = window.irisViewKit;
    if (!K || !K.menu) return;
    K.menu(
      'LIBRARY',
      'Show games from',
      [''].concat(libStores()).map(function (st) {
        var n = st
          ? G.filter(function (g) {
              return g.g === st;
            }).length
          : G.length;
        return [
          st || 'All stores',
          function () {
            Iris.library.lstore = st;
            if (Iris.library.ltab === 'own') setTab('all');
            else {
              Iris.library.lsel = 0;
              Iris.library.lr0 = 0;
              buildLib();
            }
          },
          n + (n === 1 ? ' game' : ' games')
        ];
      })
    );
  }
  function pickChip(i) {
    var c = libChips()[i];
    if (!c) return;
    lchip = i;
    if (c.k === 'store') {
      libStoreMenu();
      return;
    }
    if (c.k === 'search') {
      librarySearch();
      return;
    }
    Iris.library.lzone = 'grid';
    setTab(c.k);
  }
  // Tile "Get more apps" at the end of the tab Apps (not while searching): opens Iris Apps in the tab Stores
  function moreApps() {
    return Iris.library.ltab === 'apps' && Iris.library.lsort !== 3 && !Iris.library.lq && !!(window.irisViewKit && irisViewKit.views.apps);
  }
  function openApps() {
    window.irisStoreWant = 'apps';
    go('store');
  }
  function buildLib() {
    var L = lib(),
      more = moreApps();
    Iris.library.lsel = Math.max(0, Math.min(Iris.library.lsel, L.length - (more ? 0 : 1)));
    drawChips();
    introOnce($('grid'), L.length > 0 && irisAnim());
    irisMorph(
      $('grid'),
      L.length || more
        ? L.map(function (g, i) {
            return (
              '<div class="lg"><button class="card' +
              cs(g) +
              '" data-i="' +
              i +
              '" aria-label="' +
              esc(g.t) +
              '">' +
              ownBadge(g) +
              '</button><div class="lg-t">' +
              esc(shortTitle(g.t)) +
              '</div><div class="lg-s">' +
              esc([g.g, playedText(g)].filter(Boolean).join(' · ')) +
              '</div></div>'
            );
          }).join('') +
            (more
              ? '<div class="lg"><button class="card more" data-i="' +
                L.length +
                '" aria-label="Get more apps"><i>+</i>APPS<small>Get more</small></button><div class="lg-t">Get more apps</div><div class="lg-s">Iris Apps</div></div>'
              : '')
        : '<p class="empty">' + emptyLib() + '</p>'
    );
    selLib();
  }
  // Info line above the grid (as in Recomps): title, source, play time, position
  function libInfo(g, total) {
    if (!g) return '';
    var play = playedText(g);
    var state = g.own ? 'Not installed' : g.last && g.last !== 'never' ? 'Last played ' + g.last : play ? '' : 'Not played yet';
    return (
      '<b>' +
      esc(shortTitle(g.t)) +
      '</b>' +
      (g.g ? '<span>' + esc(g.g) + '</span>' : '') +
      (play ? '<span>' + esc(play) + ' played</span>' : '') +
      (state ? '<span class="rc-st">' + esc(state) + '</span>' : '') +
      '<em>' +
      (Iris.library.lsel + 1) +
      ' / ' +
      total +
      '</em>'
    );
  }
  // Info line for the tile "Get more apps"
  function moreInfo(n) {
    return (
      '<b>Get more apps</b>' +
      (n ? '<span>' + n + (n === 1 ? ' app' : ' apps') + ' installed</span>' : '') +
      '<span>Iris Apps: open source apps that work with a controller</span>'
    );
  }
  // Button hints at the bottom right
  function libKeys(g, onMore) {
    var a = Iris.library.lzone === 'chips' ? 'Choose' : onMore ? 'Open Iris Apps' : g ? (g.own ? 'Install' : 'Play') : '';
    return (
      '<span><b class="w">LT</b><b class="w">RT</b>Tabs</span>' +
      (a ? '<span><b>A</b>' + a + '</span>' : '') +
      (g && !g.own ? '<span><b>X</b>' + (g.fav ? 'Unfavorite' : 'Favorite') + '</span>' : '') +
      '<span><b>Y</b>Options</span>'
    );
  }
  function selLib() {
    var L = lib(),
      g = L[Iris.library.lsel];
    var r = Math.floor(Iris.library.lsel / COLS);
    if (r < Iris.library.lr0) Iris.library.lr0 = r;
    else if (r > Iris.library.lr0 + ROWS_SHOWN - 1) Iris.library.lr0 = r - (ROWS_SHOWN - 1);
    Array.prototype.forEach.call($('grid').querySelectorAll('.lg'), function (w, i) {
      var cr = Math.floor(i / COLS),
        c = w.firstChild;
      var on = i === Iris.library.lsel && Iris.library.lzone === 'grid';
      c.classList.toggle('on', on);
      w.classList.toggle('on', i === Iris.library.lsel);
      w.classList.toggle('off', cr < Iris.library.lr0 || cr >= Iris.library.lr0 + ROWS_SHOWN); // only the rows of the page
    });
    $('grid').style.transform = 'translateY(' + -Iris.library.lr0 * ROW_PITCH + 'px)';
    var onMore = !g && moreApps() && Iris.library.lsel === L.length;
    irisMorph($('linfo'), onMore ? moreInfo(L.length) : libInfo(g, L.length));
    irisMorph($('lkeys'), libKeys(g, onMore));
    if (g) stage.style.setProperty('--h', g.h);
  }
  // X: set or remove favorite
  function libFav(g) {
    if (!g || g.own) return;
    g.fav = !g.fav;
    if (window.irisSaveFavs) irisSaveFavs();
    toast(g.fav ? g.t + ' added to favorites' : g.t + ' removed from favorites');
    buildLib();
  }
  Iris.library.lprev = 0;
  function libAct(a) {
    var L = lib(),
      g = L[Iris.library.lsel],
      n = L.length + (moreApps() ? 1 : 0);
    if (a === 'lt' || a === 'rt') {
      var t =
        Iris.library.ltab === 'own' ? 0 : Math.max(0, Math.min(LTABS.length - 1, LTABS.indexOf(Iris.library.ltab) + (a === 'rt' ? 1 : -1)));
      if (LTABS[t] !== Iris.library.ltab || Iris.library.lq) {
        Iris.library.lzone = 'grid';
        setTab(LTABS[t]);
      }
      return;
    }
    if (a === 'b') {
      if (Iris.library.lq) {
        Iris.library.lq = '';
        Iris.library.lsel = 0;
        Iris.library.lr0 = 0;
        buildLib();
        return;
      }
      if (Iris.library.ltab === 'own') {
        Iris.library.lzone = 'grid';
        setTab('all');
        return;
      }
      if (Iris.library.lstore) {
        Iris.library.lstore = '';
        Iris.library.lsel = 0;
        Iris.library.lr0 = 0;
        buildLib();
        return;
      }
      go('home');
      return;
    }
    if (Iris.library.lzone === 'chips') {
      var chips = libChips();
      if (a === 'left') lchip = Math.max(0, lchip - 1);
      else if (a === 'right') lchip = Math.min(chips.length - 1, lchip + 1);
      else if (a === 'down') {
        if (n) Iris.library.lzone = 'grid';
      } else if (a === 'a') {
        pickChip(lchip);
        return;
      } else return;
      drawChips();
      selLib();
      return;
    }
    if (a === 'up' && (Iris.library.lsel - COLS < 0 || !n)) {
      // top row: up to the tabs
      Iris.library.lzone = 'chips';
      lchip = Iris.library.ltab === 'own' ? LTABS.length : Math.max(0, LTABS.indexOf(Iris.library.ltab));
      drawChips();
      selLib();
      return;
    }
    if (!n) return;
    if (a === 'left') Iris.library.lsel = Math.max(0, Iris.library.lsel - 1);
    else if (a === 'right') Iris.library.lsel = Math.min(n - 1, Iris.library.lsel + 1);
    else if (a === 'up') Iris.library.lsel -= COLS;
    else if (a === 'down') {
      if (Iris.library.lsel + COLS < n) Iris.library.lsel += COLS;
      else if (Math.floor(Iris.library.lsel / COLS) < Math.floor((n - 1) / COLS)) Iris.library.lsel = n - 1;
    } else if (a === 'a' && !g && moreApps()) {
      openApps();
      return;
    } else if (a === 'a' && g && g.own) {
      Iris.mods.any('installGame', g); // Steam module: download it
      return;
    } else if (a === 'a' && g) {
      Iris.app.launch(g, $('grid').querySelectorAll('.card')[Iris.library.lsel]);
      return;
    } else if (a === 'x') {
      libFav(g);
      return;
    }
    selLib();
  }
  $('grid').addEventListener('click', function (e) {
    var c = e.target.closest('.card');
    if (!c) return;
    var i = +c.dataset.i;
    Iris.library.lzone = 'grid';
    if (i === Iris.library.lsel) Iris.app.act('a');
    else {
      Iris.library.lsel = i;
      selLib();
    }
  });
  $('lchips').addEventListener('click', function (e) {
    var c = e.target.closest('[data-chip]');
    if (c) pickChip(+c.dataset.chip);
  });
})();
