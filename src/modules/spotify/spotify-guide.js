// Module Spotify: the area "Music" of the guide menu (src/guide/guide-menu.js) and the small music card at its bottom.
// X play/pause and LT/RT volume work from every area that does not use these buttons itself.
(function () {
  var N = window.irisNative,
    G = Iris.guide,
    Card = window.irisSpotifyCard;
  if (!N || !G || !Card) return;
  var { esc } = Iris.util;
  var sp = null; // last Spotify state

  function take(s) {
    if (s && typeof s.status === 'string') {
      sp = s;
      G.redraw();
    }
  }
  N.listen('spotify-state', take);
  function control(op) {
    N.invoke('spotify_control', { op: op }).then(function (r) {
      if (r && r.error) G.flash(r.error);
      else take(r);
    });
  }
  function premium() {
    return !sp || !sp.user || sp.user.premium;
  }
  function item(key, title, sub, run, side) {
    return { key: key, html: G.row(title, sub), hint: side ? '◀ ▶ change' : 'Select', run: run, side: side };
  }
  function op(name) {
    return function () {
      control(name);
    };
  }
  function browse() {
    G.ask('browse'); // the Spotify tab of Iris
  }
  function view() {
    if (!Card.shown(sp)) return { rows: [], note: 'Set up Spotify once in Iris under Settings → Spotify.' };
    if (!premium()) return { rows: [], note: 'Controlling playback needs Spotify Premium.' };
    var p = sp.player,
      dev = (p && p.device) || sp.device,
      vol = dev && dev.volume != null ? dev.volume : null;
    var rows = [
      item('toggle', p && p.playing ? 'Pause' : 'Play', p ? p.title + ' · ' + p.artist : 'Nothing is playing', op('toggle')),
      item('next', 'Next track', '', op('next')),
      item('prev', 'Previous track', '', op('prev'))
    ];
    if (vol != null)
      rows.push(
        item('vol', 'Volume', vol + ' %', null, function (d) {
          control(d > 0 ? 'vol+' : 'vol-');
        })
      );
    if (p)
      rows.push(
        item('shuffle', 'Shuffle', p.shuffle ? 'On' : 'Off', op('shuffle')),
        item('like', p.liked ? 'Remove from Liked Songs' : 'Add to Liked Songs', '', op('like'))
      );
    rows.push(item('browse', 'Browse music', 'Opens the Spotify tab in Iris', browse));
    return {
      rows: rows,
      hints: [
        ['X', 'Play / pause'],
        ['Y', 'Browse'],
        ['LT', 'Quieter'],
        ['RT', 'Louder']
      ]
    };
  }

  G.tab({
    id: 'music',
    order: 30,
    label: 'Music',
    icon: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
    opened: function () {
      N.invoke('spotify_state').then(function (s) {
        take(s);
        if (Card.shown(s)) N.invoke('spotify_refresh');
      });
    },
    view: view,
    key: function (a) {
      if (a !== 'y' || !Card.shown(sp)) return false;
      browse();
      return true;
    },
    global: function (a) {
      var name = Card.shown(sp) && premium() && { x: 'toggle', lt: 'vol-', rt: 'vol+' }[a];
      if (name) control(name);
    },
    mini: function () {
      var p = Card.shown(sp) && sp.player;
      if (!p) return '';
      var pct = p.dur ? Math.min(100, (Card.pos(p) / p.dur) * 100) : 0;
      return (
        '<div class="gb-now"><span class="gb-art">' +
        (p.thumb ? '<img alt="" src="' + esc(p.thumb) + '">' : '<i>♪</i>') + // a data: picture, also allowed in the overlay
        '</span><span class="gb-n">' +
        esc(p.title) +
        '<small>' +
        esc(p.artist) +
        '</small><span class="gb-bar wide"><i style="width:' +
        pct.toFixed(1) +
        '%"></i></span></span>' +
        (premium() ? '<span class="gb-hint"><b>X</b>' + (p.playing ? 'Pause' : 'Play') + '</span>' : '') +
        '</div>'
      );
    }
  });
})();
