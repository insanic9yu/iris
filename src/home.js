// Iris – Home: banner, shelf (Recent/Favorites), selection and actions on Home (from app.js). Runs after app.js.
// Switching banners: the old image fades out over the new one (instead of jumping hard);
// without a banner the old image fades out instead of vanishing right away.
(function () {
  // from other files of the UI (namespace Iris, see util.js)
  var { esc } = Iris.util;
  var { irisMorph } = Iris.morph;
  var { $, G, cs, cssUrl, fitOf, fitVars, go, introOnce, irisAnim, irisEnter, pop, stage, toast, track } = Iris.app;
  // for other files: Iris.home.<name>
  Object.assign(Iris.home, { list, build, homeAct, shortTitle, playedText });
  function setHero(g) {
    var e = $('herobg');
    if (g && g.hero) {
      var css = '--img:' + cssUrl(g.hero) + ';' + fitVars(fitOf(g, 'hero'));
      if (e._css !== css) {
        Array.prototype.forEach.call(stage.querySelectorAll('.herofade'), function (x) {
          x.remove();
        });
        if (e._css && stage.classList.contains('has-hero')) {
          var c = e.cloneNode(false);
          c.removeAttribute('id');
          c.classList.remove('in');
          c.classList.add('herofade');
          e.parentNode.insertBefore(c, e.nextSibling);
          setTimeout(function () {
            c.remove();
          }, 500);
        }
        e.style.cssText = css;
        e._css = css;
      }
      stage.classList.add('has-hero');
    } else stage.classList.remove('has-hero');
  }
  // Home shelf: favorites or the 6 most recently played games
  function list() {
    if (Iris.app.filter === 1)
      return G.filter(function (g) {
        return g.fav;
      });
    return G.slice()
      .sort(function (a, b) {
        return (b.lp || 0) - (a.lp || 0);
      })
      .slice(0, 6);
  }
  // "All games" tile at the end of the shelf: the way into the library (it has no tab), so it is always there
  function shelfCount() {
    return list().length + 1;
  }
  function build() {
    var L = list();
    Iris.app.sel = Math.max(0, Math.min(Iris.app.sel, shelfCount() - 1));
    $('count').textContent = L.length + (L.length === 1 ? ' game' : ' games');
    introOnce(track, L.length > 0 && irisAnim());
    irisMorph(
      track,
      L.map(function (g, i) {
        return (
          '<button class="card' +
          cs(g) +
          '" data-i="' +
          i +
          '" aria-label="' +
          esc(g.t) +
          '">' +
          (g.installing || g.removing ? Iris.library.ownBadge(g) : '') +
          '</button>'
        );
      }).join('') +
        '<button class="card more" data-i="' +
        L.length +
        '" aria-label="All games"><i>→</i>ALL GAMES<small>' +
        G.length +
        (G.length === 1 ? ' game' : ' games') +
        '</small></button>' +
        (L.length
          ? ''
          : '<p class="empty">' +
            (G.length
              ? 'No favorites yet. Press X on a game to add it.'
              : Iris.app.libReady
                ? 'No games yet. Press Y to add some.'
                : 'Loading your library…') +
            '</p>')
    );
    select();
  }
  function select() {
    var L = list(),
      g = L[Iris.app.sel];
    Array.prototype.forEach.call(track.querySelectorAll('.card'), function (c, i) {
      c.classList.toggle('on', i === Iris.app.sel);
    });
    track.style.transform = 'translateX(' + -Math.max(0, Math.min(Iris.app.sel - 2, shelfCount() - 6)) * 290 + 'px)';
    if (!g && G.length) {
      var total = G.reduce(function (s, x) {
        return s + (x.hrs || 0);
      }, 0);
      stage.style.setProperty('--h', 210);
      setHero(null);
      $('title').textContent = 'All games';
      $('glyph').textContent = '∞';
      $('genre').textContent = G.length + (G.length === 1 ? ' game' : ' games');
      $('plat').textContent = 'Library';
      $('hrs').textContent = total ? Math.round(total) + ' h' : '—';
      $('last').textContent = 'Total playtime';
      $('segs').innerHTML = '';
      if (Iris.app.lastTitle !== '\u0000more') {
        Iris.app.lastTitle = '\u0000more';
        pop($('title'));
      }
      return;
    }
    if (!g) {
      if (!G.length) {
        $('title').textContent = Iris.app.libReady ? 'No games yet' : 'Loading…';
        $('genre').textContent = Iris.app.libReady ? 'Press Y to add games' : '';
        $('plat').textContent = '';
        $('hrs').textContent = '—';
        $('last').textContent = '';
        $('segs').innerHTML = '';
        setHero(null);
      }
      return;
    }
    stage.style.setProperty('--h', g.h);
    setHero(g);
    setTitle(g.t);
    $('genre').textContent = g.g;
    $('plat').textContent = g.p;
    if (Iris.app.lastTitle !== g.t) {
      Iris.app.lastTitle = g.t;
      pop($('title'));
      pop(document.querySelector('.meta'));
      pop(document.querySelector('.vmu'));
      if (g.hero) pop($('herobg'));
    }
    $('hrs').textContent = playedText(g) || '—';
    $('last').textContent = g.last === 'never' ? 'Not played yet' : 'Last played ' + g.last;
    $('glyph').textContent = g.t.charAt(0);
    var s = '';
    for (var i = 0; i < 10; i++) s += '<i' + (i < Math.round(g.pct / 10) ? ' class="on"' : '') + '></i>';
    $('segs').innerHTML = s;
  }
  function setFilter(n) {
    Iris.app.filter = (n + 2) % 2;
    Iris.app.sel = 0;
    irisEnter(); // fade the cards in when switching Recent/Favorites instead of swapping hard
    Array.prototype.forEach.call($('pills').children, function (b, i) {
      b.setAttribute('aria-pressed', i === Iris.app.filter);
    });
    Iris.pill.pillsGlass();
    build();
  }
  function homeAct(a) {
    var L = list(),
      g = L[Iris.app.sel];
    if (a === 'left' && Iris.app.sel > 0) {
      Iris.app.sel--;
      select();
    } else if (a === 'left' && !Iris.app.repeating) {
      // shortcut: left on the first card jumps to "All games" (not while the direction is held)
      Iris.app.sel = shelfCount() - 1;
      select();
    } else if (a === 'right' && Iris.app.sel < shelfCount() - 1) {
      Iris.app.sel++;
      select();
    } else if (a === 'a' && g) Iris.app.launch(g);
    else if (a === 'a' && Iris.app.sel === L.length) go('library');
    else if (a === 'x' && g) {
      g.fav = !g.fav;
      if (window.irisSaveFavs) irisSaveFavs();
      toast(g.fav ? g.t + ' added to favorites' : g.t + ' removed from favorites');
      build();
    } else if (a === 'b') toast('You’re already at Home');
  }
  track.addEventListener('click', function (e) {
    var c = e.target.closest('.card');
    if (!c) return;
    var i = +c.dataset.i;
    if (i === Iris.app.sel) Iris.app.act('a');
    else {
      Iris.app.sel = i;
      select();
    }
  });
  $('pills').addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b) return;
    setFilter(Array.prototype.indexOf.call($('pills').children, b));
  });
  // Big title on Home: hide details from repack names ("(v1.1.378720 + 7 DLCs, MULTi13)", "[Build 123]"),
  // show the rest smaller depending on length and in at most two lines (CSS .hero h1)
  function shortTitle(t) {
    var s = String(t || '').replace(
      /\s*[[(][^[\]()]*\b(v\.?\d|build\s*\d|dlcs?|multi\d*|repack|bonus\w*|selective|gb|mb|fitgirl|update)[^[\]()]*[\])]/gi,
      ''
    );
    return s.replace(/\s+/g, ' ').trim() || String(t || '');
  }
  // Play time: under one hour in minutes ("25 min"), otherwise in hours; '' = nothing played yet
  function playedText(g) {
    var m = g.tmin != null ? g.tmin : (g.hrs || 0) * 60;
    if (m >= 60) return (g.hrs || Math.round(m / 6) / 10) + ' h';
    if (m >= 1) return Math.round(m) + ' min';
    return m > 0 ? '< 1 min' : '';
  }
  function setTitle(t) {
    var el = $('title'),
      n = shortTitle(t);
    el.textContent = n;
    el.title = t;
    el.classList.toggle('long', n.length > 20 && n.length <= 36);
    el.classList.toggle('xlong', n.length > 36);
  }
})();
