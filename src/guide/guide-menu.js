// Iris – the guide menu of a game: the same in the Iris window (electron-bridge.js) and in the overlay over the game
// (overlay.js). This file holds what all looks share (areas, data, selection, actions) and the first look, "side blade".
// The other looks are guide-deck.js ("command deck") and guide-orbit.js ("orbit dock"); the setting `guideStyle`
// picks one (0 blade, 1 deck, 2 orbit). B goes back to the game.
//
// Areas ("tabs"): Game and Power are here, the others come from the modules with Iris.guide.tab({ … }):
//   id, order, label, icon (SVG paths, 24×24)
//   opened()          the menu was opened
//   show()            the area came on screen      hide()           it left
//   view() → { note?, rows: [row], hints?: [[button, text]] }
//     row: { key, html, group?, hint?, danger?, confirm?, run?(), side?(−1|1) }
//   key(button, row) → true if used                back() → true if used (e.g. out of a list)
//   global(button)    X, LT, RT from any area that did not use them
//   mini() → HTML of the music card                summary() → { label, sub } for the Game area
//   badge() → number on the button of the area
// A tab calls Iris.guide.redraw() when its data changes.
//
// Looks: Iris.guide.layout(number, { cls, html, start(), draw(), act(button), click(event), live(), shows(id), stop() }),
// built with the helpers in Iris.guide.kit.
(function () {
  var { esc } = Iris.util;
  var { irisMorph } = Iris.morph;
  var tabs = [];
  var layouts = [];
  var menu = null; // the open menu

  function icon(paths) {
    return '<svg class="gb-ic" viewBox="0 0 24 24" aria-hidden="true">' + paths + '</svg>';
  }
  var ICON = {
    game: '<path d="M7 8h10a5 5 0 0 1 4 8c-1 1.5-3 1-4-.5L15.5 14h-7L7 15.5c-1 1.5-3 2-4 .5a5 5 0 0 1 4-8zM7 10v3M5.5 11.5h3M16 11h.01M18 12.5h.01"/>',
    power: '<path d="M12 3v9M6.5 6.5a8 8 0 1 0 11 0"/>',
    play: '<path d="M7 4l13 8-13 8z"/>',
    quit: '<path d="M6 6l12 12M18 6L6 18"/>',
    home: '<path d="M4 11l8-7 8 7M6 10v10h12V10"/>'
  };
  // a row with a title and, below it, a small line (both plain text)
  function row(title, sub) {
    return '<span class="gb-n">' + esc(title) + (sub ? '<small>' + esc(sub) + '</small>' : '') + '</span>';
  }

  // ---------- Pages of Iris (menu without a game) ----------
  // { key: 'go-<view>' or 'open-<module>' (window of a module), label, icon (SVG paths), order }
  var links = [
    { key: 'go-home', label: 'Home', order: 1, icon: ICON.home },
    {
      key: 'go-library',
      label: 'Library',
      order: 2,
      icon: '<rect x="4" y="4" width="6.5" height="16" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="16" rx="1.5"/>'
    },
    { key: 'go-store', label: 'Stores', order: 3, icon: '<path d="M5 9h14l-1 11H6z"/><path d="M9 9V7a3 3 0 0 1 6 0v2"/>' },
    {
      key: 'go-media',
      label: 'Spotify',
      order: 4,
      icon: '<path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/>'
    },
    {
      key: 'go-browser',
      label: 'Browser',
      order: 5,
      icon: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c3 3 3 14 0 17M12 3.5c-3 3-3 14 0 17"/>'
    },
    {
      key: 'go-settings',
      label: 'Settings',
      order: 9,
      icon: '<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1"/>'
    }
  ];
  function linkRows() {
    return links
      .slice()
      .sort(function (a, b) {
        return a.order - b.order;
      })
      .map(function (l) {
        return {
          key: l.key,
          html: icon(l.icon) + row(l.label),
          hint: 'Open',
          run: function () {
            menu.opts.act(l.key);
          }
        };
      });
  }
  // the pages as an area of their own (orbit dock)
  var navTab = {
    id: 'nav',
    order: 0,
    label: 'Go to',
    icon: ICON.home,
    view: function () {
      return { rows: linkRows() };
    }
  };

  // ---------- Own areas ----------
  var gameTab = {
    id: 'game',
    order: 0,
    // without a game this area holds the pages of Iris
    get label() {
      return menu && !menu.opts.playing ? 'Go to' : 'Game';
    },
    get icon() {
      return menu && !menu.opts.playing ? ICON.home : ICON.game;
    },
    view: function () {
      var rows = !menu.opts.playing
        ? linkRows()
        : [
            {
              key: 'home',
              html: icon(ICON.home) + row('Back to Iris', 'The game keeps running'),
              hint: 'Open Iris',
              run: function () {
                menu.opts.act('home');
              }
            }
          ];
      // what the other areas have to tell, with a shortcut into them
      tabs.forEach(function (t) {
        var s = call(t, 'summary');
        if (s)
          rows.push({
            key: 'to-' + t.id,
            html: icon(t.icon) + row(s.label, s.sub),
            hint: 'Open ' + t.label,
            run: function () {
              blade.select(t.id);
            }
          });
      });
      return { rows: rows };
    }
  };
  var powerTab = {
    id: 'power',
    order: 90,
    label: 'Power',
    icon: ICON.power,
    view: function () {
      function r(k, title, confirm) {
        return {
          key: k,
          html: row(title, ''),
          danger: true,
          confirm: confirm,
          run: function () {
            menu.opts.act(k);
          }
        };
      }
      // quitting or restarting Iris is harmless; restarting or shutting down the PC asks again
      return {
        rows: [
          r('exit', 'Close Iris'),
          r('relaunch', 'Restart Iris'),
          r('restart', 'Restart PC', true),
          r('shutdown', 'Shut down PC', true)
        ]
      };
    }
  };

  // ---------- Shared by all looks ----------
  function all() {
    return [gameTab, powerTab].concat(tabs).sort(function (a, b) {
      return a.order - b.order;
    });
  }
  function byId(id) {
    return all().filter(function (t) {
      return t.id === id;
    })[0];
  }
  function call(t, fn) {
    var args = [].slice.call(arguments, 2);
    try {
      return t && t[fn] ? t[fn].apply(t, args) : null;
    } catch (e) {
      console.error('[guide ' + t.id + '] ' + fn, e);
      return null;
    }
  }
  function q(selector) {
    return menu.el.querySelector(selector);
  }
  // selection of an area
  function pos(id) {
    return menu.pos[id] || (menu.pos[id] = { sel: 0, key: null });
  }
  function reset(id) {
    menu.pos[id] = { sel: 0, key: null };
  }
  // The rows of an area; keeps the selection on the same row when the data changes
  function view(t) {
    var v = call(t, 'view') || { rows: [] };
    if (!t) return v;
    var p = pos(t.id);
    var i = p.key
      ? v.rows.findIndex(function (r) {
          return r.key === p.key;
        })
      : -1;
    if (i > -1) p.sel = i;
    p.sel = Math.max(0, Math.min(p.sel, v.rows.length - 1));
    p.key = v.rows[p.sel] ? v.rows[p.sel].key : null;
    return v;
  }
  function move(t, i) {
    var v = view(t),
      p = pos(t.id);
    p.sel = Math.max(0, Math.min(v.rows.length - 1, i));
    p.key = v.rows[p.sel] ? v.rows[p.sel].key : null;
  }
  // Draws the rows of an area into a .gb-list; `focused`: the controller is in this list
  function list(box, t, v, focused, title) {
    var inner = box.querySelector('.gb-in'),
      sel = pos(t.id).sel,
      h = title ? '<div class="gb-name" data-id="name">' + esc(title) + '</div>' : '',
      group = null;
    box.setAttribute('data-of', t.id);
    v.rows.forEach(function (r, i) {
      if (r.group && r.group !== group) h += '<div class="gb-group" data-id="g-' + esc(r.group) + '">' + esc(r.group) + '</div>';
      group = r.group;
      h +=
        '<button class="gb-row' +
        (r.half ? ' half' : '') +
        (r.danger ? ' danger' : '') +
        (focused && i === sel ? ' foc' : '') +
        '" data-id="' +
        esc(r.key) +
        '" data-i="' +
        i +
        '">' +
        (menu.armed === t.id + ':' + r.key ? '<span class="gb-n">Press A again</span>' : r.html) +
        '</button>';
    });
    if (v.note) h += '<p class="gb-note" data-id="note">' + esc(v.note) + '</p>';
    irisMorph(inner, h);
    // scroll so the selected row stays visible
    var f = focused && inner.querySelector('.gb-row.foc');
    var max = Math.max(0, inner.offsetHeight - box.clientHeight + 16);
    var y = f ? Math.max(0, Math.min(max, f.offsetTop + f.offsetHeight / 2 - box.clientHeight / 2)) : 0;
    inner.style.transform = 'translateY(' + -y + 'px)';
    box.classList.toggle('more', y < max - 18);
    box.classList.toggle('less', y > 18);
  }
  // A on a row
  function run(t, r) {
    if (!r || !r.run) return;
    var id = t.id + ':' + r.key;
    if (r.confirm && menu.armed !== id) {
      menu.armed = id;
      draw();
      return;
    }
    menu.armed = null;
    r.run();
    // the row led to another list (e.g. a server → its channels): start at its top
    if (
      menu &&
      !view(t).rows.some(function (x) {
        return x.key === r.key;
      })
    )
      reset(t.id);
    draw();
  }
  // Controller inside the list of an area; false: not used (e.g. "up" on the first row)
  function listKeys(a, t) {
    var v = view(t),
      p = pos(t.id),
      r = v.rows[p.sel] || null;
    if (call(t, 'key', a, r)) draw();
    else if (a === 'up' && r && p.sel > 0) move(t, p.sel - 1);
    else if (a === 'down' && r && p.sel < v.rows.length - 1) move(t, p.sel + 1);
    else if ((a === 'left' || a === 'right') && r && r.side) r.side(a === 'left' ? -1 : 1);
    else if (a === 'a' && r) run(t, r);
    else return false;
    return true;
  }
  // B inside an area: one level back (e.g. out of the channels)
  function back(t) {
    if (!call(t, 'back')) return false;
    reset(t.id);
    return true;
  }
  // music works from every area that does not use the button itself
  function global(a) {
    if (a !== 'x' && a !== 'lt' && a !== 'rt') return;
    tabs.forEach(function (t) {
      call(t, 'global', a);
    });
  }
  function hints(box, l) {
    irisMorph(
      box,
      menu.flash
        ? '<span class="gb-flash">' + esc(menu.flash) + '</span>'
        : l
            .map(function (k) {
              return '<span class="gb-hint"><b>' + k[0] + '</b>' + esc(k[1]) + '</span>';
            })
            .join('')
    );
  }
  function session(since) {
    var m = Math.floor((Date.now() - since) / 60000);
    return m < 1 ? 'Just started' : 'This session ' + (m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + (m % 60) + ' min');
  }
  // "This session 12 min · 3 h total"
  function playLine() {
    var g = menu.opts;
    var sub = [];
    if (g.playing && g.since) sub.push(session(g.since));
    if (g.playing && g.hours) sub.push(g.hours + ' h total');
    return sub.join(' · ');
  }
  function miniHTML() {
    var html = '';
    tabs.forEach(function (t) {
      html += call(t, 'mini') || '';
    });
    return html;
  }

  // ---------- Look 0: side blade ----------
  // A column on the left: head with the game, Resume and Quit; LB/RB switch the areas below; music card at the bottom
  // the glass pill under the open area glides to the next one, like in the top bar of Iris (glass-pill.js)
  function movePill() {
    var pill = q('.gb-pill'),
      on = q('.gb-tab.on');
    if (!on || !on.offsetWidth) return;
    var x = on.offsetLeft,
      first = pill._x === undefined,
      moved = pill._x !== x;
    pill.classList.toggle('still', first); // on opening it is simply there
    pill.style.width = on.offsetWidth + 'px';
    pill.style.transform = 'translateX(' + x + 'px)';
    pill._x = x;
    if (first || !moved) return;
    pill.classList.add('swim');
    clearTimeout(pill._t);
    pill._t = setTimeout(function () {
      pill.classList.remove('swim');
    }, 550);
  }
  var blade = {
    cls: 'gb-blade',
    html:
      '<div class="gb-panel"><div class="gb-head"></div><div class="gb-top"></div><div class="gb-nav"><i class="gb-pill"></i><div class="gb-tabs"></div></div>' +
      '<div class="gb-list"><div class="gb-in"></div></div><div class="gb-mini"></div><div class="gb-hints"></div></div>' +
      '<div class="gb-clock"></div>',
    start: function () {
      // without a game the first page is selected right away
      Object.assign(menu, { tab: 'game', zone: menu.opts.playing ? 'top' : 'list', top: 0 });
    },
    stop: function () {
      call(byId(menu.tab), 'hide');
    },
    shows: function (id) {
      return menu.tab === id;
    },
    select: function (id) {
      if (!menu || menu.tab === id) return;
      call(byId(menu.tab), 'hide');
      menu.tab = id;
      menu.zone = 'list';
      reset(id);
      menu.armed = null;
      call(byId(id), 'show');
      draw();
    },
    buttons: function () {
      var l = [['resume', menu.opts.playing ? 'Resume' : 'Close menu', ICON.play]];
      if (menu.opts.playing) l.push(['quit', 'Quit game', ICON.quit]);
      return l;
    },
    draw: function () {
      var g = menu.opts,
        t = byId(menu.tab),
        v = view(t),
        buttons = blade.buttons();
      var inList = menu.zone === 'list' && v.rows.length > 0;
      irisMorph(
        q('.gb-head'),
        (g.playing && g.cover ? '<img class="gb-cover" alt="" src="' + esc(g.cover) + '">' : '') +
          '<div class="gb-hd"><div class="gb-k">' +
          (g.playing ? 'NOW PLAYING' : 'IRIS') +
          '</div><div class="gb-title">' +
          esc(g.playing ? g.title : 'Menu') +
          '</div><div class="gb-sub">' +
          esc(playLine()) +
          '</div></div>'
      );
      irisMorph(
        q('.gb-top'),
        buttons
          .map(function (b, i) {
            return (
              '<button class="gb-btn' +
              (b[0] === 'quit' ? ' danger' : '') +
              (!inList && menu.top === i ? ' foc' : '') +
              '" data-t="' +
              i +
              '">' +
              icon(b[2]) +
              b[1] +
              '</button>'
            );
          })
          .join('')
      );
      irisMorph(
        q('.gb-tabs'),
        all()
          .map(function (x) {
            return '<button class="gb-tab' + (x.id === menu.tab ? ' on' : '') + '" data-tab="' + x.id + '">' + esc(x.label) + '</button>';
          })
          .join('')
      );
      movePill();
      list(q('.gb-list'), t, v, inList);
      blade.live();
      var r = inList ? v.rows[pos(t.id).sel] : null;
      hints(
        q('.gb-hints'),
        [['A', !inList ? buttons[menu.top][1] : r.hint || 'Select']]
          .concat(v.hints || [])
          .concat(menu.tab === 'game' && g.playing ? [['Y', 'Quit game']] : [])
          .concat([['B', g.playing ? 'Back to game' : 'Close']])
      );
    },
    live: function () {
      irisMorph(q('.gb-mini'), miniHTML());
    },
    act: function (a) {
      var t = byId(menu.tab),
        v = view(t),
        inList = menu.zone === 'list' && v.rows.length > 0;
      if (a === 'lb' || a === 'rb') {
        var l = all(),
          i = l.indexOf(t);
        blade.select(l[(i + (a === 'rb' ? 1 : l.length - 1)) % l.length].id);
        return;
      }
      if (a === 'b') {
        if (back(t)) draw();
        else menu.opts.act('resume');
        return;
      }
      if (inList) {
        if (listKeys(a, t)) {
          if (menu) draw();
          return;
        }
        if (a === 'up') menu.zone = 'top';
      } else {
        if (call(t, 'key', a, null)) {
          draw();
          return;
        }
        if (a === 'down' && v.rows.length) {
          menu.zone = 'list';
          reset(t.id);
        } else if (a === 'left' || a === 'right')
          menu.top = Math.max(0, Math.min(blade.buttons().length - 1, menu.top + (a === 'left' ? -1 : 1)));
        else if (a === 'a') {
          menu.opts.act(blade.buttons()[menu.top][0]);
          return;
        }
      }
      if (a === 'y' && menu.tab === 'game' && menu.opts.playing) {
        menu.opts.act('quit');
        return;
      }
      global(a);
      draw();
    },
    click: function (e) {
      var b = e.target.closest('[data-t],[data-tab],[data-i]');
      if (!b) return;
      if (b.dataset.t !== undefined) menu.opts.act(blade.buttons()[+b.dataset.t][0]);
      else if (b.dataset.tab) blade.select(b.dataset.tab);
      else {
        var t = byId(menu.tab);
        menu.zone = 'list';
        move(t, +b.dataset.i);
        run(t, view(t).rows[pos(t.id).sel]);
      }
    }
  };
  layouts[0] = blade;

  // ---------- Menu ----------
  function draw() {
    if (menu) menu.look.draw();
  }
  function act(a) {
    if (!menu) return;
    if (a !== 'a') menu.armed = null;
    menu.look.act(a);
  }
  function onClick(e) {
    if (menu) menu.look.click(e);
  }

  // host: element the menu goes into; opts: { playing, title, cover, since, hours, layout, act(what) }
  // what: resume | quit | home | browse | exit | relaunch | restart | shutdown | the key of a page (go-…, open-…)
  function open(host, opts) {
    close();
    var look = layouts[opts.layout] || blade;
    var el = document.createElement('div');
    el.id = 'gmenu';
    el.className = 'gb ' + look.cls;
    el.innerHTML = look.html;
    el.addEventListener('click', onClick);
    host.appendChild(el);
    menu = { el: el, host: host, opts: opts, look: look, pos: {}, armed: null, flash: '' };
    look.start();
    var clock = function () {
      var d = new Date();
      el.querySelector('.gb-clock').textContent = ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
    };
    clock();
    menu.timer = setInterval(function () {
      clock();
      look.live(); // the progress of the music keeps running
    }, 1000);
    tabs.forEach(function (t) {
      call(t, 'opened');
    });
    draw();
    return el;
  }
  function close() {
    if (!menu) return;
    menu.look.stop();
    clearInterval(menu.timer);
    clearTimeout(menu.flashTimer);
    menu.el.remove();
    menu = null;
  }

  Iris.guide = {
    open: open,
    close: close,
    act: act,
    isOpen: function () {
      return !!menu;
    },
    // new title, play time … while the menu is open
    update: function (opts) {
      if (!menu) return;
      var changed = (layouts[opts.layout] || blade) !== menu.look;
      Object.assign(menu.opts, opts);
      if (changed) open(menu.host, menu.opts);
      else draw();
    },
    redraw: draw,
    // short message in place of the button hints
    flash: function (text) {
      if (!menu) return;
      menu.flash = text;
      clearTimeout(menu.flashTimer);
      menu.flashTimer = setTimeout(function () {
        if (menu) {
          menu.flash = '';
          draw();
        }
      }, 2600);
      draw();
    },
    // is this area on screen right now?
    shows: function (id) {
      return !!menu && menu.look.shows(id);
    },
    row: row,
    // an area asks the host to do something, e.g. 'browse' (leaves the menu)
    ask: function (what) {
      if (menu) menu.opts.act(what);
    },
    tab: function (t) {
      tabs.push(t);
    },
    // a page or window of a module for the menu without a game
    link: function (l) {
      links.push(l);
    },
    layout: function (nr, look) {
      layouts[nr] = look;
    },
    // helpers for the looks
    kit: {
      state: function () {
        return menu;
      },
      ICON: ICON,
      icon: icon,
      powerTab: powerTab,
      navTab: navTab,
      linkRows: linkRows,
      tabs: function () {
        return tabs.slice().sort(function (a, b) {
          return a.order - b.order;
        });
      },
      byId: byId,
      call: call,
      q: q,
      pos: pos,
      reset: reset,
      view: view,
      move: move,
      list: list,
      listKeys: listKeys,
      run: run,
      back: back,
      global: global,
      hints: hints,
      playLine: playLine,
      draw: draw
    }
  };
})();
