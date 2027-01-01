// Spotify in the SPOTIFY tab (view-kit.js shows this view for the view 'media'): browse library and search,
// play, choose a device.
// Same layout as Recomps: at the top the tabs (Recently played, Playlists, Liked Songs, Albums, Queue, Search), an info line
// for the selected entry, below it a grid of covers with two rows.
// Theme "Reactor" only: the tab "Now Playing" before them, an overview of the current song with a visualizer (spotify-visual.js).
// A: play a track or open a playlist/album/artist · X: play/pause · Y: options (add to queue, device, shuffle, repeat …)
// LT/RT: tabs · down from the last row: buttons of the bottom bar (back, play/pause, next, shuffle, repeat) · B: Home. Data from the main process (spotify.js): spotify_browse, spotify_control.
(function () {
  // from other files of the UI (namespace Iris, see util.js)
  var { irisMorph } = Iris.morph;
  var { go, irisAnim } = Iris.app;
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
    ['recent', 'Recently played'],
    ['playlists', 'Playlists'],
    ['liked', 'Liked Songs'],
    ['albums', 'Albums'],
    ['queue', 'Queue']
  ];
  var KIND = { track: 'Song', episode: 'Episode', playlist: 'Playlist', album: 'Album', artist: 'Artist', show: 'Podcast' };
  var redraw = null,
    redrawDetail = null,
    refreshQueue = null;

  function sp() {
    return window.irisSpotify ? irisSpotify.state() : { status: 'setup' };
  }
  function ready() {
    var s = sp();
    return !!(s.configured && /^(ready|connecting|error)$/.test(s.status));
  }
  function nowUri() {
    var p = sp().player;
    return p && !p.idle ? p.uri : '';
  }
  function nowCtx() {
    var p = sp().player;
    return p && !p.idle ? p.context : '';
  }
  function isTrack(x) {
    return x && (x.kind === 'track' || x.kind === 'episode');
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

  // Play; errors (no Premium, no device …) as a toast
  function start(arg, what) {
    return invoke('spotify_control', { op: 'start', arg: arg }).then(function (r) {
      if (r && r.error) {
        toast(r.error);
        return false;
      }
      if (what) toast('Playing ' + what);
      if (window.irisSpotify) irisSpotify.refresh();
      return true;
    });
  }
  function back() {
    if (Iris.app.go) go('home');
  }
  function control(op, arg) {
    return window.irisSpotify ? irisSpotify.control(op, arg) : Promise.resolve(null);
  }
  // Track from a list: continue through the list from this track
  // Spotify takes at most 100 tracks at once: for long lists a slice starting a bit before the chosen track
  function playFromList(list, i) {
    var tracks = list.filter(isTrack),
      t = list[i],
      at = tracks.indexOf(t),
      from = Math.max(0, Math.min(at - 10, tracks.length - 100));
    start(
      {
        uris: tracks.slice(from, from + 100).map(function (x) {
          return x.uri;
        }),
        index: at - from
      },
      t.title
    );
  }

  function addToQueue(t) {
    control('queue', t.uri).then(function (s) {
      if (!s) return;
      if (s.error) toast(s.error);
      else toast('Added to the queue: ' + t.title);
    });
  }
  function queueItem(t) {
    return [
      'Add to queue',
      function () {
        addToQueue(t);
      },
      t.title
    ];
  }

  // ---------- Devices ("Play on …") ----------
  function devicePicker() {
    invoke('spotify_devices').then(function (r) {
      if (err(r)) {
        toast(err(r));
        return;
      }
      var l = (r.devices || []).filter(function (d) {
        return !d.restricted;
      });
      if (!l.length) {
        toast('No Spotify device found. Open Spotify on this PC or your phone');
        return;
      }
      menu(
        'SPOTIFY',
        'Play on …',
        l.map(function (d) {
          return [
            (d.active ? '● ' : '') + d.name,
            function () {
              control('transfer', d.id).then(function (s) {
                if (s && !s.error) toast('Playing on ' + d.name);
              });
            },
            d.type + (d.volume != null ? ' · volume ' + d.volume + ' %' : '') + (d.active ? ' · playing here now' : '')
          ];
        })
      );
    });
  }
  function options(extra) {
    var p = sp().player,
      on = p && !p.idle;
    var items = (extra || []).concat([
      ['Play on …', devicePicker, 'Choose the device: this PC, your phone, a speaker …'],
      [
        'Shuffle: ' + (on && p.shuffle ? 'On' : 'Off'),
        function () {
          control('shuffle');
        }
      ],
      [
        'Repeat: ' + (on ? { off: 'Off', context: 'All', track: 'This song' }[p.repeat] || 'Off' : 'Off'),
        function () {
          control('repeat');
        }
      ]
    ]);
    if (on && /^spotify:track:/.test(p.uri))
      items.push([
        p.liked ? 'Remove from Liked Songs' : 'Save to Liked Songs',
        function () {
          control('like');
        },
        p.title
      ]);
    menu('SPOTIFY', 'Options', items);
  }

  // ================= Playlist / album / artist / podcast =================
  function detailScreen(it) {
    var scr = {},
      foc = 0,
      items = null,
      msg = '',
      VIS = 7,
      alive = true;
    var ctxPlay = it.kind !== 'artist'; // artist: Spotify only plays from the start, so the tracks one by one
    function rows() {
      var r = [
        { k: 'play', l: '▶  Play', s: it.kind === 'artist' ? 'Top songs' : '' },
        { k: 'shuffle', l: '⤮  Shuffle play', s: '' }
      ];
      (items || []).forEach(function (t, i) {
        r.push({ k: 'track', i: i, l: t.title, s: (t.sub ? t.sub + ' · ' : '') + (t.time || '') });
      });
      return r;
    }
    function play(i, shuffle) {
      var l = (items || []).filter(isTrack),
        p;
      if (shuffle && l.length) i = Math.floor(Math.random() * l.length); // random start, then shuffle on
      if (ctxPlay)
        p = start({ context: it.uri, uri: i != null && l[i] ? l[i].uri : '' }, i != null && l[i] && !shuffle ? l[i].title : it.title);
      else if (l.length)
        p = start(
          {
            uris: l.map(function (x) {
              return x.uri;
            }),
            index: i || 0
          },
          it.title
        );
      else p = start({ context: it.uri }, it.title);
      if (shuffle)
        p.then(function (ok) {
          if (ok) control('shuffle', true);
        });
    }
    scr.build = function (r) {
      r.innerHTML =
        '<div class="mg-box spv-det" style="width:1300px"><div class="spv-dh">' +
        (it.cover ? img(it.cover, '', 'spv-dcov') : '<div class="spv-dcov" style="background:' + bg(it.title) + '"></div>') +
        '<div class="spv-dtx"><div class="mg-t">SPOTIFY · ' +
        esc((KIND[it.kind] || '').toUpperCase()) +
        '</div><div class="mg-sub">' +
        esc(it.title) +
        '</div>' +
        '<div class="spv-dsub">' +
        esc(String(it.sub || '').replace(/^(Playlist|Album|Artist|Podcast)( · )?/, '')) +
        '</div></div></div>' +
        '<div id="spvl"></div>' +
        UI.foot(
          [
            ['A', 'Play'],
            ['X', 'Play / Pause'],
            ['Y', 'Options'],
            ['B', 'Back']
          ],
          '↑↓ choose · LT / RT page'
        ) +
        '</div>';
      scr.update();
    };
    scr.update = function () {
      var b = document.getElementById('spvl');
      if (!b) return;
      var R = rows(),
        cu = nowUri();
      foc = Math.min(foc, R.length - 1);
      var off = Math.max(0, Math.min(foc - 3, R.length - VIS));
      var html = R.slice(off, off + VIS)
        .map(function (x, j) {
          var i = off + j,
            playing = x.k === 'track' && items[x.i].uri === cu;
          return (
            '<button class="mg-o' +
            (i === foc ? ' foc' : '') +
            (playing ? ' spv-now' : '') +
            '" data-i="' +
            i +
            '"><span class="ml">' +
            (playing ? '<span class="sp-eq"><b></b><b></b><b></b></span> ' : '') +
            esc(x.l) +
            '</span><small>' +
            esc(x.s || '') +
            '</small></button>'
          );
        })
        .join('');
      if (!items) html += '<div class="spv-note">' + esc(msg || 'Loading songs…') + '</div>';
      else if (!items.length) html += '<div class="spv-note">' + esc(msg || 'No songs here') + '</div>';
      else if (R.length > VIS) html += '<div class="spv-note">' + (foc + 1) + ' / ' + R.length + '</div>';
      irisMorph(b, html);
    };
    scr.start = function () {};
    invoke('spotify_browse', { kind: 'open', arg: { uri: it.uri, cover: it.cover } }).then(function (r) {
      if (!alive) return;
      if (err(r)) {
        msg = err(r);
        items = [];
      } else items = r.items || [];
      scr.update();
    });
    redrawDetail = function () {
      if (alive) scr.update();
    };
    function run() {
      var x = rows()[foc];
      if (!x) return;
      if (x.k === 'play') play(null, false);
      else if (x.k === 'shuffle') play(null, true);
      else play((items || []).filter(isTrack).indexOf(items[x.i]), false);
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
        alive = false;
        redrawDetail = null;
        UI.close();
        return;
      }
      var n = rows().length;
      if (a === 'up') foc = Math.max(0, foc - 1);
      else if (a === 'down') foc = Math.min(n - 1, foc + 1);
      else if (a === 'lt') foc = Math.max(0, foc - VIS);
      else if (a === 'rt') foc = Math.min(n - 1, foc + VIS);
      else if (a === 'a') {
        run();
        return;
      } else if (a === 'x') {
        control('toggle');
        return;
      } else if (a === 'y') {
        var f = rows()[foc],
          t = f && f.k === 'track' ? items[f.i] : null;
        options(t ? [queueItem(t)] : []);
        return;
      } else return;
      scr.update();
    };
    return scr;
  }

  // ================= View =================
  function spotifyView() {
    var V = {
      np: 1,
      mode: 'browse',
      cat: 0,
      cache: {},
      next: {},
      more: false,
      items: [],
      c: 0,
      zone: 'row',
      chip: 0,
      loading: false,
      msg: '',
      term: ''
    };
    var mine = ++K.token,
      COLS = 8,
      ROWH = 280, // tile 256 + gap 24, see .spv-grid in spotify.css
      VISROWS = 2;

    // "Now Playing" (visualizer): for now only with the theme "Reactor"
    function hasNow() {
      return document.documentElement.getAttribute('data-theme') === 'reactor';
    }
    function chipList() {
      var l = CATS.map(function (c, i) {
        return { k: 'cat', i: i, l: c[1] };
      });
      if (hasNow()) l.unshift({ k: 'now', l: 'Now Playing' });
      l.push({ k: 'search', l: 'Search' });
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
    function list() {
      if (V.mode === 'now') return [];
      return V.mode === 'browse' ? V.cache[CATS[V.cat][0]] || [] : V.items;
    }
    function cur1() {
      return list()[V.c];
    }
    function label() {
      return V.mode === 'search' ? 'Results for “' + V.term + '”' : CATS[V.cat][1];
    }

    // Info line above the grid: title, artist or owner, kind, length, position
    function info(g, total) {
      var playing = g.uri === nowUri() || g.uri === nowCtx();
      var who = String(g.sub || '').replace(/^(Playlist|Album|Artist|Podcast)( · )?/, '');
      if (g.kind === 'playlist' && who) who = 'by ' + who;
      return (
        '<div class="rc-info spv-info"><b>' +
        esc(g.title) +
        '</b>' +
        (who ? '<span>' + esc(who) + '</span>' : '') +
        (g.album ? '<span>' + esc(g.album) + '</span>' : '') +
        '<span>' +
        esc((KIND[g.kind] || 'Spotify') + (g.time ? ' · ' + g.time : '')) +
        '</span>' +
        (playing ? '<span class="rc-st">Now playing</span>' : '') +
        '<em>' +
        esc((V.mode === 'search' ? label() + ' · ' : '') + (V.c + 1) + ' / ' + total) +
        (V.mode === 'browse' && V.next[CATS[V.cat][0]] ? '+' : '') +
        '</em></div>'
      );
    }
    function card(g, i, on, off) {
      var playing = g.uri === nowUri() || g.uri === nowCtx();
      return (
        '<div class="sv-g spv-g' +
        (on ? ' on' : '') +
        (off ? ' off' : '') +
        '" data-id="' +
        i +
        '"><div class="sv-c' +
        (g.cover ? '' : ' noimg') +
        (g.kind === 'artist' ? ' spv-round' : '') +
        '" style="background:' +
        bg(g.title) +
        '">' +
        (g.cover ? img(g.cover, '') : '') +
        '<div class="sv-n">' +
        esc(g.title) +
        '</div>' +
        (playing ? '<i class="sv-w spv-badge"><span class="sp-eq"><b></b><b></b><b></b></span></i>' : '') +
        '</div>' +
        '<div class="sv-p"><span>' +
        esc(g.title) +
        '</span><small>' +
        esc(String(g.sub || '').replace(/^(Playlist|Album|Podcast) · /, '')) +
        '</small></div></div>'
      );
    }
    // Two rows are shown; the others are hidden with .off (not clipped, so the focus glow stays whole)
    function grid(L) {
      var row = Math.floor(V.c / COLS),
        top = Math.max(0, Math.min(row - (VISROWS - 1), Math.ceil(L.length / COLS) - VISROWS));
      return (
        '<div class="spv-grid' +
        (Iris.app.irisAnim && irisAnim() ? ' anim-in' : '') +
        '"><div class="spv-track" style="transform:translateY(' +
        -top * ROWH +
        'px)">' +
        L.map(function (g, i) {
          var r = Math.floor(i / COLS);
          return card(g, i, V.zone === 'row' && i === V.c, r < top || r >= top + VISROWS);
        }).join('') +
        '</div></div>'
      );
    }
    // Overview: title, artist, album and what comes next on the left; cover, sphere and bars are the visualizer
    function nowPage() {
      var p = sp().player;
      if (!p || p.idle) return '<div class="spv-nowpage"><h2>Nothing is playing</h2><p>Pick a song in one of the other tabs</p></div>';
      var n = V.next1;
      return (
        '<div class="spv-nowpage"><small>' +
        (p.playing ? 'NOW PLAYING' : 'PAUSED') +
        '</small><h2>' +
        esc(p.title) +
        '</h2><p>' +
        esc(p.artist) +
        '</p>' +
        (p.album ? '<p class="spv-al">' + esc(p.album) + '</p>' : '') +
        (n ? '<div class="spv-next"><small>UP NEXT</small><b>' + esc(n.title) + '</b><span>' + esc(n.sub || '') + '</span></div>' : '') +
        (p.device && p.device.name ? '<p class="spv-on">Playing on ' + esc(p.device.name) + '</p>' : '') +
        '</div>'
      );
    }
    function loadNext() {
      invoke('spotify_browse', { kind: 'queue' }).then(function (r) {
        if (mine !== K.token || err(r) || V.mode !== 'now') return;
        var now = nowUri();
        V.next1 = (r.items || []).filter(function (x) {
          return x.uri !== now;
        })[0];
        if (!UI.depth()) draw();
      });
    }
    function showNow() {
      V.mode = 'now';
      V.zone = 'np';
      V.np = 1;
      V.c = 0;
      V.loading = false;
      V.chip = activeChip();
      draw();
      loadNext();
    }
    function keys(g) {
      var p = sp().player;
      return (
        '<div class="al-dh spv-keys"><span><b class="w">LT</b><b class="w">RT</b>Category</span>' +
        '<span><b>A</b>' +
        (V.zone === 'chips' ? 'Choose' : V.zone === 'np' || !g ? 'Select' : isTrack(g) ? 'Play' : 'Open') +
        '</span><span><b>X</b>' +
        (p && p.playing ? 'Pause' : 'Play') +
        '</span><span><b>Y</b>Options</span></div>'
      );
    }

    // Bottom bar: what is playing right now (progress keeps running via irisSpotifyCard.tick)
    var NP = ['prev', 'toggle', 'next', 'shuffle', 'repeat', 'vol-', 'vol+'];
    // slim icons for the buttons (Windows draws glyphs like ⏮ thick and inconsistent)
    var ICON = {
      prev: '<path d="M19 6l-9 6 9 6z" class="f"/><path d="M6 6v12"/>',
      next: '<path d="M5 6l9 6-9 6z" class="f"/><path d="M18 6v12"/>',
      play: '<path d="M8 5.5l11 6.5-11 6.5z" class="f"/>',
      pause: '<path d="M9 6v12M15 6v12" style="stroke-width:2.6"/>',
      shuffle:
        '<path d="M3 7h3.5c4.5 0 6.5 10 11 10H20M3 17h3.5c1.6 0 2.8-1.2 3.9-2.9M13 10c1.2-1.8 2.5-3 4.5-3H20"/><path d="M18 4.5L20.5 7 18 9.5M18 14.5l2.5 2.5-2.5 2.5"/>',
      repeat: '<path d="M17 3.5L20 6.5l-3 3M20 6.5H8a4 4 0 0 0-4 4v1M7 20.5l-3-3 3-3M4 17.5h12a4 4 0 0 0 4-4v-1"/>',
      'vol-': '<path d="M6 12h12"/>',
      'vol+': '<path d="M6 12h12M12 6v12"/>',
      speaker: '<path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4z" class="f"/><path d="M15.5 9c1.4 1.7 1.4 4.3 0 6M18 7c2.6 2.8 2.6 7.2 0 10"/>'
    };
    function svg(n) {
      return '<svg viewBox="0 0 24 24" aria-hidden="true">' + ICON[n] + '</svg>';
    }
    function npKeys(p) {
      var on = p && !p.idle;
      var lab = {
        prev: svg('prev'),
        toggle: svg(on && p.playing ? 'pause' : 'play'),
        next: svg('next'),
        shuffle: svg('shuffle'),
        repeat: svg('repeat') + (on && p.repeat === 'track' ? '<small>1</small>' : ''),
        'vol-': svg('vol-'),
        'vol+': svg('vol+')
      };
      var act = { shuffle: on && p.shuffle, repeat: on && p.repeat && p.repeat !== 'off' };
      var tip = {
        prev: 'Previous',
        toggle: on && p.playing ? 'Pause' : 'Play',
        next: 'Next',
        shuffle: 'Shuffle',
        repeat: 'Repeat',
        'vol-': 'Quieter',
        'vol+': 'Louder'
      };
      return (
        '<div class="spv-npk">' +
        NP.map(function (k, i) {
          var volTxt =
            k === 'vol-'
              ? '<span class="spv-vol">' +
                svg('speaker') +
                (on && p.device && p.device.volume != null ? p.device.volume + ' %' : '–') +
                '</span>'
              : '';
          return (
            volTxt +
            '<button class="spv-k' +
            (k === 'toggle' ? ' main' : '') +
            (k.indexOf('vol') === 0 ? ' vol' : '') +
            (act[k] ? ' act' : '') +
            (V.zone === 'np' && V.np === i ? ' foc' : '') +
            '" data-np="' +
            k +
            '" title="' +
            tip[k] +
            '">' +
            lab[k] +
            '</button>'
          );
        }).join('') +
        '</div>'
      );
    }
    function npRun(k) {
      control(k);
    }
    function nowBar() {
      var s = sp(),
        p = s.player,
        C = window.irisSpotifyCard;
      if (!p || p.idle || !C)
        return (
          '<div class="spv-np idle"><div class="spv-npc"><i>♪</i></div><div class="spv-npi"><b>Nothing is playing</b><span>Pick something above and press A</span></div>' +
          npKeys(p) +
          '</div>'
        );
      var at = C.pos(p),
        pct = p.dur ? Math.min(100, (at / p.dur) * 100) : 0;
      return (
        '<div class="spv-np' +
        (p.playing ? ' on' : '') +
        '"><div class="spv-npc">' +
        (p.art ? img(p.art, '') : '<i>♪</i>') +
        '</div>' +
        '<div class="spv-npi"><b>' +
        (p.playing ? '<span class="sp-eq"><b></b><b></b><b></b></span>' : '<span class="sp-paused">❚❚</span>') +
        esc(p.title) +
        '</b><span>' +
        esc(p.artist) +
        '</span></div>' +
        npKeys(p) +
        '<div class="spv-npp"><span data-sp-t>' +
        C.fmt(at) +
        '</span><div class="sp-bar"><i data-sp-bar style="width:' +
        pct.toFixed(1) +
        '%"></i></div><span>' +
        C.fmt(p.dur) +
        '</span></div>' +
        '<div class="spv-npd">' +
        (p.device && p.device.name ? svg('speaker') + esc(p.device.name) : '') +
        '</div></div>'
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
      if (V.mode === 'now' && !hasNow()) V.mode = 'browse'; // theme switched
      var L = list(),
        body;
      if (ready() && V.mode === 'now') body = nowPage() + keys(null);
      else if (!ready()) body = '<div class="sv-empty">Sign in to Spotify first: press A to open Settings → Spotify</div>';
      else if (V.loading) body = '<div class="sv-empty">Loading…</div>';
      else if (!L.length) body = '<div class="sv-empty">' + esc(V.msg || 'Nothing here yet.') + '</div>';
      else {
        V.c = Math.min(V.c, L.length - 1);
        body = info(L[V.c], L.length) + grid(L) + keys(L[V.c]);
      }
      if (ready()) body += nowBar();
      irisMorph(
        sec,
        '<div class="sv-head"><h1 class="sh">Spotify</h1><div class="sv-chips">' +
          chips +
          '<i class="navpill"></i></div></div><div class="sv-view">' +
          body +
          '</div>'
      );
      if (V.mode === 'now' && window.irisSpotifyVisual) irisSpotifyVisual.sync();
      var box = sec.querySelector('.sv-chips');
      if (box) {
        glassPill(box, box.querySelector('.sv-chip[aria-pressed="true"]'));
        var pill = box.querySelector('.navpill');
        if (pill) pill.classList.toggle('foc', !!box.querySelector('.sv-chip.foc[aria-pressed="true"]'));
      }
    }
    V.draw = draw;
    refreshQueue = function () {
      if (K.isActive('media') && mine === K.token) V.refreshQueue();
    };
    redraw = function () {
      if (K.isActive('media') && mine === K.token) draw();
    };
    var tk = setInterval(function () {
      if (mine !== K.token) {
        clearInterval(tk);
        return;
      }
      if (K.isActive('media') && window.irisSpotifyCard) irisSpotifyCard.tick(sec.querySelector('.spv-np'), sp());
    }, 500);

    function load(force) {
      if (!ready()) {
        draw();
        return;
      }
      if (V.mode === 'now') {
        showNow();
        return;
      }
      var cat = CATS[V.cat][0],
        term = V.mode === 'search' ? V.term : '';
      if (!term && V.cache[cat] && !force && cat !== 'queue') {
        V.c = 0;
        draw();
        return;
      }
      V.msg = '';
      V.loading = true;
      draw();
      invoke('spotify_browse', { kind: term ? 'search' : cat, arg: term }).then(function (r) {
        if (mine !== K.token) return;
        V.loading = false;
        if (err(r)) {
          V.msg = 'Spotify could not be loaded: ' + err(r);
          if (term) V.items = [];
        } else if (term) {
          V.items = r.items || [];
          if (!V.items.length) V.msg = 'Nothing found for “' + term + '”';
        } else {
          V.cache[cat] = r.items || [];
          V.next[cat] = r.next || 0;
          if (!V.cache[cat].length)
            V.msg = {
              recent: 'Nothing played yet',
              playlists: 'No playlists yet',
              liked: 'No liked songs yet',
              albums: 'No saved albums yet',
              queue: 'The queue is empty. Play something and add songs with Y'
            }[cat];
        }
        V.c = 0;
        draw();
      });
    }
    V.start = function () {
      var p = sp().player;
      if (ready() && hasNow() && p && !p.idle && p.playing) V.mode = 'now'; // something plays: open the overview
      load();
    };
    // Queue: reload in place when the track changes
    V.refreshQueue = function () {
      if (V.mode === 'now') {
        loadNext();
        return;
      }
      if (V.mode !== 'browse' || CATS[V.cat][0] !== 'queue' || V.loading) return;
      invoke('spotify_browse', { kind: 'queue' }).then(function (r) {
        if (mine !== K.token || err(r)) return;
        V.cache.queue = r.items || [];
        if (!V.cache.queue.length) V.msg = 'The queue is empty';
        if (V.mode === 'browse' && CATS[V.cat][0] === 'queue' && !UI.depth()) draw();
      });
    };
    // Next page (liked songs, playlists, albums) as soon as the selection gets near the end of the row
    function more() {
      if (V.mode !== 'browse' || V.more) return;
      var cat = CATS[V.cat][0],
        L = V.cache[cat],
        nx = V.next[cat];
      if (!L || !nx || V.c < L.length - 2 * COLS) return;
      V.more = true;
      invoke('spotify_browse', { kind: cat, arg: { offset: nx } }).then(function (r) {
        V.more = false;
        if (mine !== K.token || err(r)) return;
        var seen = {};
        L.forEach(function (x) {
          seen[x.uri] = 1;
        });
        (r.items || []).forEach(function (x) {
          if (!seen[x.uri]) L.push(x);
        });
        V.next[cat] = r.next || 0;
        if (V.mode === 'browse' && CATS[V.cat][0] === cat && !UI.depth()) draw();
      });
    }

    function setMode(m) {
      if (m === 'now') {
        showNow();
        return;
      }
      if (m === 'search') {
        askText('SPOTIFY SEARCH', 'Songs, artists, albums or playlists', V.term, 'Search', function (t) {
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
      // positions: -1 = Now Playing, 0 … = the lists, CATS.length = search
      var at = V.mode === 'now' ? -1 : V.mode === 'browse' ? V.cat : CATS.length,
        next = Math.max(hasNow() ? -1 : 0, Math.min(CATS.length - 1, at + d));
      if (next === at) return;
      if (next < 0) {
        showNow();
        return;
      }
      V.mode = 'browse';
      V.cat = next;
      V.c = 0;
      V.zone = 'row';
      V.chip = activeChip();
      load();
    }
    function openItem(g) {
      if (!g) return;
      if (isTrack(g)) playFromList(list(), V.c);
      else UI.open(detailScreen(g));
    }

    V.act = function (a) {
      if (!ready()) {
        if (a === 'a' && Iris.app.go) {
          go('settings');
        } else if (a === 'b') back();
        return;
      }
      if (a === 'y') {
        var sel = V.zone === 'row' ? cur1() : null;
        options(
          (isTrack(sel) ? [queueItem(sel)] : []).concat([
            [
              'Search …',
              function () {
                setMode('search');
              }
            ],
            [
              'Refresh',
              function () {
                load(true);
              }
            ]
          ])
        );
        return;
      }
      if (a === 'x') {
        control('toggle');
        return;
      }
      if (a === 'lt' || a === 'rt') {
        stepTab(a === 'rt' ? 1 : -1);
        return;
      }
      if (a === 'b') {
        if (V.mode === 'search') {
          V.mode = 'browse';
          V.chip = activeChip();
          load();
        } else back();
        return;
      }
      var L = list();
      if (V.zone === 'np') {
        if (a === 'left') V.np = Math.max(0, V.np - 1);
        else if (a === 'right') V.np = Math.min(NP.length - 1, V.np + 1);
        else if (a === 'up') V.zone = L.length ? 'row' : 'chips';
        else if (a === 'a') {
          npRun(NP[V.np]);
          return;
        } else return;
        draw();
        return;
      }
      if (V.zone === 'chips') {
        var cl = chipList(),
          c;
        if (a === 'left' || a === 'right') {
          V.chip = Math.max(0, Math.min(cl.length - 1, V.chip + (a === 'left' ? -1 : 1)));
          c = cl[V.chip];
          if (c.k === 'now' && !isActive(c)) {
            showNow();
            V.zone = 'chips';
            draw();
            return;
          }
          if (c.k === 'cat' && !isActive(c)) {
            V.mode = 'browse';
            V.cat = c.i;
            V.c = 0;
            load();
            return;
          }
        } else if (a === 'down') V.zone = L.length ? 'row' : 'np';
        else if (a === 'a' && cl[V.chip].k === 'now') V.zone = 'np';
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
        } else if (a === 'down' && ready()) {
          V.zone = 'np';
          draw();
        }
        return;
      }
      if (a === 'left') V.c = Math.max(0, V.c - 1);
      else if (a === 'right') V.c = Math.min(L.length - 1, V.c + 1);
      else if (a === 'up') {
        if (V.c < COLS) {
          V.zone = 'chips';
          V.chip = activeChip();
        } else V.c -= COLS;
      } else if (a === 'down') {
        if (Math.floor(V.c / COLS) < Math.floor((L.length - 1) / COLS)) V.c = Math.min(L.length - 1, V.c + COLS);
        else V.zone = 'np';
      } else if (a === 'a') {
        openItem(cur1());
        return;
      } else return;
      draw();
      more();
    };
    V.click = function (e) {
      var nk = e.target.closest('[data-np]');
      if (nk) {
        npRun(nk.dataset.np);
        return;
      }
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
        openItem(cur1());
      }
    };
    return V;
  }

  // Redraw when something changes at Spotify (other track, play/pause): "Now playing" in banner, cards and list
  var lastKey = '',
    lastReady = false;
  function onSpotify(s) {
    var p = s && s.player,
      key = s.status + '|' + (p ? p.uri + '|' + p.context + '|' + p.playing : '');
    if (key === lastKey) return;
    var was = lastReady;
    lastKey = key;
    lastReady = ready();
    if (redrawDetail) redrawDetail();
    if (!redraw || UI.depth() || !K.isActive('media')) return;
    if (!was && lastReady && window.irisViews)
      irisViews.enter('media'); // just signed in: load lists
    else {
      redraw();
      if (refreshQueue) refreshQueue();
    }
  }
  function hook() {
    if (window.irisSpotify) irisSpotify.onChange(onSpotify);
    else setTimeout(hook, 200);
  } // spotify-ui.js loads later
  hook();

  K.views.media = spotifyView; // MEDIA tab
})();
