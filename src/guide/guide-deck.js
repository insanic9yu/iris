// Iris – look 1 of the guide menu, "command deck": everything on screen at once. Left the game (Resume, Back to Iris,
// Quit, Power), in the middle the friends, on the right voice and music. LB/RB (or left/right) change the panel.
// Data, selection and actions come from guide-menu.js.
(function () {
  var G = Iris.guide;
  var { esc } = Iris.util;
  var { irisMorph } = Iris.morph;
  var K = G.kit;

  // The left panel is an area of its own; "Power" turns its buttons into the power list
  var play = {
    id: 'play',
    view: function () {
      var m = K.state();
      if (m.power) return K.powerTab.view();
      function b(key, title, icon, extra, run) {
        return Object.assign({ key: key, html: K.icon(icon) + G.row(title), run: run }, extra);
      }
      var playing = m.opts.playing;
      var rows = [
        b('resume', playing ? 'Resume game' : 'Close menu', K.ICON.play, {}, function () {
          m.opts.act('resume');
        })
      ];
      // with a game: back to Iris and quit; without: the pages of Iris, two in a line
      if (playing)
        rows.push(
          b('home', 'Back to Iris', K.ICON.home, {}, function () {
            m.opts.act('home');
          }),
          b('quit', 'Quit', K.ICON.quit, { danger: true, half: true }, function () {
            m.opts.act('quit');
          })
        );
      else
        K.linkRows().forEach(function (r) {
          rows.push(Object.assign(r, { half: true }));
        });
      rows.push(
        b('power', 'Power', K.ICON.power, { half: true }, function () {
          m.power = true;
          K.reset('play');
        })
      );
      return { rows: rows };
    }
  };

  // the panels from left to right
  function panels() {
    return [play].concat(K.tabs());
  }
  function current() {
    return panels()[K.state().panel];
  }
  function go(i) {
    var m = K.state(),
      n = panels().length;
    m.panel = (i + n) % n;
    m.armed = null;
  }

  function head() {
    var m = K.state(),
      g = m.opts;
    if (m.power) return '<div class="gb-k">POWER</div>';
    if (!g.playing) return '<div class="gb-k">IRIS</div>';
    return (
      '<div class="gb-k">NOW PLAYING</div>' +
      (g.cover ? '<img class="gb-hero" alt="" src="' + esc(g.cover) + '">' : '<span class="gb-hero"></span>') +
      '<div><div class="gb-title">' +
      esc(g.title) +
      '</div><div class="gb-sub">' +
      esc(K.playLine()) +
      '</div></div>'
    );
  }
  // The frames of the panels: one per area, built once
  function build() {
    var m = K.state();
    irisMorph(
      K.q('.gb-deckwrap'),
      panels()
        .map(function (t) {
          return (
            '<section class="gb-card gb-p-' +
            t.id +
            '" data-id="' +
            t.id +
            '" data-panel="' +
            t.id +
            '"><div class="gb-ph"></div><div class="gb-pm"></div><div class="gb-list"><div class="gb-in"></div></div></section>'
          );
        })
        .join('')
    );
    m.built = true;
  }

  function draw() {
    var m = K.state();
    if (!m.built) build();
    var all = panels(),
      focused = current(),
      v = null;
    all.forEach(function (t, i) {
      var card = K.q('[data-panel="' + t.id + '"]'),
        view = K.view(t),
        on = i === m.panel;
      card.classList.toggle('on', on);
      irisMorph(card.querySelector('.gb-ph'), t === play ? head() : '<div class="gb-k">' + esc(t.label) + '</div>');
      irisMorph(card.querySelector('.gb-pm'), K.call(t, 'mini') || '');
      var box = card.querySelector('.gb-list');
      box.classList.toggle('gb-split', t === play && !m.power);
      K.list(box, t, view, on);
      if (on) v = view;
    });
    var r = v.rows[K.pos(focused.id).sel];
    K.hints(
      K.q('.gb-hints'),
      [['A', (r && r.hint) || 'Select']]
        .concat(v.hints || [])
        .concat(focused === play && m.opts.playing ? [['Y', 'Quit game']] : [])
        .concat([['B', m.opts.playing ? 'Back to game' : 'Close']])
    );
  }

  // The buttons of the left panel: full width or two in a line (row.half)
  function lines(rows) {
    var l = [];
    rows.forEach(function (r, i) {
      var last = l[l.length - 1];
      if (r.half && last && last.half && last.items.length < 2) last.items.push(i);
      else l.push({ half: r.half, items: [i] });
    });
    return l;
  }
  function playKeys(a) {
    var m = K.state(),
      rows = K.view(play).rows,
      i = K.pos('play').sel;
    if (m.power) return K.listKeys(a, play);
    var all = lines(rows),
      y = all.findIndex(function (line) {
        return line.items.indexOf(i) > -1;
      }),
      x = y < 0 ? 0 : all[y].items.indexOf(i),
      to;
    if (a === 'up' || a === 'down') {
      var line = all[y + (a === 'down' ? 1 : -1)];
      if (line) to = line.items[Math.min(x, line.items.length - 1)];
    } else if ((a === 'left' || a === 'right') && y > -1) to = all[y].items[x + (a === 'right' ? 1 : -1)];
    else if (a === 'a') {
      K.run(play, rows[i]);
      return true;
    }
    if (to === undefined) return false;
    K.move(play, to);
    return true;
  }

  G.layout(1, {
    cls: 'gb-deck',
    html:
      '<div class="gb-clock"></div><div class="gb-bumps"><span class="gb-hint"><b>LB</b>Previous panel</span>' +
      '<span class="gb-hint"><b>RB</b>Next panel</span></div><div class="gb-deckwrap"></div><div class="gb-hints"></div>',
    start: function () {
      Object.assign(K.state(), { panel: 0, power: false, built: false });
      K.tabs().forEach(function (t) {
        K.call(t, 'show');
      });
    },
    stop: function () {
      K.tabs().forEach(function (t) {
        K.call(t, 'hide');
      });
    },
    shows: function () {
      return true;
    },
    draw: draw,
    live: function () {
      if (!K.state().built) return;
      K.tabs().forEach(function (t) {
        irisMorph(K.q('[data-panel="' + t.id + '"] .gb-pm'), K.call(t, 'mini') || '');
      });
    },
    act: function (a) {
      var m = K.state(),
        t = current(),
        dir = a === 'left' || a === 'lb' ? -1 : 1;
      if (a === 'lb' || a === 'rb') go(m.panel + dir);
      else if (a === 'b') {
        if (t === play && m.power) {
          m.power = false;
          K.reset('play');
        } else if (t === play || !K.back(t)) {
          m.opts.act('resume');
          return;
        }
      } else if (t === play ? playKeys(a) : K.listKeys(a, t)) {
        // used inside the panel
      } else if (a === 'left' || a === 'right') {
        // at the edge of a panel: on to the next one, without going round
        if (panels()[m.panel + dir]) go(m.panel + dir);
      } else if (a === 'y' && t === play && m.opts.playing) {
        m.opts.act('quit');
        return;
      } else K.global(a);
      if (K.state()) draw();
    },
    click: function (e) {
      var card = e.target.closest('[data-panel]');
      if (!card) return;
      var all = panels();
      var i = all.findIndex(function (t) {
        return t.id === card.dataset.panel;
      });
      go(i);
      var row = e.target.closest('[data-i]');
      if (row) {
        K.move(all[i], +row.dataset.i);
        K.run(all[i], K.view(all[i]).rows[K.pos(all[i].id).sel]);
      } else draw();
    }
  });
})();
