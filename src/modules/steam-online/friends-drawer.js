// Friends list that slides in from the left over any page: the View button (keyboard F). Online friends only, those in a
// Discord voice channel first; A joins their channel right away. A window of its own (irisUI), so B closes it and the
// page below stays as it was. Discord helpers (join, link) come from steam-friends.js.
(function () {
  var { irisMorph } = Iris.morph;
  var { irisInput } = Iris.input;

  var K = window.irisViewKit;
  if (!K || !K.A) return;
  var UI = K.UI,
    invoke = K.invoke,
    esc = K.esc,
    toast = K.toast,
    img = K.img,
    err = K.err,
    menu = K.menu,
    askText = K.askText,
    A = K.A;
  var ROW = 86, // height of a row incl. gap (.fdw-r), HEAD: a group title (.fdw-h)
    HEAD = 46,
    VIEW = 800;
  var open = null; // the drawer while it is open

  function drawer() {
    var scr = {},
      sel = 0,
      list = null, // null = loading
      dc = { people: {}, links: {}, ready: false },
      msg = '';

    function voice(f) {
      var id = dc.links[f.id];
      return id ? dc.people[id] || null : null;
    }
    function groups() {
      var l = list || [];
      return [
        ['IN VOICE', l.filter(voice)],
        [
          'IN GAME',
          l.filter(function (f) {
            return !voice(f) && f.game;
          })
        ],
        [
          'ONLINE',
          l.filter(function (f) {
            return !voice(f) && !f.game && f.state;
          })
        ]
      ].filter(function (g) {
        return g[1].length;
      });
    }
    function order() {
      return groups().reduce(function (a, g) {
        return a.concat(g[1]);
      }, []);
    }
    function cur() {
      return order()[sel];
    }

    function load() {
      if (!A.loggedIn) return;
      invoke('steam_friends').then(function (r) {
        if (scr.dead) return;
        var keep = cur();
        if (err(r)) msg = err(r);
        else {
          msg = '';
          list = r.friends || [];
          var i = keep
            ? order().findIndex(function (f) {
                return f.id === keep.id;
              })
            : -1;
          if (i > -1) sel = i;
        }
        update();
      });
      loadVoice(false);
    }
    function loadVoice(force) {
      if (!window.irisDiscord) return;
      invoke('discord_where', { force: force }).then(function (r) {
        if (scr.dead || !r || r.error) return;
        var keep = cur();
        dc = { people: r.people || {}, links: r.links || {}, ready: !!r.ready };
        var i = keep
          ? order().findIndex(function (f) {
              return f.id === keep.id;
            })
          : -1;
        if (i > -1) sel = i;
        update();
      });
    }

    function row(f, on) {
      var d = voice(f);
      return (
        '<div class="fdw-r' +
        (on ? ' on' : '') +
        (d ? ' vc' : f.game ? ' game' : '') +
        '" data-id="' +
        f.id +
        '">' +
        img(f.avatar) +
        '<div><b>' +
        esc(f.name) +
        '</b><span>' +
        esc(d ? d.guildName + ' › # ' + d.channelName : f.game || f.stateText) +
        '</span></div></div>'
      );
    }
    // only this part is redrawn: list and button hints
    function update() {
      var body = document.getElementById('fdwb');
      if (!body || scr.dead) return;
      var O = order();
      sel = Math.max(0, Math.min(sel, O.length - 1));
      var note = !A.loggedIn
        ? 'Sign in to Steam to see your friends. Press A.'
        : msg || (!list ? 'Loading…' : !O.length ? 'Nobody is online right now' : '');
      var html = '',
        y = 0,
        at = 0,
        i = 0;
      if (note) html = '<p class="fdw-note">' + esc(note) + '</p>';
      else
        groups().forEach(function (g) {
          html += '<div class="fdw-h">' + g[0] + ' · ' + g[1].length + '</div>';
          y += HEAD;
          g[1].forEach(function (f) {
            if (i === sel) at = y;
            html += row(f, i === sel);
            y += ROW;
            i++;
          });
        });
      irisMorph(body, '<div class="fdw-in" style="transform:translateY(' + -Math.max(0, at - VIEW / 2) + 'px)">' + html + '</div>');
      var f = cur();
      irisMorph(
        document.getElementById('fdwk'),
        UI.foot(
          [
            ['A', !A.loggedIn ? 'Sign in' : f && voice(f) ? 'Join voice' : 'Profile'],
            ['Y', 'Options'],
            ['B', 'Close']
          ],
          ''
        )
      );
    }

    function join(f) {
      UI.close();
      K.discordJoin(f);
    }
    function profile(f) {
      UI.open(K.profileScreen(f.id, f.name));
    }
    function options() {
      var f = cur(),
        items = [];
      if (f) {
        if (voice(f))
          items.push([
            'Join ' + f.name + ' in Discord',
            function () {
              join(f);
            },
            voice(f).guildName + ' › # ' + voice(f).channelName
          ]);
        items.push(
          [
            'View profile',
            function () {
              profile(f);
            }
          ],
          [
            'Message…',
            function () {
              askText('MESSAGE', 'To ' + f.name, '', 'Send', function (t) {
                if (!t) return;
                invoke('steam_message', { id: f.id, text: t }).then(function (r) {
                  toast(err(r) ? err(r) : 'Message sent to ' + f.name);
                });
              });
            }
          ]
        );
        if (window.irisDiscord)
          items.push(
            dc.links[f.id]
              ? [
                  'Unlink Discord',
                  function () {
                    invoke('discord_unlink', { steamId: f.id }).then(function (x) {
                      toast(err(x) || 'Discord link removed for ' + f.name);
                      loadVoice(false);
                    });
                  }
                ]
              : [
                  'Link to a Discord person…',
                  function () {
                    K.discordLink(f, function () {
                      loadVoice(false);
                    });
                  },
                  'Needed once, so you can join them'
                ]
          );
      }
      items.push([
        'Refresh',
        function () {
          load();
          loadVoice(true);
        }
      ]);
      menu('FRIENDS', 'Options', items);
    }

    scr.build = function (r) {
      r.innerHTML = '<div class="fdw"><div class="mg-t">FRIENDS</div><div class="fdw-b" id="fdwb"></div><div id="fdwk"></div></div>';
      update();
    };
    scr.act = function (a) {
      if (a === 'b' || a === 'view') {
        UI.close();
        return;
      }
      if (a === 'y') {
        options();
        return;
      }
      if (a === 'up') sel--;
      else if (a === 'down') sel++;
      else if (a === 'a') {
        if (!A.loggedIn) {
          K.signIn(load);
          return;
        }
        var f = cur();
        if (!f) return;
        if (voice(f)) join(f);
        else profile(f);
        return;
      } else return;
      update();
    };
    scr.click = function (e) {
      var el = e.target.closest('.fdw-r');
      if (!el) return;
      sel = order().findIndex(function (f) {
        return f.id === el.dataset.id;
      });
      update();
      scr.act('a');
    };
    var poll = setInterval(function () {
      loadVoice(false);
    }, 30000);
    scr.dispose = function () {
      clearInterval(poll);
      if (open === scr) open = null;
    };
    scr.reload = load;
    load();
    return scr;
  }

  K.listen('steam-friends', function () {
    if (open) open.reload();
  });
  // View button / F: only when nothing else is open (an open window gets the action itself)
  irisInput.layer('friends-drawer', 700, function (a) {
    if (a !== 'view') return false;
    if (!Iris.app.lstate && !Iris.sgdb.keyOpen && !document.getElementById('gmenu')) {
      if (Iris.sound.snd) Iris.sound.snd('y');
      open = drawer();
      UI.open(open);
    }
    return true;
  });
})();
