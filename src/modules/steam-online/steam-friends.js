// Steam in Iris: friend list with a large profile card, requests, messages. Frame: view-kit.js, account and sign-in: steam-account.js.
(function () {
  // from other files of the UI (namespace Iris, see util.js)
  var { irisMorph } = Iris.morph;
  var { irisAnim } = Iris.app;

  var K = window.irisViewKit;
  if (!K) return;
  var UI = K.UI,
    invoke = K.invoke,
    esc = K.esc,
    toast = K.toast,
    sec = K.sec,
    A = K.A,
    img = K.img,
    err = K.err,
    signIn = K.signIn,
    needLogin = K.needLogin,
    menu = K.menu,
    agoText = K.agoText,
    askText = K.askText,
    go = K.go;
  function profileScreen() {
    return K.profileScreen.apply(null, arguments);
  }
  function acctMenu() {
    return K.acctMenu.apply(null, arguments);
  }

  // ---------- Discord: link and join (also used by the friends list that slides in, friends-drawer.js) ----------
  function whereNow() {
    return invoke('discord_where', { force: true }).then(function (r) {
      if (!r || r.error) toast((r && r.error) || 'Discord is not available');
      else if (!r.ready) toast('Connect Discord first (Settings → Discord → Open)');
      else return r;
      return null;
    });
  }
  // stillWanted (optional): false once the page that asked is gone
  function linkPerson(f, done, stillWanted) {
    toast('Looking who is in Discord voice…');
    whereNow().then(function (r) {
      if (!r || (stillWanted && !stillWanted())) return;
      var ps = Object.keys(r.people)
        .map(function (k) {
          return r.people[k];
        })
        .filter(function (p) {
          return !p.self;
        });
      if (!ps.length) {
        toast('Nobody is in a Discord voice channel right now. Ask ' + f.name + ' to join one, then try again');
        return;
      }
      var q = f.name.toLowerCase();
      function like(p) {
        var n = p.name.toLowerCase();
        return n.indexOf(q) > -1 || q.indexOf(n) > -1 ? 1 : 0;
      } // similar names first
      ps.sort(function (x, y) {
        return like(y) - like(x) || x.name.localeCompare(y.name);
      });
      menu(
        'LINK DISCORD',
        'Who is ' + f.name + ' on Discord?',
        ps.map(function (p) {
          return [
            p.name,
            function () {
              invoke('discord_link', { steamId: f.id, discordId: p.id }).then(function (x) {
                if (err(x)) {
                  toast(err(x));
                  return;
                }
                toast(f.name + ' is linked to ' + p.name);
                done();
              });
            },
            p.guildName + ' › # ' + p.channelName
          ];
        })
      );
    });
  }
  // The location is fetched fresh first (a shown one may be a minute old). Resolves { where, joined } or null.
  function joinVoice(f) {
    return whereNow().then(function (r) {
      if (!r) return null;
      var id = r.links[f.id],
        d = id ? r.people[id] : null;
      if (!d) {
        toast(f.name + ' is not in a voice channel right now');
        return { where: r, joined: false };
      }
      return invoke('discord_join', { channelId: d.channelId }).then(function (x) {
        if (err(x)) {
          toast(err(x));
          return null;
        }
        toast('Joining ' + d.guildName + ' › ' + d.channelName);
        return { where: r, joined: true };
      });
    });
  }
  K.discordJoin = joinVoice;
  K.discordLink = linkPerson;

  // ================= Friends =================
  // The list on the left (In game / Online / Offline, or open requests), on the right a card of the selected friend with level, games and
  // favorite games (the profile loads shortly after selection). Tabs at the top: All, Online, Requests, Search.
  function friendsView() {
    var V = {
      list: [],
      reqs: [],
      mode: 'all',
      term: '',
      sel: 0,
      zone: 'list',
      chip: 0,
      E: '',
      loading: true,
      pc: {},
      dc: { people: {}, links: {}, ready: false },
      aLabel: 'Profile' // label of A in the button hints (view-kit.js labels)
    };
    var mine = ++K.token,
      pT = 0;
    var GROUPS = [
      [
        'IN GAME',
        function (f) {
          return f.game;
        }
      ],
      [
        'ONLINE',
        function (f) {
          return !f.game && f.state;
        }
      ],
      [
        'OFFLINE',
        function (f) {
          return !f.game && !f.state;
        }
      ]
    ];

    function match(f) {
      var q = V.term.toLowerCase();
      return !q || f.name.toLowerCase().indexOf(q) > -1;
    }
    function rowsOf() {
      var out = [];
      if (V.mode === 'requests') {
        V.reqs.filter(match).forEach(function (f) {
          out.push({ f: f });
        });
        return out;
      }
      var base = V.list.filter(match);
      GROUPS.forEach(function (g) {
        if (V.mode === 'online' && g[0] === 'OFFLINE') return;
        var m = base.filter(g[1]);
        if (m.length) {
          out.push({ head: g[0] + ' · ' + m.length });
          m.forEach(function (f) {
            out.push({ f: f });
          });
        }
      });
      return out;
    }
    function order() {
      return rowsOf()
        .filter(function (x) {
          return x.f;
        })
        .map(function (x) {
          return x.f;
        });
    }
    function cur1() {
      return order()[V.sel];
    }
    function chipList() {
      var on = V.list.filter(function (f) {
        return f.game || f.state;
      }).length;
      var l = [
        { k: 'all', l: 'All · ' + V.list.length },
        { k: 'online', l: 'Online · ' + on }
      ];
      if (V.reqs.length || V.mode === 'requests') l.push({ k: 'requests', l: 'Requests · ' + V.reqs.length });
      l.push({ k: 'search', l: V.term ? 'Search: ' + V.term : 'Search' });
      return l;
    }
    function isActive(c) {
      return c.k === 'search' ? !!V.term : V.mode === c.k;
    }
    function activeChip() {
      var l = chipList();
      for (var i = 0; i < l.length; i++) if (l[i].k === V.mode) return i;
      return 0;
    }

    // Load the profile of the selected friend
    function wantP() {
      clearTimeout(pT);
      var f = cur1();
      if (!f || V.pc[f.id]) return;
      pT = setTimeout(function () {
        invoke('steam_profile', { id: f.id }).then(function (r) {
          if (mine !== K.token) return;
          V.pc[f.id] = err(r) ? { fail: true } : r;
          var c = cur1();
          if (c && c.id === f.id && !UI.depth()) draw();
        });
      }, 350);
    }

    // ---------- Discord: where is this friend right now? (linked by hand, see discord.js) ----------
    function dcLinked(f) {
      return !!V.dc.links[f.id];
    }
    function dcOf(f) {
      var id = V.dc.links[f.id];
      return id ? V.dc.people[id] || null : null;
    }
    var dT = 0;
    function loadDc(force) {
      return invoke('discord_where', { force: !!force }).then(function (r) {
        if (mine !== K.token || !r || r.error) return r;
        V.dc = { people: r.people || {}, links: r.links || {}, ready: !!r.ready };
        if (!UI.depth() && Iris.app.view === 'friends') draw();
        return r;
      });
    }
    function pollDc() {
      clearTimeout(dT);
      dT = setTimeout(function () {
        if (mine === K.token) loadDc(false).then(pollDc);
      }, 60000);
    }
    function stHTML(f, req) {
      var t = req ? 'Friend request' : f.game ? 'Playing ' + f.game : f.stateText,
        d = req ? null : dcOf(f);
      if (!d) return '<div class="fr-st">' + esc(t) + '</div>';
      return '<div class="fr-st dcv">' + esc(t) + '<small class="fr-dc">' + esc(d.guildName + ' › ' + d.channelName) + '</small></div>';
    }
    function dcCard(f) {
      if (V.mode === 'requests' || !dcLinked(f)) return '';
      var d = dcOf(f);
      if (d) return '<p class="fr-dc2"><i></i>In Discord voice</p><p class="fr-dc3">' + esc(d.guildName + ' › # ' + d.channelName) + '</p>';
      return V.dc.ready ? '<p class="fr-sm">Linked to Discord, not in a voice channel</p>' : '';
    }
    function linkDiscord(f) {
      linkPerson(
        f,
        function () {
          loadDc(false);
        },
        function () {
          return mine === K.token;
        }
      );
    }
    // Follow the linked friend into their voice channel
    function joinFriend(f) {
      if (!f || !dcLinked(f)) return;
      joinVoice(f).then(function (r) {
        if (mine !== K.token || !r) return;
        V.dc = { people: r.where.people || {}, links: r.where.links || {}, ready: true };
        if (!r.joined) draw();
        else if (!(window.irisDiscord && irisDiscord.isOpen())) loadDc(true);
      });
    }
    function unlinkDiscord(f) {
      invoke('discord_unlink', { steamId: f.id }).then(function (x) {
        if (err(x)) {
          toast(err(x));
          return;
        }
        toast('Discord link removed for ' + f.name);
        loadDc(false);
      });
    }
    function optionsMenu() {
      var f = cur1();
      var items = [];
      if (f && V.mode !== 'requests' && dcOf(f))
        items.push([
          'Join ' + f.name + ' in Discord',
          function () {
            joinFriend(f);
          },
          dcOf(f).guildName + ' › # ' + dcOf(f).channelName
        ]);
      items.push([
        'Refresh',
        function () {
          V.pc = {};
          V.load();
          loadDc(true);
        }
      ]);
      if (f && V.mode !== 'requests' && window.irisDiscord) {
        items.push(
          dcLinked(f)
            ? [
                'Unlink Discord',
                function () {
                  unlinkDiscord(f);
                },
                f.name
              ]
            : [
                'Link to a Discord person…',
                function () {
                  linkDiscord(f);
                },
                f.name
              ]
        );
      }
      items.push([
        'Sign out (' + (A.name || 'account') + ')',
        function () {
          invoke('steam_logout').then(function () {
            V.list = [];
            V.reqs = [];
            toast('Signed out');
            draw();
          });
        }
      ]);
      menu('FRIENDS', 'Options', items);
    }

    function card(f) {
      var P = V.pc[f.id],
        req = V.mode === 'requests';
      var status = req ? 'Wants to be your friend' : f.game ? 'Playing ' + f.game : f.stateText;
      var h =
        '<div class="fr-card"><div class="fr-top">' +
        img(f.avatar) +
        '<div style="min-width:0"><h2>' +
        esc(f.name) +
        '</h2><p' +
        (f.game && !req ? ' class="g"' : '') +
        '>' +
        esc(status) +
        '</p>' +
        dcCard(f) +
        (!req && !f.state && f.lastOff ? '<p class="fr-sm">Last online ' + esc(agoText(f.lastOff)) + '</p>' : '') +
        '</div>' +
        (P && !P.fail && P.level
          ? /* level 0 = private profile: no empty circle*/ '<div class="pf-lv"><div>' + P.level + '<small>LEVEL</small></div></div>'
          : '') +
        '</div>';
      if (!P) h += '<div class="fr-sm" style="margin-top:30px">Loading profile…</div>';
      else if (P.fail) h += '<div class="fr-sm" style="margin-top:30px">This profile is not available.</div>';
      else if (P.privateGames)
        h += '<div class="fr-stats"><div class="pf-s"><b>Private</b><span>Game details are hidden</span></div></div>';
      else {
        h +=
          '<div class="fr-stats"><div class="pf-s"><b>' +
          esc(P.games) +
          '</b><span>Games</span></div><div class="pf-s"><b>' +
          esc(P.hoursTotal.toLocaleString()) +
          ' h</b><span>Total playtime</span></div><div class="pf-s"><b>' +
          esc(P.backlog) +
          '</b><span>Never played</span></div></div>';
        if (P.top.length)
          h +=
            '<div class="fr-sec">MOST PLAYED</div><div class="fr-gm">' +
            P.top
              .slice(0, 4)
              .map(function (g) {
                return (
                  '<div class="fr-g"><div class="sv-c">' +
                  img(g.cover, g.header) +
                  '<div class="sv-n">' +
                  esc(g.name) +
                  '</div></div><div class="fr-h">' +
                  esc(g.hours) +
                  ' h</div></div>'
                );
              })
              .join('') +
            '</div>';
      }
      h +=
        '<div class="fr-act' +
        (!req && dcOf(f) ? ' x3' : '') +
        '">' +
        (req
          ? '<button class="sv-btn" data-fa="accept"><b class="kk">A</b>Accept</button><button class="sv-btn alt" data-fa="decline"><b class="kk">X</b>Decline</button>'
          : '<button class="sv-btn" data-fa="open"><b class="kk">A</b>View profile</button><button class="sv-btn alt" data-fa="msg"><b class="kk">X</b>Message</button>' +
            (dcOf(f) ? '<button class="sv-btn alt" data-fa="join"><b class="kk">Y</b>Options</button>' : '')) +
        '</div></div>';
      return h;
    }

    function draw() {
      var chips =
        A.loggedIn && V.list.length + V.reqs.length
          ? chipList()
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
              .join('')
          : '';
      var h = '<div class="sv-head"><h1 class="sh">Friends</h1><div class="sv-chips">' + chips + '</div></div><div class="sv-view">';
      if (!A.loggedIn) h += needLogin('Sign in to see who is online and what they play.');
      else if (V.E) h += '<div class="sv-empty">' + esc(V.E) + '</div>';
      else if (V.loading) h += '<div class="sv-empty">Loading…</div>';
      else if (!V.list.length && !V.reqs.length) h += '<div class="sv-empty">No friends yet. Add some in the Steam app.</div>';
      else {
        var rows = rowsOf(),
          ord = order(),
          cf = ord[V.sel];
        if (!rows.length) {
          h +=
            '<div class="sv-empty">' +
            (V.term
              ? 'No friend matches “' + esc(V.term) + '”'
              : V.mode === 'online'
                ? 'Nobody is online right now'
                : V.mode === 'requests'
                  ? 'No pending requests'
                  : 'Nothing here') +
            '</div>';
        } else {
          var pos = 0,
            y = 0;
          rows.forEach(function (x, i) {
            if (x.f && x.f === cf) pos = i;
          });
          for (var i = 0; i < pos; i++) y += rows[i].head ? 52 : 92;
          var scroll = Math.max(0, y - 300);
          h +=
            '<div class="fr"><div class="fr-list"><div class="sv-in fr-in' +
            (Iris.app.irisAnim && irisAnim() ? ' anim-in' : '') +
            '" style="transform:translateY(' +
            -scroll +
            'px)">' +
            rows
              .map(function (x) {
                if (x.head) return '<div class="fr-gt">' + esc(x.head) + '</div>';
                var f = x.f,
                  req = V.mode === 'requests';
                return (
                  '<div class="fr-r s' +
                  (f.state ? 1 : 0) +
                  (f.game ? ' game' : f.state ? ' on1' : '') +
                  (V.zone === 'list' && f === cf ? ' on' : '') +
                  '" data-id="' +
                  f.id +
                  '">' +
                  img(f.avatar) +
                  '<div class="fr-nm">' +
                  esc(f.name) +
                  '</div>' +
                  stHTML(f, req) +
                  '</div>'
                );
              })
              .join('') +
            '</div></div>' +
            (cf ? card(cf) : '') +
            '</div>';
        }
      }
      irisMorph(sec, h + '</div>');
    }
    V.draw = draw;
    V.load = function (quiet) {
      if (!A.loggedIn) {
        V.loading = false;
        draw();
        return;
      }
      if (!quiet) {
        V.loading = true;
        V.E = '';
        draw();
      }
      invoke('steam_friends').then(function (r) {
        if (mine !== K.token) return;
        V.loading = false;
        if (!quiet && Iris.app.irisEnter) Iris.app.irisEnter();
        if (err(r)) V.E = err(r);
        else {
          var keep = cur1();
          V.list = r.friends || [];
          V.reqs = r.requestList || [];
          V.E = '';
          if (V.mode === 'requests' && !V.reqs.length) V.mode = 'all';
          var o = order(),
            i = keep
              ? o.findIndex(function (f) {
                  return f.id === keep.id;
                })
              : -1;
          V.sel = i > -1 ? i : Math.min(V.sel, Math.max(0, o.length - 1));
        }
        if (!UI.depth()) draw();
        wantP();
      });
    };
    V.start = function () {
      V.load();
      loadDc(false).then(pollDc);
    };
    V.refreshFriends = function () {
      V.load(true);
    };

    function openProfile() {
      var f = cur1();
      if (f) UI.open(profileScreen(f.id, f.name));
    }
    function message() {
      var f = cur1();
      if (!f || V.mode === 'requests') return;
      askText('MESSAGE', 'To ' + f.name, '', 'Send', function (t) {
        if (!t) return;
        invoke('steam_message', { id: f.id, text: t }).then(function (r) {
          toast(err(r) ? err(r) : 'Message sent to ' + f.name);
        });
      });
    }
    function answer(cmd) {
      var f = cur1();
      if (!f || V.mode !== 'requests') return;
      invoke('steam_friend_cmd', { id: f.id, cmd: cmd }).then(function (r) {
        if (err(r)) {
          toast(err(r));
          return;
        }
        toast(cmd === 'accept' ? 'You are now friends with ' + f.name : 'Request from ' + f.name + ' declined');
        V.load(true);
      });
    }
    function setMode(m) {
      V.mode = m;
      V.sel = 0;
      draw();
      wantP();
    }
    function pick(i) {
      var c = chipList()[i];
      if (!c) return;
      V.chip = i;
      if (c.k === 'search') {
        askText('FRIENDS SEARCH', 'Search by name (empty shows everyone)', V.term, 'Search', function (t) {
          V.term = t;
          V.sel = 0;
          V.zone = 'list';
          draw();
          wantP();
        });
      } else {
        V.zone = 'list';
        setMode(c.k);
      }
    }
    // L2/R2: switch view (All, Online, Requests)
    function stepMode(d) {
      var cl = chipList().filter(function (c) {
          return c.k !== 'search';
        }),
        idx = 0;
      cl.forEach(function (c, p) {
        if (c.k === V.mode) idx = p;
      });
      var n = Math.max(0, Math.min(cl.length - 1, idx + d));
      if (n !== idx) {
        V.chip = activeChip();
        setMode(cl[n].k);
        V.chip = activeChip();
      }
    }

    V.act = function (a) {
      if (!A.loggedIn) {
        if (a === 'a')
          signIn(function () {
            V.load();
          });
        else if (a === 'b') go('profile');
        else if (a === 'y') acctMenu(V);
        return;
      }
      if (a === 'y') {
        optionsMenu();
        return;
      }
      if (a === 'b') {
        if (V.mode !== 'all' || V.term) {
          V.mode = 'all';
          V.term = '';
          V.sel = 0;
          V.zone = 'list';
          draw();
          wantP();
        } else go('profile');
        return;
      }
      if (a === 'lt' || a === 'rt') {
        stepMode(a === 'rt' ? 1 : -1);
        return;
      }
      var n = order().length;
      if (V.zone === 'chips') {
        var cl = chipList();
        if (a === 'left') V.chip = Math.max(0, V.chip - 1);
        else if (a === 'right') V.chip = Math.min(cl.length - 1, V.chip + 1);
        else if (a === 'down' && n) V.zone = 'list';
        else if (a === 'a') {
          pick(V.chip);
          return;
        } else return;
        draw();
        return;
      }
      if (a === 'up') {
        if (V.sel > 0) V.sel--;
        else {
          V.zone = 'chips';
          V.chip = activeChip();
        }
      } else if (a === 'down') V.sel = Math.min(n - 1, V.sel + 1);
      else if (a === 'a') {
        if (V.mode === 'requests') answer('accept');
        else openProfile();
        return;
      } else if (a === 'x') {
        if (V.mode === 'requests') answer('decline');
        else message();
        return;
      } else return;
      draw();
      wantP();
    };
    V.click = function (e) {
      if (e.target.closest('#svin')) {
        signIn(function () {
          V.load();
        });
        return;
      }
      var ch = e.target.closest('[data-chip]');
      if (ch) {
        pick(+ch.dataset.chip);
        return;
      }
      var b = e.target.closest('[data-fa]');
      if (b) {
        var k = b.dataset.fa;
        if (k === 'open') openProfile();
        else if (k === 'msg') message();
        else if (k === 'join') joinFriend(cur1());
        else answer(k);
        return;
      }
      var r = e.target.closest('.fr-r');
      if (r) {
        var i = order().findIndex(function (f) {
          return f.id === r.dataset.id;
        });
        V.zone = 'list';
        if (i === V.sel) {
          if (V.mode === 'requests') answer('accept');
          else openProfile();
        } else if (i > -1) {
          V.sel = i;
          draw();
          wantP();
        }
      }
    };
    return V;
  }

  K.views.friends = friendsView;
})();
