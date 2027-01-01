// Module Steam online: the area "Friends" of the guide menu (src/guide/guide-menu.js): who is online, join their
// Discord voice channel, send a short ready-made message. Everything stays in the menu.
(function () {
  var N = window.irisNative,
    G = Iris.guide;
  if (!N || !G) return;
  var { esc } = Iris.util;
  var invoke = N.invoke;
  var MESSAGES = ['Want to play together?', 'Give me 5 minutes', 'Be right back', "Can't right now, later!"];
  var list = null,
    dc = { people: {}, links: {} },
    error = '',
    open = null, // the friend whose entry is open
    timer = 0;

  function voice(f) {
    var id = dc.links[f.id];
    return id ? dc.people[id] || null : null;
  }
  function load() {
    invoke('steam_friends').then(function (r) {
      error = (r && r.error) || '';
      if (!error) list = (r && r.friends) || [];
      G.redraw();
    });
    invoke('discord_where', { force: false }).then(function (r) {
      if (r && !r.error) dc = { people: r.people || {}, links: r.links || {} };
      G.redraw();
    });
  }
  N.listen('steam-friends', function () {
    if (G.shows('friends')) load();
  });
  function join(f) {
    var d = voice(f);
    if (!d) return;
    invoke('discord_join', { channelId: d.channelId }).then(function (r) {
      G.flash(r && r.error ? r.error : 'Joined # ' + d.channelName);
    });
  }
  function entry(f, group) {
    var d = voice(f);
    return {
      key: f.id,
      group: group,
      html:
        '<span class="gb-av"><img alt="" src="' +
        esc(f.avatar) +
        '"></span>' +
        G.row(f.name, d ? '# ' + d.channelName + (f.game ? ' · ' + f.game : '') : f.game || f.stateText) +
        (d ? '<span class="gb-tag">Join voice</span>' : ''),
      hint: d ? 'Join voice' : 'Message',
      run: function () {
        if (d) join(f);
        else open = f;
      },
      friend: f
    };
  }
  function online() {
    return list.filter(function (f) {
      return f.game || f.state;
    }).length;
  }
  function view() {
    if (open) {
      var to = open,
        d = voice(to);
      var rows = d
        ? [
            {
              key: 'join',
              html: G.row('Join voice', d.guildName + ' › # ' + d.channelName),
              hint: 'Join',
              run: function () {
                join(to);
              }
            }
          ]
        : [];
      return {
        rows: rows.concat(
          MESSAGES.map(function (text) {
            return {
              key: 'msg-' + text,
              group: 'SEND TO ' + to.name.toUpperCase(),
              html: G.row(text, ''),
              confirm: true, // nothing goes out by accident
              hint: 'Send',
              run: function () {
                open = null;
                invoke('steam_message', { id: to.id, text: text }).then(function (r) {
                  G.flash(r && r.error ? r.error : 'Message sent to ' + to.name);
                });
              }
            };
          })
        )
      };
    }
    if (!list) return { rows: [], note: error || 'Loading…' };
    function rowsOf(title, test) {
      var l = list.filter(test);
      return l.map(function (f) {
        return entry(f, title + ' · ' + l.length);
      });
    }
    var all = rowsOf('IN VOICE', voice).concat(
      rowsOf('IN GAME', function (f) {
        return !voice(f) && f.game;
      }),
      rowsOf('ONLINE', function (f) {
        return !voice(f) && !f.game && f.state;
      })
    );
    return { rows: all, note: all.length ? '' : 'Nobody is online right now.', hints: all.length ? [['Y', 'Message']] : [] };
  }

  G.tab({
    id: 'friends',
    order: 10,
    label: 'Friends',
    icon: '<circle cx="9" cy="8" r="3.5"/><path d="M3 20c0-3.5 2.7-6 6-6s6 2.5 6 6M16 5a3.5 3.5 0 0 1 0 6.5M17.5 14.5c2 .8 3.5 2.8 3.5 5.5"/>',
    opened: function () {
      open = null;
      load();
    },
    show: function () {
      open = null;
      load();
      clearInterval(timer);
      timer = setInterval(load, 30000);
    },
    hide: function () {
      clearInterval(timer);
    },
    view: view,
    key: function (a, row) {
      if (a !== 'y' || open || !row || !row.friend) return false;
      open = row.friend;
      return true;
    },
    back: function () {
      if (!open) return false;
      open = null;
      return true;
    },
    summary: function () {
      if (!list) return null;
      var on = online();
      return { label: on + (on === 1 ? ' friend online' : ' friends online'), sub: '' };
    },
    badge: function () {
      return list ? online() : 0;
    }
  });
})();
