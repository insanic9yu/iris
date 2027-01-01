// Manage games: search and add programs, edit games
// (name, cover/banner from SteamGridDB or your own file, image crop).
// Everything works with controller, keyboard and mouse. In a normal browser nothing happens.
(function () {
  // from other files of the UI (namespace Iris, see util.js)
  var { clamp, esc, hue } = Iris.util;
  var { irisMorph } = Iris.morph;
  var { FIT0, G, cssUrl, fitOf, fitVars, go, stage, toast } = Iris.app;
  var { build, list } = Iris.home;
  var { firstPad, irisInput } = Iris.input;
  var { COLS, SORTS, buildLib, lib, libStoreMenu, setTab } = Iris.library;
  var { snd } = Iris.sound;

  var N = window.irisNative;
  if (!N || !Iris.app.G) return;
  var invoke = N.invoke,
    listen = N.listen;

  var stack = []; // open windows, the top one has the focus
  var root = null;

  // The styles of this window are in css/manager.css.

  // ================= Hilfsfunktionen =================
  function sgKeyNow() {
    return ((Iris.sgdb.sgKey ? Iris.sgdb.sgKey() : '') || window.IRIS_SGDB_KEY || '').trim();
  }
  function refresh() {
    if (Iris.app.view === 'library') buildLib();
    else build();
  }
  function curGame() {
    return Iris.app.view === 'library' ? lib()[Iris.library.lsel] : list()[Iris.app.sel];
  }
  function k() {
    return stage.getBoundingClientRect().width / 1920;
  } // scale of the 1920×1080 stage

  function foot(items, hint) {
    return (
      '<div class="mg-foot">' +
      (hint ? '<span class="hint">' + hint + '</span>' : '') +
      items
        .map(function (i) {
          var label = i[0].length === 1 ? i[0].toUpperCase() : i[0]; // Aussehen: gemeinsame Regel in css/glass.css
          return '<button data-act="' + i[0].toLowerCase() + '"><b>' + label + '</b>' + esc(i[1]) + '</button>';
        })
        .join('') +
      '</div>'
    );
  }

  // Draw card/banner as in Iris, so the preview matches exactly.
  // Sizes of the real cards (css/home.css .card, css/library.css .grid .card): both crop the cover differently
  var HOME_CARD = [260, 320],
    LIB_CARD = [176, 264];
  function cardHTML(g, f, w, h) {
    var h0 = g.h || 200,
      r = Math.round((28 * w) / 260);
    var base = 'flex:none;width:' + w + 'px;height:' + h + 'px;border-radius:' + r + 'px;--h:' + h0;
    if (!g.grid) return '<div class="card mg-pv" style="' + base + '"></div>';
    return '<div class="card art-on mg-pv" style="' + base + ';--img:' + esc(cssUrl(g.grid)) + ';' + fitVars(f) + '"></div>';
  }
  // The Home banner as part of the whole screen width (1920): the picture covers the right 1450 px (.herobg), the title
  // starts left of it (#title at 96 / 246). w: width of the preview
  var HERO = [1450, 780];
  function heroHTML(g, f, w) {
    var s = w / 1920,
      iw = Math.round(HERO[0] * s),
      h = Math.round(HERO[1] * s);
    var inner = g.hero
      ? '<div class="hpi" style="width:' + iw + 'px;height:' + h + 'px;--img:' + esc(cssUrl(g.hero)) + ';' + fitVars(f) + '"></div>'
      : '<div class="hpe">No banner yet</div>';
    return (
      '<div class="hpv" data-role="hero" style="width:' +
      w +
      'px;height:' +
      h +
      'px">' +
      inner +
      '<div class="hpt" style="left:' +
      Math.round(96 * s) +
      'px;top:' +
      Math.round(246 * s) +
      'px;font-size:' +
      Math.round(88 * s) +
      'px;letter-spacing:' +
      (6 * s).toFixed(1) +
      'px;line-height:1.34">' +
      esc(g.t) +
      '</div></div>'
    );
  }

  // Save changes to the game (bundled)
  var saveT = {};
  function persist(g, now) {
    clearTimeout(saveT[g.id]);
    var go = function () {
      delete saveT[g.id];
      invoke('edit_game', { id: g.id, name: g.t === g.origName ? '' : g.t, fit: g.fit || {} });
    };
    if (now) go();
    else saveT[g.id] = setTimeout(go, 300);
  }

  // ================= Window management =================
  var outT = null;
  function ensureRoot() {
    if (root) {
      if (outT) {
        clearTimeout(outT);
        outT = null;
        root.classList.remove('out');
      } // opened again right away: reuse
      return;
    }
    root = document.createElement('div');
    root.id = 'mgr';
    root.addEventListener('click', function (e) {
      var b = e.target.closest('[data-act]');
      if (b) {
        Iris.app.act(b.dataset.act);
        return;
      }
      var top = stack[stack.length - 1];
      if (top && top.click) top.click(e);
    });
    stage.appendChild(root);
  }
  // Fade-in animation of the lists only once per opened window (not on every redraw)
  var introNext = false;
  function intro() {
    var a = introNext;
    introNext = false;
    return a;
  }
  function show(back) {
    var top = stack[stack.length - 1];
    root.innerHTML = '';
    root.classList.toggle('back', !!back);
    introNext = !back;
    top.build(root);
  }
  function open(scr) {
    ensureRoot();
    stack.push(scr);
    show();
  }
  function close() {
    var s = stack.pop();
    if (s) {
      s.dead = true;
      if (s.dispose) s.dispose();
    }
    if (stack.length) show(true);
    else teardown();
  }
  function teardown() {
    if (root && !outT) {
      var r = root;
      r.classList.add('out');
      outT = setTimeout(function () {
        outT = null;
        r.remove();
        if (root === r) root = null;
      }, 200);
    }
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  }
  function closeAll() {
    while (stack.length) {
      var s = stack.pop();
      s.dead = true;
      if (s.dispose) s.dispose();
    }
    teardown();
  }
  // Input fields: keyboard input stays in the field, we report Enter/Esc/arrow down ourselves
  function bindInput(inp, h) {
    inp.addEventListener('keydown', function (e) {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        h('enter');
      } else if (e.key === 'Escape') {
        e.preventDefault();
        h('esc');
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        h('down');
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        h('up');
      }
    });
  }

  // ================= Options (Y) =================
  function optionsScreen() {
    var g = curGame(),
      foc = 0,
      conf = '',
      items = [],
      scr = {};
    // "Run as administrator" (only own games with an .exe, e.g. from the Altstore); state comes from the main process
    var adm = null,
      admBusy = false,
      canAdmin = !!(g && g.custom && /\.exe$/i.test(g.exe || ''));
    if (canAdmin)
      invoke('game_admin_state', { id: g.id }).then(function (r) {
        if (r && !r.error && r.supported) {
          adm = r;
          if (!scr.dead && document.getElementById('mgl')) {
            mk();
            scr.update();
          }
        }
      });
    // Installed through the Altstore? Then Iris can uninstall it too (repack.js)
    var rp = false,
      rcmp = false;
    if (canAdmin)
      invoke('repack_game_state', { id: g.id }).then(function (r) {
        if (r && r.installed) {
          rp = true;
          rcmp = !!r.recomp;
          if (!scr.dead && document.getElementById('mgl')) {
            mk();
            scr.update();
          }
        }
      });
    // Entries of the modules (Iris.mods 'gameOptions', Steam: install, download control, uninstall)
    function modItems() {
      return [].concat.apply([], Iris.mods.collect('gameOptions', g));
    }
    function mk() {
      items = [];
      if (g && g.own) {
        items.push.apply(items, modItems());
      } else if (g) {
        items.push({ k: 'edit', l: 'Edit game', s: 'Name, cover and banner' });
        items.push.apply(items, modItems());
        if (canAdmin && adm)
          items.push({
            k: 'admin',
            l: 'Run as administrator: ' + (adm.on ? 'On' : 'Off'),
            s: adm.builtIn
              ? 'This game always asks for admin rights'
              : adm.on
                ? 'Windows asks for admin rights at every start'
                : 'Turn on if the game does not work without it'
          });
        if (rp)
          items.push({
            k: 'rpuninstall',
            l: 'Uninstall game',
            s: rcmp
              ? 'Deletes the game folder, including saves stored there'
              : 'Deletes the game files from this PC (FitGirl games ask for admin rights)',
            danger: true,
            confirm: true
          });
        if (!g.installing && !g.removing)
          items.push({
            k: 'remove',
            l: g.custom ? 'Remove from Iris' : 'Hide from Iris',
            s: g.custom ? 'The program itself stays installed' : 'You can restore it in Settings',
            danger: true,
            confirm: true
          });
      }
      items.push({ k: 'add', l: 'Add games…', s: 'Search installed programs' });
      if (Iris.app.view === 'library') {
        if (Iris.library.ltab !== 'own') {
          items.push({ k: 'sort', l: 'Sort order', s: SORTS[Iris.library.lsort] });
          items.push({ k: 'filter', l: 'Show games from…', s: Iris.library.lstore || 'All stores' });
        }
        var ni = Iris.mods.any('notInstalled'); // tab Not installed of a module (Steam)
        if (Iris.library.ltab === 'own') items.push({ k: 'own', l: 'Back to your library', s: 'Games on this PC' });
        else if (ni) items.push({ k: 'own', l: ni.l, s: ni.s });
      }
    }
    scr.build = function (r) {
      mk();
      r.innerHTML =
        '<div class="mg-box" style="width:820px"><div class="mg-t">OPTIONS</div><div class="mg-sub">' +
        (g ? esc(g.t) : 'Library') +
        '</div><div id="mgl"></div>' +
        foot([
          ['A', 'Select'],
          ['B', 'Back']
        ]) +
        '</div>';
      scr.update();
    };
    scr.update = function () {
      var mgl = document.getElementById('mgl');
      mgl.classList.toggle('anim-in', intro());
      irisMorph(
        mgl,
        items
          .map(function (o, i) {
            var asking = conf === o.k;
            var label = asking ? 'Press A again to confirm' : o.l;
            return (
              '<button class="mg-o' +
              (o.danger ? ' danger' : '') +
              (i === foc ? ' foc' : '') +
              '" data-i="' +
              i +
              '"><span>' +
              esc(label) +
              '</span><small>' +
              esc(o.k === 'sort' ? SORTS[Iris.library.lsort] : asking ? '' : o.s || '') +
              '</small></button>'
            );
          })
          .join('')
      );
    };
    scr.click = function (e) {
      var b = e.target.closest('.mg-o');
      if (b) {
        foc = +b.dataset.i;
        scr.update();
        Iris.app.act('a');
      }
    };
    scr.act = function (a) {
      if (a === 'up') {
        foc = Math.max(0, foc - 1);
        conf = '';
      } else if (a === 'down') {
        foc = Math.min(items.length - 1, foc + 1);
        conf = '';
      } else if (a === 'b' || a === 'y') {
        close();
        return;
      } else if (a === 'a') {
        var o = items[foc];
        if (o.k === 'edit') {
          close();
          open(editScreen(g));
          return;
        }
        if (o.k === 'add') {
          close();
          open(scanScreen());
          return;
        }
        if (o.k === 'filter') {
          close();
          libStoreMenu();
          return;
        }
        if (o.k === 'own') {
          close();
          Iris.library.lzone = 'grid';
          setTab(Iris.library.ltab === 'own' ? 'all' : 'own');
          return;
        }
        if (o.k === 'sort') {
          Iris.library.lsort = (Iris.library.lsort + 1) % SORTS.length;
          Iris.library.lsel = 0;
          Iris.library.lr0 = 0;
          buildLib();
        }
        if (o.k === 'admin') {
          if (adm.builtIn) {
            toast('This game always asks for admin rights (built into the game)');
            return;
          }
          if (admBusy) return;
          admBusy = true;
          invoke('game_admin', { id: g.id, on: !adm.on }).then(function (r) {
            admBusy = false;
            if (r && r.error) {
              toast(r.error);
              return;
            }
            adm = r;
            toast(r.on ? g.t + ' now starts as administrator' : g.t + ' starts without admin rights');
            if (!scr.dead && document.getElementById('mgl')) {
              mk();
              scr.update();
            }
          });
          return;
        }
        if (o.confirm && conf !== o.k) {
          conf = o.k;
          scr.update();
          return;
        } // dangerous: press A once more first
        if (o.mod) {
          Iris.mods.any('gameOptionRun', o, g, { close: close, closeAll: closeAll, refresh: refresh });
          return;
        }
        if (o.k === 'rpuninstall') {
          invoke('repack_uninstall_game', { id: g.id }).then(function (r) {
            if (r && r.error) {
              toast(r.error);
              return;
            }
            if (r && r.removed) {
              // Recomp: already deleted, take it out of the view right away
              var i = G.indexOf(g);
              if (i > -1) G.splice(i, 1);
              closeAll();
              refresh();
              toast(g.t + ' was uninstalled');
              if (window.irisRecomps) irisRecomps.load();
              return;
            }
            toast('Uninstalling ' + g.t + '…');
            closeAll();
          });
          return;
        }
        if (o.k === 'remove') {
          invoke('remove_game', { id: g.id }).then(function (r) {
            if (r && r.error) {
              toast(r.error);
              return;
            }
            var i = G.indexOf(g);
            if (i > -1) G.splice(i, 1);
            closeAll();
            refresh();
            toast(r.how === 'removed' ? g.t + ' removed' : g.t + ' hidden · restore in Settings');
          });
          return;
        }
      }
      scr.update();
    };
    return scr;
  }

  // ================= Search programs =================
  function addGames(items) {
    return invoke('add_games', {
      items: items.map(function (c) {
        return { name: c.name, exe: c.exe, args: c.args || [], dir: c.dir || '' };
      })
    }).then(function (r) {
      if (!r || r.error) {
        toast((r && r.error) || 'Could not add');
        return [];
      }
      var fresh = (r.added || []).map(function (x) {
        var g = window.irisToGame(x);
        G.push(g);
        return g;
      });
      if (fresh.length && window.irisReloadArt) window.irisReloadArt();
      return fresh;
    });
  }
  var lastAdded = [];
  function showAdded() {
    if (!lastAdded.length || stack.length) return; // only when all windows are closed
    var ids = lastAdded;
    lastAdded = [];
    go('library');
    var L = lib(),
      i = -1;
    for (var n = 0; n < L.length; n++) if (L[n].id === ids[ids.length - 1].id) i = n;
    if (i > -1) {
      Iris.library.lsel = i;
      Iris.library.lr0 = Math.floor(i / COLS);
      buildLib();
    }
    toast(ids.length === 1 ? ids[0].t + ' added' : ids.length + ' games added');
  }

  function manualAdd() {
    return invoke('pick_exe').then(function (r) {
      if (!r || r.error) {
        if (r && r.error) toast(r.error);
        return null;
      }
      if (r.canceled || !r.item) return null;
      return addGames([r.item]).then(function (f) {
        if (!f.length) {
          toast('Already in your library');
          return null;
        }
        lastAdded.push(f[0]);
        return f[0];
      });
    });
  }

  function scanScreen() {
    var S = { items: null, err: '', mode: 0, q: '', sel: 0, picked: {}, busy: false };
    var scr = {},
      el = {};
    function vis() {
      var q = S.q.toLowerCase();
      return (S.items || []).filter(function (c) {
        return (S.mode === 1 || c.likely) && (!q || c.name.toLowerCase().indexOf(q) > -1 || c.exe.toLowerCase().indexOf(q) > -1);
      });
    }
    function nPicked() {
      return Object.keys(S.picked).length;
    }
    scr.build = function (r) {
      r.innerHTML =
        '<div class="mg-box" style="width:1500px"><div class="mg-head"><div><div class="mg-t">ADD GAMES</div><div class="mg-sub" style="font-size:30px">Installed programs</div></div>' +
        '<input class="mg-search" id="mgq" placeholder="Search (press /)" autocomplete="off" aria-label="Search programs"></div>' +
        '<div class="mg-tabs" id="mgtabs"></div><div class="mg-list" id="mgl" style="height:620px"></div><div id="mgf"></div></div>';
      el.q = document.getElementById('mgq');
      el.tabs = document.getElementById('mgtabs');
      el.list = document.getElementById('mgl');
      el.foot = document.getElementById('mgf');
      el.q.value = S.q;
      bindInput(el.q, function (e) {
        if (e === 'enter' || e === 'esc' || e === 'down') el.q.blur();
      });
      el.q.addEventListener('input', function () {
        S.q = el.q.value.trim();
        S.sel = 0;
        paint();
      });
      if (S.items === null) load();
      paint();
    };
    function load() {
      invoke('scan_programs').then(function (r) {
        if (scr.dead) return;
        S.items = (r && r.items) || [];
        S.err = (r && r.error) || '';
        if (
          !S.items.some(function (c) {
            return c.likely;
          })
        )
          S.mode = 1;
        paint();
      });
    }
    function paint() {
      if (!el.list || !document.body.contains(el.list)) return;
      var v = vis(),
        total = (S.items || []).length,
        likely = (S.items || []).filter(function (c) {
          return c.likely;
        }).length;
      el.tabs.innerHTML =
        '<span class="mg-tab' +
        (S.mode === 0 ? ' on' : '') +
        '" data-m="0">Likely games · ' +
        likely +
        '</span><span class="mg-tab' +
        (S.mode === 1 ? ' on' : '') +
        '" data-m="1">All programs · ' +
        total +
        '</span>';
      if (S.items === null) {
        el.list.innerHTML =
          '<div class="mg-wait"><svg class="ilogo" viewBox="-52 -52 104 104">' +
          Iris.logo.inner() +
          '</svg>Searching installed programs…</div>';
        el.foot.innerHTML = foot([['B', 'Back']]);
        return;
      }
      var rows =
        '<div class="mg-row" data-i="0"><span class="mg-plus">+</span><div class="mg-main"><b>Choose a file yourself…</b><small>Pick the .exe of a game that isn’t listed</small></div></div>';
      rows += v
        .map(function (c, i) {
          var ico = c.icon ? '<img alt="" src="' + esc(c.icon) + '">' : esc((c.name.trim()[0] || '?').toUpperCase());
          return (
            '<div class="mg-row' +
            (S.picked[c.key] ? ' on' : '') +
            '" data-i="' +
            (i + 1) +
            '"><i class="mg-chk"></i><span class="mg-ico" style="background:hsl(' +
            hue(c.name) +
            ' 55% 45%)">' +
            ico +
            '</span><div class="mg-main"><b>' +
            esc(c.name) +
            '</b><small>' +
            esc(c.exe) +
            '</small></div><span class="mg-chip">' +
            esc(c.source || '') +
            '</span></div>'
          );
        })
        .join('');
      el.list.classList.toggle('anim-in', v.length > 0 && intro());
      if (!v.length)
        rows +=
          '<div class="mg-wait" style="padding:30px 0">' +
          (S.err
            ? esc(S.err)
            : S.q
              ? 'Nothing matches “' + esc(S.q) + '”.'
              : S.mode === 0
                ? 'No likely games found. Press Y to see all programs.'
                : 'Nothing new found.') +
          '</div>';
      irisMorph(el.list, rows);
      S.sel = clamp(S.sel, 0, v.length);
      var n = nPicked();
      el.foot.innerHTML = foot(
        [
          ['A', 'Select'],
          ['X', n ? 'Add ' + n : 'Add'],
          ['Y', S.mode === 0 ? 'Show all' : 'Likely only'],
          ['B', 'Back']
        ],
        'LB / RB switch tab · / search'
      );
      scr.update();
    }
    scr.update = function () {
      if (!el.list) return;
      var rows = el.list.children;
      for (var i = 0; i < rows.length; i++) {
        if (!rows[i].classList.contains('mg-row')) continue;
        rows[i].classList.toggle('foc', +rows[i].dataset.i === S.sel);
      }
      var r = el.list.querySelector('.mg-row.foc');
      if (r) {
        var top = r.offsetTop,
          h = r.offsetHeight,
          vh = el.list.clientHeight;
        if (top < el.list.scrollTop) el.list.scrollTop = top;
        else if (top + h > el.list.scrollTop + vh) el.list.scrollTop = top + h - vh;
      }
    };
    function toggle(c) {
      if (S.picked[c.key]) delete S.picked[c.key];
      else S.picked[c.key] = c;
    }
    function commit() {
      if (S.busy) return;
      var v = vis(),
        list = Object.keys(S.picked).map(function (x) {
          return S.picked[x];
        });
      if (!list.length && S.sel > 0 && v[S.sel - 1]) list = [v[S.sel - 1]];
      if (!list.length) {
        toast('Select games with A first');
        return;
      }
      S.busy = true;
      addGames(list).then(function (fresh) {
        S.busy = false;
        if (scr.dead) return;
        fresh.forEach(function (g) {
          lastAdded.push(g);
        });
        var gone = {};
        list.forEach(function (c) {
          gone[c.key] = 1;
        });
        S.items = S.items.filter(function (c) {
          return !gone[c.key];
        });
        S.picked = {};
        paint();
        if (fresh.length) toast(fresh.length === 1 ? fresh[0].t + ' added' : fresh.length + ' games added');
      });
    }
    scr.click = function (e) {
      var t = e.target.closest('.mg-tab');
      if (t) {
        S.mode = +t.dataset.m;
        S.sel = 0;
        paint();
        return;
      }
      var r = e.target.closest('.mg-row');
      if (!r) return;
      var i = +r.dataset.i;
      if (S.sel === i) Iris.app.act('a');
      else {
        S.sel = i;
        scr.update();
      }
    };
    scr.dispose = function () {
      setTimeout(showAdded, 0);
    };
    scr.focusSearch = function () {
      if (el.q) el.q.focus();
    };
    scr.act = function (a) {
      if (S.items === null) {
        if (a === 'b') close();
        return;
      }
      var v = vis();
      if (a === 'up') S.sel = Math.max(0, S.sel - 1);
      else if (a === 'down') S.sel = Math.min(v.length, S.sel + 1);
      else if (a === 'lb' || a === 'rb') {
        var m = a === 'lb' ? 0 : 1;
        if (m !== S.mode) {
          S.mode = m;
          S.sel = 0;
          paint();
        }
        return;
      } else if (a === 'y') {
        S.mode = 1 - S.mode;
        S.sel = 0;
        paint();
        return;
      } else if (a === 'x') {
        commit();
        return;
      } else if (a === 'b') {
        close();
        return;
      } else if (a === 'a') {
        if (S.sel === 0) {
          manualAdd().then(function (g) {
            if (g && !scr.dead) open(editScreen(g));
          });
          return;
        }
        var c = v[S.sel - 1];
        if (c) {
          toggle(c);
          paint();
        }
        return;
      }
      scr.update();
    };
    return scr;
  }

  // ================= Edit game =================
  function editScreen(g) {
    g.fit = g.fit || {};
    var foc = 0,
      editing = false,
      scr = {},
      rows = [],
      inp = null;
    function fitSummary(kd) {
      var f = fitOf(g, kd),
        d = FIT0[kd];
      return f.z === d.z && f.x === d.x && f.y === d.y
        ? 'Default'
        : f.z.toFixed(2) + '× · ' + Math.round(f.x) + '% / ' + Math.round(f.y) + '%';
    }
    function mk() {
      rows = [
        { k: 'name', l: 'Name', v: g.t },
        { k: 'grid', l: 'Cover', v: g.grid ? 'Change…' : 'Choose…' },
        { k: 'gridfit', l: 'Cover framing', v: g.grid ? fitSummary('grid') : 'Choose a cover first', dis: !g.grid },
        { k: 'hero', l: 'Banner', v: g.hero ? 'Change…' : 'Choose…' },
        { k: 'herofit', l: 'Banner framing', v: g.hero ? fitSummary('hero') : 'Choose a banner first', dis: !g.hero },
        { k: 'src', l: 'Artwork source', v: 'Pick the matching SteamGridDB game…' },
        { k: 'reset', l: 'Reset artwork', v: 'Back to automatic' },
        { k: 'done', l: 'Done', v: '' }
      ];
    }
    scr.build = function (r) {
      r.innerHTML =
        '<div class="mg-box" style="width:1500px"><div class="mg-t">EDIT GAME</div><div class="mg-sub">' +
        esc(g.t) +
        '</div>' +
        '<div class="ed"><div class="ed-l" id="edl"></div><div class="ed-r" id="edr"></div></div>' +
        foot(
          [
            ['A', 'Edit'],
            ['B', 'Done']
          ],
          g.custom ? 'Changes are saved automatically' : 'Changes are saved automatically · original name: ' + esc(g.origName)
        ) +
        '</div>';
      scr.update();
    };
    function previews() {
      if (stack[stack.length - 1] !== scr || !document.getElementById('edl')) return; // another window is on top
      document.querySelector('.mg-sub').textContent = g.t;
      irisMorph(
        document.getElementById('edl'), // every 1.5 s: only take over changes, otherwise the previews flicker
        '<div><div class="ed-cap" style="margin:0 0 8px">Banner on the Home screen</div>' +
          heroHTML(g, fitOf(g, 'hero'), 620) +
          '</div>' +
          '<div class="ed-cards"><div>' +
          cardHTML(g, fitOf(g, 'grid'), HOME_CARD[0] * 0.8, HOME_CARD[1] * 0.8) +
          '<div class="ed-cap">Home</div></div>' +
          '<div>' +
          cardHTML(g, fitOf(g, 'grid'), LIB_CARD[0], LIB_CARD[1]) +
          '<div class="ed-cap">Library</div></div></div>'
      );
    }
    function menu() {
      mk();
      var edr = document.getElementById('edr');
      edr.classList.toggle('anim-in', intro());
      irisMorph(
        edr,
        rows
          .map(function (r, i) {
            var val =
              r.k === 'name' && editing
                ? '<input class="mg-in" id="mgname" maxlength="120" aria-label="Game name">'
                : '<small>' + esc(r.v) + '</small>';
            return (
              '<button class="mg-o' +
              (i === foc ? ' foc' : '') +
              (r.dis ? ' dis' : '') +
              '" data-i="' +
              i +
              '"><span>' +
              esc(r.l) +
              '</span>' +
              val +
              '</button>'
            );
          })
          .join('')
      );
      if (editing) {
        inp = document.getElementById('mgname');
        inp.value = g.t;
        bindInput(inp, function (e) {
          if (e === 'enter') endEdit(true);
          else if (e === 'esc') endEdit(false);
        });
        inp.focus();
        inp.select();
      }
    }
    scr.update = function () {
      if (stack[stack.length - 1] !== scr || !document.getElementById('edr')) return;
      previews();
      if (!(editing && document.getElementById('mgname'))) menu();
    };
    function endEdit(ok) {
      if (!editing) return;
      var v = inp ? inp.value.trim() : '';
      editing = false;
      if (ok) {
        g.t = v || g.origName;
        persist(g);
        refresh();
      }
      if (inp) inp.blur();
      scr.update();
    }
    scr.click = function (e) {
      var b = e.target.closest('.mg-o');
      if (!b || editing) return;
      foc = +b.dataset.i;
      scr.update();
      Iris.app.act('a');
    };
    scr.dispose = function () {
      persist(g, true);
      refresh();
      setTimeout(showAdded, 0);
    };
    scr.act = function (a) {
      if (editing) {
        if (a === 'b') endEdit(false);
        else if (a === 'a') endEdit(true);
        return;
      }
      var r = rows[foc];
      if (a === 'up') foc = Math.max(0, foc - 1);
      else if (a === 'down') foc = Math.min(rows.length - 1, foc + 1);
      else if (a === 'b') {
        close();
        return;
      } else if (a === 'a') {
        if (r.k === 'name') {
          editing = true;
          scr.update();
          return;
        }
        if (r.k === 'grid' || r.k === 'hero') {
          open(pickerScreen(g, r.k));
          return;
        }
        if (r.k === 'gridfit' || r.k === 'herofit') {
          if (r.dis) toast(r.v);
          else open(fitScreen(g, r.k === 'gridfit' ? 'grid' : 'hero'));
          return;
        }
        if (r.k === 'src') {
          open(sourcesScreen(g));
          return;
        }
        if (r.k === 'done') {
          close();
          return;
        }
        if (r.k === 'reset') {
          invoke('art_reset', { id: g.id }).then(function () {
            g.grid = null;
            g.hero = null;
            g.fit = {};
            persist(g, true);
            refresh();
            if (!sgKeyNow()) toast('Artwork removed · add your SteamGridDB key in Settings to fetch it again');
            else {
              toast('Fetching default artwork…');
              if (window.irisReloadArt) window.irisReloadArt();
            }
            if (!scr.dead) scr.update();
          });
          return;
        }
      }
      scr.update();
    };
    // When images load in the background, refresh the preview
    var iv = setInterval(function () {
      if (scr.dead) clearInterval(iv);
      else if (!editing) previews();
    }, 1500);
    return scr;
  }

  // ================= Image crop =================
  var heldRep = null;
  function startRepeat(a, fn) {
    stopRepeat();
    var t0 = performance.now(),
      last = t0;
    var held = function (p) {
      var b = p.buttons,
        ax = p.axes;
      return a === 'left'
        ? (b[14] && b[14].pressed) || ax[0] < -0.6
        : a === 'right'
          ? (b[15] && b[15].pressed) || ax[0] > 0.6
          : a === 'up'
            ? (b[12] && b[12].pressed) || ax[1] < -0.6
            : a === 'down'
              ? (b[13] && b[13].pressed) || ax[1] > 0.6
              : a === 'lb'
                ? b[4] && b[4].pressed
                : b[5] && b[5].pressed;
    };
    var rep = { stop: false };
    heldRep = rep;
    (function loop(now) {
      if (rep.stop) return;
      var p = Iris.input.firstPad ? firstPad() : (navigator.getGamepads ? navigator.getGamepads() : [])[0];
      if (!p || !held(p)) {
        rep.stop = true;
        return;
      }
      if (now - t0 > 320 && now - last > 45) {
        last = now;
        fn(a);
      }
      requestAnimationFrame(loop);
    })(t0);
  }
  function stopRepeat() {
    if (heldRep) heldRep.stop = true;
    heldRep = null;
  }

  function fitScreen(g, kind) {
    var f = Object.assign({}, fitOf(g, kind));
    var isHero = kind === 'hero';
    // size of the picture in the big frame (banner: without the screen area left of it, see heroHTML)
    var W = isHero ? 1000 : 330,
      H = isHero ? 538 : 406;
    var nat = null,
      scr = {},
      drag = null;
    var im = new Image();
    im.onload = function () {
      nat = { w: im.naturalWidth, h: im.naturalHeight };
    };
    im.src = isHero ? g.hero : g.grid;

    function slack() {
      if (!nat) return null;
      var s = Math.max(W / nat.w, H / nat.h);
      return { x: W - f.z * nat.w * s, y: H - f.z * nat.h * s }; // negative = image is larger than the frame
    }
    function store() {
      g.fit = g.fit || {};
      g.fit[kind] = { z: f.z, x: f.x, y: f.y };
      persist(g);
    }
    function move(dx, dy) {
      // dx/dy: offset of the image in preview pixels
      var s = slack();
      if (!s) return;
      if (Math.abs(s.x) > 1) f.x = clamp(f.x + (dx / s.x) * 100, 0, 100);
      if (Math.abs(s.y) > 1) f.y = clamp(f.y + (dy / s.y) * 100, 0, 100);
    }
    function zoom(d) {
      f.z = clamp(Math.round((f.z + d) * 100) / 100, 1, 3);
    }
    function look() {
      var big = document.getElementById('fitbig');
      var node = isHero ? big.querySelector('.hpi') : big;
      if (node) {
        node.style.setProperty('--gz', f.z);
        node.style.setProperty('--gx', f.x + '%');
        node.style.setProperty('--gy', f.y + '%');
      }
      document.getElementById('fitval').textContent = f.z.toFixed(2) + '×  ·  ' + Math.round(f.x) + '%  /  ' + Math.round(f.y) + '%';
      var side = document.getElementById('fitside');
      if (side && !isHero) {
        irisMorph(
          side,
          '<div class="row2"><div>' +
            cardHTML(g, f, HOME_CARD[0], HOME_CARD[1]) +
            '<div class="ed-cap">Home</div></div><div>' +
            cardHTML(g, f, LIB_CARD[0], LIB_CARD[1]) +
            '<div class="ed-cap">Library</div></div></div>'
        );
      }
    }
    scr.build = function (r) {
      var big = isHero
        ? heroHTML(g, f, Math.round((W * 1920) / HERO[0])).replace('class="hpv"', 'class="hpv fit-big" id="fitbig"')
        : cardHTML(g, f, W, H).replace('class="card art-on mg-pv"', 'class="card art-on mg-pv fit-big" id="fitbig"');
      r.innerHTML =
        '<div class="mg-box" style="width:' +
        (isHero ? 1860 : 1250) +
        'px"><div class="mg-t">' +
        (isHero ? 'BANNER FRAMING' : 'COVER FRAMING') +
        '</div><div class="mg-sub">' +
        esc(g.t) +
        '</div>' +
        '<div class="fit-wrap">' +
        big +
        '<div class="fit-side"><div><div class="ed-cap" style="margin:0 0 6px">Zoom · position</div><div class="fit-val" id="fitval"></div></div><div id="fitside"></div>' +
        (isHero
          ? '<div style="max-width:300px">The banner fades out on the left and at the bottom, so the title stays readable.</div>'
          : '') +
        (isHero
          ? ''
          : '<div style="max-width:420px">If the picture doesn’t move sideways, zoom in first: there’s no spare room until it is bigger than the frame.</div>') +
        '</div></div>' +
        foot(
          [
            ['D-pad', 'Move'],
            ['LB', 'Zoom out'],
            ['RB', 'Zoom in'],
            ['X', 'Reset'],
            ['A', 'Done']
          ],
          'Drag to move · wheel to zoom'
        ) +
        '</div>';
      var node = document.getElementById('fitbig');
      node.addEventListener('pointerdown', function (e) {
        if (!nat) return;
        drag = { x: e.clientX, y: e.clientY, fx: f.x, fy: f.y };
        node.setPointerCapture(e.pointerId);
      });
      node.addEventListener('pointermove', function (e) {
        if (!drag) return;
        var s = slack(),
          kk = k();
        if (Math.abs(s.x) > 1) f.x = clamp(drag.fx + ((e.clientX - drag.x) / kk / s.x) * 100, 0, 100);
        if (Math.abs(s.y) > 1) f.y = clamp(drag.fy + ((e.clientY - drag.y) / kk / s.y) * 100, 0, 100);
        look();
      });
      var end = function () {
        if (drag) {
          drag = null;
          store();
        }
      };
      node.addEventListener('pointerup', end);
      node.addEventListener('pointercancel', end);
      node.addEventListener(
        'wheel',
        function (e) {
          e.preventDefault();
          zoom(e.deltaY < 0 ? 0.05 : -0.05);
          look();
          store();
        },
        { passive: false }
      );
      look();
    };
    scr.update = look;
    scr.dispose = function () {
      stopRepeat();
      persist(g, true);
      refresh();
    };
    function step(a) {
      var px = 10;
      if (a === 'left') move(-px, 0);
      else if (a === 'right') move(px, 0);
      else if (a === 'up') move(0, -px);
      else if (a === 'down') move(0, px);
      else if (a === 'lb') zoom(-0.05);
      else if (a === 'rb') zoom(0.05);
      look();
      store();
    }
    scr.act = function (a) {
      if (a === 'a' || a === 'b') {
        close();
        return;
      }
      if (a === 'x') {
        f = Object.assign({}, FIT0[kind]);
        look();
        store();
        return;
      }
      if (['left', 'right', 'up', 'down', 'lb', 'rb'].indexOf(a) > -1) {
        step(a);
        startRepeat(a, step);
      }
    };
    return scr;
  }

  // ================= Choose cover / banner =================
  function pickerScreen(g, kind) {
    var isHero = kind === 'hero';
    var COLS = isHero ? 3 : 7,
      TW = isHero ? 450 : 183,
      TH = isHero ? 145 : 275;
    var P = {
      items: [],
      page: 0,
      more: true,
      loading: false,
      err: '',
      strict: true,
      relaxed: false,
      source: '',
      noMatch: false,
      foc: 0,
      gen: 0,
      busy: false
    };
    var noKey = !sgKeyNow();
    var scr = {},
      el = {};
    function cur() {
      return isHero ? g.hero : g.grid;
    }

    function load(reset) {
      if (noKey) return;
      if (reset) {
        P.items = [];
        P.page = 0;
        P.more = true;
        P.err = '';
        P.relaxed = false;
        P.noMatch = false;
        P.loading = false;
        P.foc = 0;
        P.rendered = 0;
        if (el.grid) {
          el.grid.innerHTML = '';
          paintTiles();
        }
      }
      if (P.loading || !P.more) return;
      P.loading = true;
      var gen = ++P.gen,
        page = P.page;
      paintMeta();
      invoke('art_options', { key: sgKeyNow(), id: g.id, name: g.t, kind: kind, page: page, strict: P.strict && !P.relaxed }).then(
        function (r) {
          if (scr.dead || gen !== P.gen) return;
          P.loading = false;
          if (!r || r.error) {
            P.err = (r && r.error) || 'Request failed';
            P.more = false;
            paintMeta();
            return;
          }
          if (page === 0) {
            P.source = r.source || '';
            P.relaxed = !!r.relaxed;
            P.noMatch = !!r.noMatch;
          }
          var have = {};
          P.items.forEach(function (i) {
            have[i.id] = 1;
          });
          var fresh = (r.items || []).filter(function (i) {
            return !have[i.id];
          });
          if (!fresh.length) P.more = false;
          else {
            P.items = P.items.concat(fresh);
            P.page++;
          }
          paintTiles();
          paintMeta();
        }
      );
    }
    function tileHTML(i) {
      if (i === 0) return '<div class="pk-t" data-i="0" style="height:' + TH + 'px"><div><i>📁</i>Choose a<br>file…</div></div>';
      var it = P.items[i - 1];
      return (
        '<div class="pk-t" data-i="' +
        i +
        '" style="height:' +
        TH +
        'px"><img loading="lazy" decoding="async" alt="" src="' +
        esc(it.thumb) +
        '"></div>'
      );
    }
    function paintTiles() {
      if (!el.grid) return;
      var n = P.items.length + 1,
        from = P.rendered || 0;
      if (from === 0) el.grid.innerHTML = '';
      var html = '';
      for (var i = from; i < n; i++) html += tileHTML(i);
      el.grid.insertAdjacentHTML('beforeend', html);
      P.rendered = n;
      scr.update();
    }
    function paintMeta() {
      if (!el.meta) return;
      var m;
      if (noKey) m = 'No SteamGridDB key set. Add it in Settings to browse covers, or choose a file from your computer.';
      else if (P.err) m = esc(P.err);
      else if (P.noMatch) m = 'No match found for “' + esc(g.t) + '”. Press X to pick the right SteamGridDB game.';
      else
        m =
          'Source: <b>' +
          esc(P.source || '…') +
          '</b> · ' +
          (P.loading ? 'loading…' : P.items.length + (P.more ? '+' : '') + ' images') +
          (P.strict ? (P.relaxed ? ' · no exact size, showing all' : ' · matching size only') : ' · all sizes');
      el.meta.innerHTML = m;
    }
    scr.build = function (r) {
      r.innerHTML =
        '<div class="mg-box" style="width:1500px"><div class="mg-t">CHOOSE ' +
        (isHero ? 'BANNER' : 'COVER') +
        '</div><div class="mg-sub">' +
        esc(g.t) +
        '</div>' +
        '<div class="mg-note" id="pkm"></div><div class="pk" id="pkv" style="height:' +
        ((isHero ? 4 * TH + 3 * 18 : 2 * TH + 18) + 28) +
        'px"><div class="pk-grid anim-in" id="pkg" style="grid-template-columns:repeat(' +
        COLS +
        ',' +
        TW +
        'px)"></div></div>' +
        '<div class="pk-info" id="pki"></div>' +
        foot([
          ['A', 'Use this'],
          ['X', 'Source game'],
          ['Y', P.strict ? 'All sizes' : 'Matching size'],
          ['B', 'Back']
        ]) +
        '</div>';
      el.meta = document.getElementById('pkm');
      el.view = document.getElementById('pkv');
      el.grid = document.getElementById('pkg');
      el.info = document.getElementById('pki');
      P.rendered = 0;
      paintTiles();
      paintMeta();
      if (!P.items.length && !P.loading && P.more) load(false);
    };
    scr.update = function () {
      if (!el.grid) return;
      var tiles = el.grid.children,
        curUrl = cur() || '';
      for (var i = 0; i < tiles.length; i++) tiles[i].classList.toggle('foc', i === P.foc);
      var t = tiles[P.foc];
      if (t) {
        var top = t.offsetTop,
          h = t.offsetHeight,
          vh = el.view.clientHeight;
        if (top - 14 < el.view.scrollTop) el.view.scrollTop = top - 14;
        else if (top + h + 14 > el.view.scrollTop + vh) el.view.scrollTop = top + h - vh + 14;
      }
      var it = P.foc > 0 ? P.items[P.foc - 1] : null;
      el.info.textContent = it
        ? it.width +
          '×' +
          it.height +
          (it.style ? ' · ' + it.style : '') +
          (it.author ? ' · by ' + it.author : '') +
          (it.score ? ' · ★ ' + it.score : '')
        : P.foc === 0
          ? 'Use an image file from your computer'
          : '';
      void curUrl;
    };
    function applyArt(art) {
      g[kind] = art[kind];
      if (window.irisArtHue) window.irisArtHue(g, art);
      if (g.fit) delete g.fit[kind]; // new image = new crop
      persist(g, true);
    }
    function choose() {
      if (P.busy) return;
      var done = function (r) {
        P.busy = false;
        var b = document.getElementById('pkb');
        if (b) b.remove();
        if (!r || r.error) {
          toast((r && r.error) || 'Failed');
          return;
        }
        if (r.canceled) return;
        applyArt(r.art);
        toast(isHero ? 'Banner updated' : 'Cover updated');
        close();
      };
      P.busy = true;
      var box = root.querySelector('.mg-box');
      if (P.foc === 0) {
        invoke('art_pick_file', { id: g.id, kind: kind }).then(done);
      } else {
        box.insertAdjacentHTML('beforeend', '<div class="pk-busy" id="pkb">Downloading…</div>');
        invoke('art_apply', { id: g.id, kind: kind, url: P.items[P.foc - 1].url }).then(done);
      }
    }
    scr.click = function (e) {
      var t = e.target.closest('.pk-t');
      if (!t) return;
      var i = +t.dataset.i;
      if (i === P.foc) Iris.app.act('a');
      else {
        P.foc = i;
        scr.update();
      }
    };
    scr.act = function (a) {
      if (P.busy) return;
      var n = P.items.length + 1;
      if (a === 'left') P.foc = Math.max(0, P.foc - 1);
      else if (a === 'right') P.foc = Math.min(n - 1, P.foc + 1);
      else if (a === 'up') {
        if (P.foc - COLS >= 0) P.foc -= COLS;
      } else if (a === 'down') {
        if (P.foc + COLS < n) P.foc += COLS;
        else if (P.foc < n - 1) P.foc = n - 1;
      } else if (a === 'lb') P.foc = Math.max(0, P.foc - COLS * 2);
      else if (a === 'rb') P.foc = Math.min(n - 1, P.foc + COLS * 2);
      else if (a === 'a') {
        choose();
        return;
      } else if (a === 'b') {
        close();
        return;
      } else if (a === 'x') {
        open(
          sourcesScreen(g, function () {
            load(true);
          })
        );
        return;
      } else if (a === 'y') {
        P.strict = !P.strict;
        show();
        load(true);
        return;
      }
      scr.update();
      if (P.more && !P.loading && P.foc >= P.items.length - COLS) load(false); // fetch more images at the end
    };
    scr.dispose = function () {
      P.gen++;
    };
    return scr;
  }

  // ================= Choose SteamGridDB game =================
  function sourcesScreen(g, onPick) {
    var S = { q: g.t, items: null, err: '', sel: 1 },
      scr = {},
      el = {},
      typing = false;
    function search() {
      S.items = null;
      S.err = '';
      paint();
      invoke('art_search', { key: sgKeyNow(), term: S.q }).then(function (r) {
        if (scr.dead) return;
        S.items = (r && r.games) || [];
        S.err = (r && r.error) || (!sgKeyNow() ? 'No SteamGridDB key set. Add it in Settings.' : '');
        S.sel = S.items.length ? 1 : 0;
        paint();
      });
    }
    function focusInput(on) {
      typing = on;
      if (!el.q) return;
      if (on) {
        el.q.focus();
        el.q.select();
      } else el.q.blur();
      scr.update();
    }
    scr.build = function (r) {
      r.innerHTML =
        '<div class="mg-box" style="width:1100px"><div class="mg-t">ARTWORK SOURCE</div><div class="mg-sub" style="font-size:30px">Which game is this on SteamGridDB?</div>' +
        '<div class="mg-row" id="mgsq" data-i="0"><span class="mg-ico" style="background:var(--accent)">⌕</span><input class="mg-in" id="mgq" aria-label="Search SteamGridDB" autocomplete="off"></div>' +
        '<div class="mg-list" id="mgl" style="height:520px"></div>' +
        foot(
          [
            ['A', 'Use this game'],
            ['B', 'Back']
          ],
          'Type a name and press Enter'
        ) +
        '</div>';
      el.q = document.getElementById('mgq');
      el.list = document.getElementById('mgl');
      el.row = document.getElementById('mgsq');
      el.q.value = S.q;
      bindInput(el.q, function (e) {
        S.q = el.q.value.trim();
        if (e === 'enter') {
          if (S.q) search();
        } else if (e === 'down') {
          typing = false;
          el.q.blur();
          S.sel = S.items && S.items.length ? 1 : 0;
          scr.update();
        } else if (e === 'esc') close();
      });
      if (S.items === null) search();
      else paint();
    };
    function paint() {
      if (!el.list || !document.body.contains(el.list)) return;
      if (S.items === null) {
        el.list.innerHTML = '<div class="mg-wait" style="padding:40px 0">Searching…</div>';
        return;
      }
      el.list.classList.toggle('anim-in', S.items.length > 0 && intro());
      irisMorph(
        el.list,
        S.items
          .map(function (c, i) {
            return (
              '<div class="mg-row" data-i="' +
              (i + 1) +
              '"><div class="mg-main"><b>' +
              esc(c.name) +
              '</b><small>' +
              (c.year || 'Year unknown') +
              (c.verified ? ' · verified' : '') +
              '</small></div><span class="mg-chip">ID ' +
              c.id +
              '</span></div>'
            );
          })
          .join('') || '<div class="mg-wait" style="padding:40px 0">' + esc(S.err || 'No games found. Try another name.') + '</div>'
      );
      scr.update();
    }
    scr.update = function () {
      if (!el.list) return;
      el.row.classList.toggle('foc', S.sel === 0);
      var rows = el.list.querySelectorAll('.mg-row');
      for (var i = 0; i < rows.length; i++) rows[i].classList.toggle('foc', i + 1 === S.sel);
      var r = rows[S.sel - 1];
      if (r) {
        var top = r.offsetTop,
          h = r.offsetHeight,
          vh = el.list.clientHeight;
        if (top < el.list.scrollTop) el.list.scrollTop = top;
        else if (top + h > el.list.scrollTop + vh) el.list.scrollTop = top + h - vh;
      }
    };
    scr.click = function (e) {
      var r = e.target.closest('.mg-row');
      if (!r) return;
      var i = +r.dataset.i;
      if (i === 0) {
        S.sel = 0;
        focusInput(true);
      } else if (S.sel === i) Iris.app.act('a');
      else {
        S.sel = i;
        scr.update();
      }
    };
    scr.act = function (a) {
      var n = (S.items || []).length;
      if (a === 'up') {
        S.sel = Math.max(0, S.sel - 1);
      } else if (a === 'down') {
        S.sel = Math.min(n, S.sel + 1);
      } else if (a === 'b') {
        close();
        return;
      } else if (a === 'a') {
        if (S.sel === 0) {
          if (S.q !== el.q.value.trim()) S.q = el.q.value.trim();
          if (S.q) search();
          return;
        }
        var c = S.items[S.sel - 1];
        if (!c) return;
        invoke('art_source', { id: g.id, sgdb: c.id, name: c.name }).then(function (r) {
          if (r && r.error) {
            toast(r.error);
            return;
          }
          toast('Using “' + c.name + '”');
          close();
          if (onPick) onPick();
          else toast('Now choose a cover or banner');
        });
        return;
      }
      scr.update();
    };
    // Selection "search field" = input possible right away
    var baseUpdate = scr.update;
    scr.update = function () {
      baseUpdate();
      if (S.sel === 0 && el.q && !typing && document.activeElement !== el.q) {
        typing = true;
        el.q.focus();
        el.q.select();
      } else if (S.sel !== 0 && el.q && document.activeElement === el.q) {
        el.q.blur();
        typing = false;
      }
    };
    return scr;
  }

  // ================= Integration =================
  // Catch input while a window is open; Y opens the options
  irisInput.layer('manager', 800, function (a) {
    var top = stack[stack.length - 1];
    if (top) {
      if (typeof snd === 'function') snd(a);
      top.act(a);
      return true;
    }
    var free = !Iris.app.lstate && !Iris.sgdb.keyOpen && !document.getElementById('gmenu') && !(Iris.setup.isOpen && Iris.setup.isOpen());
    if (a === 'y' && free && (Iris.app.view === 'home' || Iris.app.view === 'library')) {
      if (typeof snd === 'function') snd('y');
      open(optionsScreen());
      return true;
    }
    return false;
  });

  // For Settings (settings.js): find games, add them, restore hidden ones
  window.irisGames = {
    search: function () {
      open(scanScreen());
    },
    addExe: function () {
      manualAdd().then(function (g) {
        if (g) open(editScreen(g));
      });
    },
    // returns a promise with the number of restored games (0 = nothing done)
    restore: function () {
      return invoke('restore_hidden').then(function (r) {
        if (!r || r.error) {
          toast((r && r.error) || 'Failed');
          return 0;
        }
        if (!r.restored) {
          toast('Nothing is hidden');
          return 0;
        }
        return invoke('scan_games').then(function (listing) {
          var have = {};
          G.forEach(function (x) {
            have[x.id] = 1;
          });
          (listing || []).forEach(function (x) {
            if (!have[x.id]) G.push(window.irisToGame(x));
          });
          if (window.irisReloadArt) window.irisReloadArt();
          toast(r.restored + (r.restored === 1 ? ' game restored' : ' games restored'));
          return r.restored;
        });
      });
    }
  };

  // "/" focuses the search of the top window instead of the library search behind it
  document.addEventListener(
    'keydown',
    function (e) {
      var top = stack[stack.length - 1];
      if (!top) return;
      if (e.key === '/' && e.target.tagName !== 'INPUT') {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (top.focusSearch) top.focusSearch();
      }
    },
    true
  );

  // Provide for further modules (Steam UI)
  window.irisUI = {
    open: open,
    close: close,
    closeAll: closeAll,
    foot: foot,
    bindInput: bindInput,
    intro: intro,
    depth: function () {
      return stack.length;
    }
  };

  // The Guide button closes all windows (Iris is brought to the front anyway)
  listen('guide', function () {
    if (stack.length) closeAll();
  });
  listen('game-exited', function () {
    if (stack.length) closeAll();
  });
})();
