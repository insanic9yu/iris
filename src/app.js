// Iris – core of the UI: state, stored settings (S, DEF, ACC), navigation (go, act), game launch, toast.
// Areas: Home home.js · Library library-view.js · Input input.js · Tab pill glass-pill.js · irisMorph morph.js · SteamGridDB key sgdb-key.js
// Store-like tabs: view-kit.js (Steam: modules/steam-online) · Windows (options, edit games …): manager.js · Main process: electron-bridge.js

(function () {
  // from other files of the UI (namespace Iris, see util.js)
  var { esc } = Iris.util;
  var { restartAnim } = Iris.morph;
  // for other files: Iris.app.<name>
  Object.assign(Iris.app, {
    cssUrl,
    fitOf,
    fitVars,
    cs,
    toast,
    pop,
    irisEnter,
    introOnce,
    irisAnim,
    save,
    apply,
    go,
    launch,
    closeLaunch,
    act
  });
  // ================= State =================
  var G = []; // games (filled by electron-bridge.js)
  Iris.app.G = G;
  Iris.app.libReady = !window.irisNative; // in the browser without Electron there is nothing to load
  Iris.app.filter = 0;
  Iris.app.sel = 0;
  var $ = function (i) {
    return document.getElementById(i);
  };
  Iris.app.$ = $;
  var stage = $('stage'),
    track = $('track'),
    toastEl = $('toast'),
    tt;
  Iris.app.stage = stage;
  Iris.app.track = track;

  function hex(r, rot) {
    var p = [];
    for (var i = 0; i < 6; i++) {
      var a = (Math.PI / 180) * (60 * i - 90 + rot);
      p.push((r * Math.cos(a)).toFixed(1) + ',' + (r * Math.sin(a)).toFixed(1));
    }
    return p.join(' ');
  }
  $('art').innerHTML =
    [300, 235, 172, 112]
      .map(function (r, i) {
        return (
          '<polygon points="' +
          hex(r, i * 9) +
          '" style="fill:hsl(var(--h) 90% 70%/' +
          (0.12 + i * 0.08) +
          ');stroke:var(--cyan);stroke-width:3;stroke-opacity:' +
          (0.9 - i * 0.15) +
          '"/>'
        );
      })
      .join('') +
    '<text id="glyph" text-anchor="middle" dominant-baseline="central" font-family="Michroma,sans-serif" font-size="110" style="fill:var(--accent);fill-opacity:.9">H</text>';

  function cssUrl(u) {
    return (
      "url('" +
      String(u).replace(/['"()\\\s]/g, function (c) {
        return '%' + c.charCodeAt(0).toString(16).toUpperCase();
      }) +
      "')"
    );
  }
  var FIT0 = { grid: { z: 1, x: 50, y: 50 }, hero: { z: 1, x: 50, y: 0 } };
  Iris.app.FIT0 = FIT0;
  function fitOf(g, k) {
    var f = (g && g.fit && g.fit[k]) || {},
      d = FIT0[k];
    return { z: f.z || d.z, x: f.x == null ? d.x : f.x, y: f.y == null ? d.y : f.y };
  }
  function fitVars(f) {
    return '--gz:' + f.z + ';--gx:' + f.x + '%;--gy:' + f.y + '%';
  }
  function cs(g) {
    return g.grid
      ? ' art-on" style="--h:' + g.h + ';--img:' + esc(cssUrl(g.grid)) + ';' + fitVars(fitOf(g, 'grid'))
      : '" style="--h:' + g.h;
  }
  function toast(m) {
    toastEl.textContent = m;
    toastEl.classList.add('show');
    clearTimeout(tt);
    tt = setTimeout(function () {
      toastEl.classList.remove('show');
    }, 1800);
  }

  Iris.app.lastTitle = '';
  var popT = new WeakMap();
  function pop(el) {
    if (!el || stage.classList.contains('fast')) return;
    var n = performance.now();
    if (n - (popT.get(el) || 0) < 220) return;
    popT.set(el, n);
    el.classList.remove('in');
    void el.offsetWidth;
    el.classList.add('in');
  }
  // Fade-in animation of the cards only on the first draw after a page change or load,
  // not on every redraw during navigation (otherwise it flickers)
  var animNext = false;
  function irisEnter() {
    animNext = true;
  }
  // Set the fade-in class and remove it again after fading in
  function introOnce(el, on) {
    clearTimeout(el._introT);
    el.classList.toggle('anim-in', !!on);
    if (on)
      el._introT = setTimeout(function () {
        el.classList.remove('anim-in');
      }, 700);
  }
  function irisAnim() {
    var a = animNext;
    animNext = false;
    return a;
  }
  document.querySelector('.legend').addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (b) Iris.app.act(b.dataset.act);
  });
  $('nav').addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b) return;
    var i = Array.prototype.indexOf.call(this.children, b);
    go(NAV[i]);
  });
  // Profile: no longer its own tab, but the avatar at the top right (click, or RB after Settings)
  document.querySelector('header .avatar').addEventListener('click', function () {
    go('profile');
  });

  function fit() {
    stage.style.transform = 'translate(-50%,-50%) scale(' + Math.min(innerWidth / 1920, innerHeight / 1080) + ')';
  }
  addEventListener('resize', fit);
  fit();
  function tick() {
    $('clock').textContent = new Date().toLocaleTimeString([], {
      hour: 'numeric',
      minute: '2-digit',
      hour12: !Iris.app.S || Iris.app.S.clock !== 1
    });
  }
  tick();
  setInterval(tick, 20000);
  var ACC = [
    ['#0074E0', '#6FD3F5'],
    ['#E8650A', '#FFB677'],
    ['#1E9E5A', '#82DBA9'],
    ['#D6338A', '#F7A3CB']
  ];
  Iris.app.ACC = ACC;
  // setting "Theme" (index): data-theme of the page; '' is Legacy, the base colors
  var THEMES = ['reactor', ''];
  // Accent colors of Reactor (setting "rxAccent": Blue, Green, Orange, Pink). turn: by how many degrees css/reactor.css
  // turns its green; colors: the pair --accent/--cyan that belongs to it
  var RX = [
    { turn: 118, colors: ['#0C418A', '#3ABBFF'] },
    { turn: 0, colors: ['#3D8A0C', '#B4FF3A'] },
    { turn: -55, colors: ['#8A640C', '#FF953A'] },
    { turn: 245, colors: ['#8A0C32', '#FF3AA4'] }
  ];
  Iris.app.RX = RX;
  function reactorAccent() {
    return THEMES[Iris.app.S.theme] === 'reactor' ? RX[Iris.app.S.rxAccent] || RX[0] : null;
  }
  // degrees for --rx-turn (0 in Legacy: the startup animation "Reactor" stays green there)
  Iris.app.rxTurn = function () {
    var r = reactorAccent();
    return r ? r.turn : 0;
  };
  // the colors in use: Reactor has its own setting, Legacy the setting "accent"
  Iris.app.accent = function () {
    var r = reactorAccent();
    return r ? r.colors : ACC[Iris.app.S.accent];
  };
  var DEF = {
    theme: 0,
    themes: 3, // numbering of "theme" in use, see load()
    accent: 0,
    rxAccent: 0,
    rxAccents: 2, // numbering of "rxAccent" in use, see load()
    clock: 0,
    sound: 0,
    vol: 1,
    boot: 0,
    boots: 3, // numbering of "boot" in use, see load()
    overlay: 0,
    overlayPause: 0,
    pauseAway: 0,
    guideStyle: 1, // 0 side blade, 1 command deck, 2 orbit dock
    guides: 2, // numbering of the defaults of "guideStyle" in use, see load()
    storeOpen: 0,
    adblock: 0
  }; // modules add their own defaults (e.g. Spotify: spGame, spBar)
  Iris.app.view = 'home';
  Iris.app.DEF = DEF;
  function load() {
    try {
      var v = JSON.parse(localStorage.getItem('iris'));
      if (v) {
        // Older numberings of "theme". First: System, Light, Dark, Reactor (0–3), then Classic, Reactor (0, 1);
        // now Reactor, Legacy (0, 1). Legacy is what was Classic before
        if (!v.themes) v.theme = v.theme === 3 ? 1 : 0;
        if (!(v.themes >= 3)) {
          v.theme = v.theme === 1 ? 0 : 1;
          v.themes = 3;
        }
        // Startup animation was UFO, Off, Classic, Reactor (0–3), now Reactor, UFO, Legacy, Off. With the theme Reactor,
        // the old default (UFO) becomes the animation "Reactor", the new default
        if (!v.boots) {
          if (v.boot != null) v.boot = v.boot === 0 && v.theme === 0 ? 0 : [1, 3, 2, 0][v.boot] || 0;
          v.boots = 2;
        }
        // The bouncing logo is gone and "UFO" is now called "Legacy": Reactor, UFO, bounce, Off (0–3) → Reactor, Legacy,
        // Off (0–2). Whoever had the bouncing logo gets the default
        if (v.boots < 3) {
          if (v.boot != null) v.boot = [0, 1, 0, 2][v.boot] || 0;
          v.boots = 3;
        }
        // Accent of Reactor was Green, Blue, … (green the default), now Blue, Green, …: the old default becomes blue,
        // whoever picked blue keeps it
        if (!v.rxAccents) {
          if (v.rxAccent === 1) v.rxAccent = 0;
          v.rxAccents = 2;
        }
        // The guide menu was the side blade by default (and stored like every setting), now the command deck: the old
        // default moves along once
        if (!v.guides) {
          if (v.guideStyle === 0) v.guideStyle = 1;
          v.guides = 2;
        }
        return Object.assign({}, DEF, v);
      }
    } catch (e) {}
    return Object.assign({}, DEF);
  }
  function save() {
    try {
      localStorage.setItem('iris', JSON.stringify(Iris.app.S));
    } catch (e) {}
  }
  // Nothing stored yet: the very first start (the guided setup opens, setup.js). Read before anything saves
  try {
    Iris.app.fresh = !localStorage.getItem('iris');
  } catch (e) {}
  Iris.app.S = load();
  // Menu music now has its own setting (0 off, 1 very quiet, 2 quiet, 3 medium, 4 loud). The first time as before:
  // off if the sounds were off, otherwise matching the previous volume
  if (Iris.app.S.music == null) {
    Iris.app.S.music = Iris.app.S.sound !== 0 ? 0 : (Iris.app.S.vol == null ? 1 : Iris.app.S.vol) + 2;
    save();
  }
  function apply() {
    var r = document.documentElement;
    var name = THEMES[Iris.app.S.theme];
    if (name) r.setAttribute('data-theme', name);
    else r.removeAttribute('data-theme');
    var acc = Iris.app.accent();
    r.style.setProperty('--rx-turn', Iris.app.rxTurn());
    r.style.setProperty('--accent', acc[0]);
    r.style.setProperty('--cyan', acc[1]);
    tick();
    if (window.irisNative) irisNative.invoke('remote_settings', Iris.app.S).catch(function () {}); // phone access: current values
    if (window.irisPushOverlay) window.irisPushOverlay();
    if (window.irisNative) irisNative.invoke('browser_adblock', { on: Iris.app.S.adblock !== 1 }).catch(function () {}); // ad blocker in the browser   // overlay over the game: setting and colors to the main process
  }
  function go(v) {
    // The Altstore is a store in the tab "Stores" (store-hub.js); go('altstore') opens it there
    if (v === 'altstore') {
      window.irisStoreWant = 'altstore';
      v = 'store';
    }
    irisEnter();
    var was = Iris.app.view;
    Iris.app.view = v;
    // Store ↔ Friends ↔ Profile: the area stays visible, so restart the fade-in
    if (window.irisViews && irisViews.owns(v) && irisViews.owns(was) && was !== v) restartAnim($('steamv'));
    stage.dataset.view = v;
    var nb = $('nav').children;
    for (var i = 0; i < nb.length; i++) nb[i].removeAttribute('aria-current');
    var tab = PARENT[v] || v,
      ni = NAV.indexOf(tab);
    if (ni >= 0) nb[ni].setAttribute('aria-current', 'page');
    var av = document.querySelector('header .avatar');
    if (av) av.classList.toggle('on', tab === 'profile'); // profile is "selected": the avatar glows
    $('nav').classList.toggle('none', ni < 0); // no pill in the bar while the profile is open
    Iris.pill.navPill();
    document.querySelector('.legend [data-act="a"]').lastChild.textContent = v === 'settings' ? 'Change' : 'Open';
    document.querySelector('.legend [data-act="y"]').lastChild.textContent = 'Options';
    if (v === 'settings') {
      if (window.irisSettings) irisSettings.enter();
      stage.style.setProperty('--h', 200);
    } else if (v === 'library') {
      Iris.library.lsel = 0;
      Iris.library.lr0 = 0;
      Iris.library.lq = '';
      Iris.library.lzone = 'grid';
      if (Iris.library.lsort === 3) Iris.library.lsort = Iris.library.lprev;
      Iris.library.ltab = 'all';
      Iris.library.buildLib();
    } else if (window.irisViews && irisViews.owns(v)) {
    } else if (v === 'browser') {
      if (window.irisBrowser) irisBrowser.enter();
    } else Iris.home.build();
    document.querySelector('.legend [data-act="x"]').lastChild.textContent = 'Favorite';
    if (window.irisViews) irisViews.enter(v);
  }
  Iris.app.lstate = '';
  var lx,
    lid = 0; // start number: old timers must not advance a new start
  function launch(g, el) {
    var c = el || track.querySelectorAll('.card')[Iris.app.sel];
    if (!c) return;
    var me = ++lid;
    var sr = stage.getBoundingClientRect(),
      cr = c.getBoundingClientRect(),
      k = sr.width / 1920;
    lx = document.createElement('div');
    lx.id = 'launch';
    lx.style.cssText =
      'left:' +
      (cr.left - sr.left) / k +
      'px;top:' +
      (cr.top - sr.top) / k +
      'px;width:' +
      cr.width / k +
      'px;height:' +
      cr.height / k +
      'px;--h:' +
      g.h;
    lx.innerHTML =
      '<svg class="lsp ilogo" viewBox="-52 -52 104 104" aria-hidden="true">' +
      Iris.logo.inner() +
      '</svg><div class="lt">' +
      esc(g.t) +
      '</div><div class="ls" id="lst">Starting…</div><div class="lbar"><i></i></div>';
    lx.onclick = function () {
      if (Iris.app.lstate === 'run') closeLaunch();
    };
    stage.appendChild(lx);
    Iris.app.lstate = 'in';
    void lx.offsetWidth;
    lx.classList.add('full');
    stage.classList.add('launching');
    setTimeout(function () {
      if (me !== lid || Iris.app.lstate !== 'in') return;
      lx.classList.add('show');
      Iris.app.lstate = 'load';
    }, 620);
    setTimeout(function () {
      if (me !== lid || Iris.app.lstate !== 'load') return;
      lx.classList.add('run');
      lx.querySelector('.lsp').classList.add('stop');
      $('lst').textContent = 'Now playing. Press B to return to Iris.';
      Iris.app.lstate = 'run';
    }, 3000);
  }
  function closeLaunch() {
    if (!lx || Iris.app.lstate === 'out') return;
    var x = lx,
      me = ++lid;
    Iris.app.lstate = 'out';
    x.classList.remove('show');
    setTimeout(function () {
      x.classList.remove('full', 'run');
      stage.classList.remove('launching');
    }, 200);
    setTimeout(function () {
      x.remove();
      if (me === lid) {
        Iris.app.lstate = '';
        lx = null;
      }
    }, 900);
  }
  // Tabs of the top bar (order as in index.html). Media: view of a module (e.g. Spotify, src/modules/spotify/spotify-view.js).
  var NAV = ['home', 'store', 'media', 'browser', 'settings'];
  // Views without a tab of their own belong to one: the library is opened from Home ("All games"), Friends from the profile
  var PARENT = { library: 'home', friends: 'profile' };
  // LB/RB run through the bar and then onto the avatar (profile)
  var TABS = NAV.concat(['profile']);
  Iris.app.bumped = false; // true if the last bumper press advanced the top bar (only then holding repeats it)
  function bumper(a) {
    var i = TABS.indexOf(PARENT[Iris.app.view] || Iris.app.view),
      n = (i + (a === 'rb' ? 1 : -1) + TABS.length) % TABS.length; // at the end of the bar it continues at the front or back
    Iris.app.bumped = true;
    var el = $(a === 'rb' ? 'bumpR' : 'bumpL');
    el.classList.add('hit');
    setTimeout(function () {
      el.classList.remove('hit');
    }, 140);
    if (n !== i) go(TABS[n]);
  }
  function act(a) {
    if (Iris.sgdb.keyOpen) {
      if (a === 'b') Iris.sgdb.closeKey();
      return;
    }
    if (a === 'lb' || a === 'rb') {
      if (!Iris.app.lstate) {
        bumper(a);
        Iris.sound.snd(a);
      }
      return;
    }
    if (Iris.app.lstate) {
      if (a === 'b' && Iris.app.lstate === 'run') {
        closeLaunch();
        Iris.sound.snd('b');
      }
      return;
    }
    if (window.irisViews && irisViews.owns(Iris.app.view)) irisViews.act(a);
    else if (Iris.app.view === 'settings') {
      if (window.irisSettings) irisSettings.act(a);
    } else if (Iris.app.view === 'library') Iris.library.libAct(a);
    else if (Iris.app.view === 'browser') {
      if (window.irisBrowser) irisBrowser.act(a);
    } else Iris.home.homeAct(a);
    Iris.sound.snd(a);
  }
  apply();
})();
