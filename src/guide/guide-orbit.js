// Iris – look 2 of the guide menu, "orbit dock": a round dock at the bottom, the chosen area opens above it, the
// game stays visible all around. Left/right (or LB/RB) choose on the dock, up or A goes into the area, B back.
// Data, selection and actions come from guide-menu.js.
(function () {
  var G = Iris.guide;
  var { esc } = Iris.util;
  var { irisMorph } = Iris.morph;
  var K = G.kit;

  // the buttons of the dock: areas of the modules, Power, and direct actions
  function items() {
    var m = K.state();
    function area(t) {
      return { id: t.id, label: t.label, icon: t.icon, tab: t };
    }
    function direct(id, label, icon) {
      return { id: id, label: label, icon: icon, act: id };
    }
    return [direct('resume', m.opts.playing ? 'Resume' : 'Close', K.ICON.play)]
      .concat(m.opts.playing ? [] : area(K.navTab)) // without a game: the pages of Iris
      .concat(K.tabs().map(area))
      .concat(m.opts.playing ? [direct('home', 'Iris', K.ICON.home), direct('quit', 'Quit game', K.ICON.quit)] : [])
      .concat(area(K.powerTab));
  }
  function current() {
    return items()[K.state().dock];
  }
  function select(i) {
    var m = K.state(),
      l = items(),
      was = l[m.dock].tab;
    var next = (i + l.length) % l.length;
    m.zone = 'dock';
    m.armed = null;
    if (next === m.dock) return;
    K.call(was, 'hide');
    m.dock = next;
    var t = l[next].tab;
    if (t) {
      K.reset(t.id);
      K.call(t, 'show');
    }
  }
  function enter() {
    var m = K.state(),
      t = current().tab;
    if (t && K.view(t).rows.length) m.zone = 'list';
  }

  function game() {
    var g = K.state().opts;
    return (
      (g.playing && g.cover ? '<img alt="" src="' + esc(g.cover) + '">' : '') +
      '<span class="gb-n">' +
      esc(g.playing ? g.title : 'Iris') +
      '<small>' +
      esc(K.playLine()) +
      '</small></span>'
    );
  }
  function draw() {
    var m = K.state(),
      it = current(),
      t = it.tab,
      v = t ? K.view(t) : { rows: [] };
    if (!v.rows.length) m.zone = 'dock';
    var inList = m.zone === 'list';
    irisMorph(K.q('.gb-game'), game());
    irisMorph(
      K.q('.gb-dock'),
      items()
        .map(function (x, i) {
          var badge = x.tab && K.call(x.tab, 'badge');
          return (
            '<button class="gb-orb' +
            (i === m.dock ? ' on' : '') +
            (i === m.dock && !inList ? ' foc' : '') +
            (x.id === 'quit' ? ' danger' : '') +
            '" data-id="' +
            x.id +
            '" data-dock="' +
            i +
            '"><span class="gb-ball">' +
            K.icon(x.icon) +
            (badge ? '<i>' + badge + '</i>' : '') +
            '</span>' +
            esc(x.label) +
            '</button>'
          );
        })
        .join('')
    );
    // without an area (Resume, Iris, Quit) only the button hints stay above the dock
    var panel = K.q('.gb-float');
    panel.classList.toggle('bare', !t);
    irisMorph(K.q('.gb-mini'), (t && K.call(t, 'mini')) || '');
    var box = K.q('.gb-list');
    if (t) K.list(box, t, v, inList, t.label);
    var r = inList ? v.rows[K.pos(t.id).sel] : null;
    var a = inList ? r.hint || 'Select' : !t ? it.label : v.rows.length ? 'Open' : '';
    K.hints(
      K.q('.gb-hints'),
      (a ? [['A', a]] : [])
        .concat(t ? v.hints || [] : [])
        .concat([['B', inList && t !== K.navTab ? 'Back to dock' : m.opts.playing ? 'Back to game' : 'Close']])
    );
    // the small diamond points from the panel to its button
    var dot = K.q('.gb-dot'),
      orb = K.q('.gb-orb.on'),
      dock = K.q('.gb-dock');
    dot.classList.toggle('off', !t);
    if (orb) dot.style.left = dock.offsetLeft + orb.offsetLeft + orb.offsetWidth / 2 + 'px';
  }

  G.layout(2, {
    cls: 'gb-orbit',
    html:
      '<div class="gb-game"></div><div class="gb-clock"></div>' +
      '<div class="gb-float"><div class="gb-mini"></div><div class="gb-list"><div class="gb-in"></div></div><div class="gb-hints"></div></div>' +
      '<i class="gb-dot"></i><div class="gb-dockwrap"><div class="gb-dock"></div></div>',
    start: function () {
      // without a game the first page is selected right away
      var playing = K.state().opts.playing;
      Object.assign(K.state(), { dock: playing ? 0 : 1, zone: playing ? 'dock' : 'list' });
    },
    stop: function () {
      K.call(current().tab, 'hide');
    },
    shows: function (id) {
      return current().id === id;
    },
    draw: draw,
    live: function () {
      var t = current().tab;
      irisMorph(K.q('.gb-mini'), (t && K.call(t, 'mini')) || '');
    },
    act: function (a) {
      var m = K.state(),
        it = current(),
        t = it.tab;
      if (a === 'lb' || a === 'rb') select(m.dock + (a === 'rb' ? 1 : -1));
      else if (m.zone === 'list') {
        if (a === 'b') {
          if (t === K.navTab) {
            m.opts.act('resume');
            return;
          }
          if (!K.back(t)) m.zone = 'dock';
        } else if (!K.listKeys(a, t)) {
          if (a === 'down') m.zone = 'dock';
          else K.global(a);
        }
      } else if (a === 'b') {
        if (!t || !K.back(t)) {
          m.opts.act('resume');
          return;
        }
      } else if (a === 'left' || a === 'right') select(m.dock + (a === 'right' ? 1 : -1));
      else if (a === 'up') enter();
      else if (a === 'a') {
        if (it.act) {
          m.opts.act(it.act);
          return;
        }
        enter();
      } else if (!t || !K.call(t, 'key', a, null)) K.global(a);
      if (K.state()) draw();
    },
    click: function (e) {
      var orb = e.target.closest('[data-dock]');
      if (orb) {
        select(+orb.dataset.dock);
        var it = current();
        if (it.act) K.state().opts.act(it.act);
        else draw();
        return;
      }
      var row = e.target.closest('[data-i]'),
        t = current().tab;
      if (row && t) {
        K.state().zone = 'list';
        K.move(t, +row.dataset.i);
        K.run(t, K.view(t).rows[K.pos(t.id).sel]);
      }
    }
  });
})();
