// Steam in Iris: profile (own view and window for friends), status menu and account menu. Frame: view-kit.js, account and sign-in: steam-account.js.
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
    go = K.go;
  function openGame() {
    return K.openGame.apply(null, arguments);
  }

  // ================= Profile (own view and friend window) =================
  // Header with avatar, name, status and level, below it key figures and large cover rows (Most played, Recently played,
  // in the own view also friends who are online). With scroll the page moves up with the selected row.
  // opts: { friends, scroll, view (visible height), h0 (height of header + key figures), onGame(id), onFriend(friend) }
  function profileBody(P, opts) {
    opts = opts || {};
    var HG = 348,
      HF = 262; // height of a game or friend row (title 52 + cover + space; the hours lie on the cover)
    var stat = function (v, l) {
      return '<div class="pf-s"><b>' + esc(v) + '</b><span>' + esc(l) + '</span></div>';
    };
    var V = { r: 0, c: 0, rows: [] };
    function build(friends) {
      var rows = [];
      if (P.top.length)
        rows.push({
          title: 'MOST PLAYED',
          cnt: P.top.length + ' games',
          kind: 'game',
          h: HG,
          items: P.top,
          hf: function (g) {
            return g.hours + ' h';
          }
        });
      if (P.recent.length)
        rows.push({
          title: 'RECENTLY PLAYED',
          cnt: P.recent.length + ' games',
          kind: 'game',
          h: HG,
          items: P.recent,
          hf: function (g) {
            return g.hours2w ? g.hours2w + ' h · 2 weeks' : agoText(g.last);
          }
        });
      if (friends && friends.length)
        rows.push({ title: 'FRIENDS ONLINE', cnt: friends.length + ' online', kind: 'friend', h: HF, items: friends });
      V.rows = rows;
      V.r = Math.min(V.r, Math.max(0, rows.length - 1));
      V.c = Math.min(V.c, Math.max(0, (rows[V.r] ? rows[V.r].items.length : 1) - 1));
    }
    build(opts.friends);
    V.setFriends = build;

    function gameTile(g, row, on) {
      return (
        '<div class="pv-g sv-g' +
        (on ? ' on' : '') +
        '" data-id="' +
        g.id +
        '"><div class="sv-c">' +
        img(g.cover, g.header) +
        '<div class="sv-n">' +
        esc(g.name) +
        '</div><div class="pv-b">' +
        esc(row.hf(g)) +
        '</div></div></div>'
      );
    }
    function friendTile(f, on) {
      return (
        '<div class="pv-g sv-g fr-t' +
        (on ? ' on' : '') +
        '" data-id="f' +
        f.id +
        '" data-fid="' +
        f.id +
        '"><div class="sv-c">' +
        img(f.avatar) +
        '</div><div class="pv-h">' +
        esc(f.name) +
        '</div><div class="fr-ts' +
        (f.game ? ' g' : '') +
        '">' +
        esc(f.game || f.stateText) +
        '</div></div>'
      );
    }
    V.html = function () {
      var status = P.game ? 'Playing ' + P.game : P.stateText;
      var dot = P.game
        ? 'game'
        : P.state === 0 || P.state === 7
          ? 'off'
          : P.state === 2
            ? 'busy'
            : P.state === 3 || P.state === 4
              ? 'away'
              : 'on'; // green: in game, blue: online, red: busy, yellow: away, gray: offline/invisible
      var days = Math.round(P.hoursTotal / 24);
      var stats = P.privateGames
        ? '<div class="pf-s"><b>Private</b><span>Game details are hidden</span></div>'
        : stat(P.games, 'Games') +
          stat(P.hoursTotal.toLocaleString() + ' h', days >= 2 ? 'Playtime · ' + days + ' days' : 'Playtime') +
          stat(P.backlog, 'Never played') +
          (P.wishlist != null ? stat(P.wishlist, 'On wishlist') : '');
      // The own profile (opts.fullBg) has no box: its background lies behind the whole page (profile-backdrop.js).
      // In the window of a friend the banner is shaded in the background color of the theme (--fade)
      var bg = opts.fullBg
        ? ' open"'
        : P.banner
          ? ' has-bg" style="background-image:linear-gradient(90deg,color-mix(in srgb,var(--fade) 90%,transparent) 0%,color-mix(in srgb,var(--fade) 55%,transparent) 42%,color-mix(in srgb,var(--fade) 12%,transparent) 100%),linear-gradient(0deg,color-mix(in srgb,var(--fade) 50%,transparent),transparent 45%),url(\'' +
            esc(P.banner) +
            '\')"'
          : '"';
      var shift = 0;
      if (opts.scroll) {
        var cum = opts.h0 || 250;
        for (var i = 0; i <= V.r && i < V.rows.length; i++) cum += V.rows[i].h;
        shift = Math.max(0, cum - (opts.view || 900));
      }
      V.shift = shift;
      return (
        '<div class="sv-in" style="transform:translateY(' +
        -shift +
        'px)"><div class="pf-head' +
        bg +
        '>' +
        img(P.avatar) +
        '<div class="pf-id"><h2>' +
        esc(P.name) +
        '</h2><div class="pf-sub"><i class="pf-dot ' +
        dot +
        '"></i>' +
        esc(status) +
        '</div>' +
        (opts.own
          ? '<button class="pf-chg" data-pa="status"><b class="kk">X</b>Change status</button>' +
            '<button class="pf-chg" data-pa="friends"><b class="kk w">RT</b>Friends</button>'
          : '') +
        '</div>' +
        (P.level != null ? '<div class="pf-lv"><div>' + P.level + '<small>LEVEL</small></div></div>' : '') +
        '</div><div class="pf-stats">' +
        stats +
        '</div>' +
        '<div class="pf-sc"><div' +
        (Iris.app.irisAnim && irisAnim() ? ' class="anim-in"' : '') +
        '>' +
        V.rows
          .map(function (row, ri) {
            var pitch = row.kind === 'friend' ? 168 : 188;
            var off = ri === V.r ? Math.max(0, Math.min(V.c - 7, row.items.length - 9)) : 0;
            return (
              '<div class="pf-row" style="height:' +
              row.h +
              'px"><div class="pf-rt"><b>' +
              esc(row.title) +
              '</b><i></i><span>' +
              esc(row.cnt || '') +
              '</span></div><div class="sv-track" style="transform:translateX(' +
              -off * pitch +
              'px)">' +
              row.items
                .map(function (it, ci) {
                  var on = ri === V.r && ci === V.c;
                  return row.kind === 'friend' ? friendTile(it, on) : gameTile(it, row, on);
                })
                .join('') +
              '</div></div>'
            );
          })
          .join('') +
        '</div></div></div>'
      );
    };
    // true = the view must be redrawn
    V.act = function (a) {
      if (!V.rows.length) return false;
      var row = V.rows[V.r];
      if (a === 'left') V.c = Math.max(0, V.c - 1);
      else if (a === 'right') V.c = Math.min(row.items.length - 1, V.c + 1);
      else if (a === 'up') {
        V.r = Math.max(0, V.r - 1);
        V.c = Math.min(V.c, V.rows[V.r].items.length - 1);
      } else if (a === 'down') {
        V.r = Math.min(V.rows.length - 1, V.r + 1);
        V.c = Math.min(V.c, V.rows[V.r].items.length - 1);
      } else if (a === 'a') {
        var it = row.items[V.c];
        if (it) {
          if (row.kind === 'friend') {
            if (opts.onFriend) opts.onFriend(it);
          } else if (opts.onGame) opts.onGame(it.id);
        }
        return true;
      } else return false;
      return true;
    };
    return V;
  }

  function profileScreen(id, name) {
    var scr = {},
      P = null,
      E = '',
      PV = null;
    scr.build = function (r) {
      r.innerHTML =
        '<div class="mg-box"><div class="mg-t">PROFILE</div><div class="mg-sub">' +
        esc(name || '') +
        '</div><div id="pfb" class="pf-ov" style="height:760px;overflow:hidden"></div>' +
        UI.foot([
          ['A', 'Open game'],
          ['B', 'Back']
        ]) +
        '</div>';
      scr.update();
    };
    scr.update = function () {
      var b = document.getElementById('pfb');
      if (!b) return;
      irisMorph(b, E ? '<div class="sv-empty">' + esc(E) + '</div>' : !P ? '<div class="sv-empty">Loading…</div>' : PV.html());
    };
    scr.click = function (e) {
      var g = e.target.closest('.sv-g');
      if (g && g.dataset.id && !g.dataset.fid) openGame(+g.dataset.id);
    };
    scr.act = function (a) {
      if (a === 'b') {
        UI.close();
        return;
      }
      if (PV && PV.act(a)) scr.update();
    };
    invoke('steam_profile', { id: id }).then(function (r) {
      if (scr.dead) return;
      if (err(r)) E = err(r);
      else {
        P = r;
        PV = profileBody(P, {
          scroll: true,
          view: 760,
          h0: 270,
          onGame: function (gid) {
            openGame(gid);
          }
        });
      }
      scr.update();
    });
    return scr;
  }

  function profileView() {
    var V = { P: null, E: '', PV: null, fl: [] },
      mine = ++K.token;
    function draw() {
      var h = '<div class="sv-view pf-view"><div class="pf" id="pfmain">';
      if (!A.loggedIn) h += needLogin('Sign in to see your Steam profile, level and playtime.');
      else if (V.E) h += '<div class="sv-empty">' + esc(V.E) + '</div>';
      else if (!V.P) h += '<div class="sv-empty">Loading…</div>';
      else h += V.PV.html();
      irisMorph(sec, h + '</div></div>');
      var back = window.irisProfileBg;
      if (back) {
        if (!A.loggedIn || V.E) back.clear();
        else if (V.P) back.set(V.P, V.PV.shift); // while loading, the picture of the last visit stays
      }
    }
    V.draw = draw;
    function open(f) {
      UI.open(profileScreen(f.id, f.name));
    }
    V.start = function (force) {
      V.P = null;
      V.E = '';
      V.PV = null;
      draw();
      if (!A.loggedIn) return;
      invoke('steam_profile', { force: !!force }).then(function (r) {
        if (mine !== K.token) return;
        if (Iris.app.irisEnter) Iris.app.irisEnter();
        if (err(r)) V.E = err(r);
        else {
          V.P = r;
          V.PV = profileBody(r, {
            own: true,
            scroll: true,
            view: 830,
            h0: 366,
            fullBg: true,
            friends: V.fl,
            onGame: function (id) {
              openGame(id);
            },
            onFriend: open
          });
        }
        draw();
      });
      // Friends who are online (comes independently of the profile; if the list is missing, the row simply does not exist)
      invoke('steam_friends').then(function (r) {
        if (mine !== K.token || err(r)) return;
        V.fl = (r.friends || [])
          .filter(function (f) {
            return f.game || f.state;
          })
          .slice(0, 14);
        if (V.PV) {
          V.PV.setFriends(V.fl);
          if (!UI.depth()) draw();
        }
      });
    };
    V.act = function (a) {
      if (!A.loggedIn) {
        if (a === 'a')
          signIn(function () {
            V.start();
          });
        else if (a === 'b') go('home');
        else if (a === 'y') acctMenu(V);
        return;
      }
      if (a === 'b') {
        go('home');
        return;
      }
      if (a === 'y') {
        acctMenu(V);
        return;
      }
      if (a === 'x') {
        statusMenu(V);
        return;
      }
      if (a === 'rt') {
        go('friends'); // Friends has no tab of its own
        return;
      }
      if (V.PV && V.PV.act(a)) draw();
    };
    V.click = function (e) {
      if (e.target.closest('#svin')) {
        signIn(function () {
          V.start();
        });
        return;
      }
      if (e.target.closest('[data-pa="status"]')) {
        statusMenu(V);
        return;
      }
      if (e.target.closest('[data-pa="friends"]')) {
        go('friends');
        return;
      }
      var g = e.target.closest('.sv-g');
      if (!g) return;
      if (g.dataset.fid) {
        var f = V.fl.filter(function (x) {
          return x.id === g.dataset.fid;
        })[0];
        if (f) open(f);
      } else openGame(+g.dataset.id);
    };
    return V;
  }
  // Set your own status (applies to the whole account, so also to the Steam client on the PC)
  function statusMenu(V) {
    var cur = V && V.P ? V.P.state : null;
    var items = [
      ['Online', 'online', 1, ''],
      ['Away', 'away', 3, ''],
      ['Busy', 'busy', 2, ''],
      ['Invisible', 'invisible', 7, ' · friends see you offline'],
      ['Offline', 'offline', 0, ' · Iris then shows no friend status']
    ].map(function (s) {
      return [
        (cur === s[2] ? '✓ ' : '') + s[0] + s[3],
        function () {
          invoke('steam_status', { status: s[1] }).then(function (r) {
            if (err(r)) {
              toast(err(r));
              return;
            }
            toast('Status: ' + s[0]);
            V.start(true);
          });
        }
      ];
    });
    menu('STEAM', 'Set your status', items);
  }
  function acctMenu(V) {
    var items = [];
    if (A.loggedIn) {
      if (V.P)
        items.push([
          'Set status…',
          function () {
            statusMenu(V);
          }
        ]);
      items.push([
        'Refresh',
        function () {
          V.start(true);
        }
      ]);
      items.push([
        'Open my profile on Steam',
        function () {
          invoke('open_external', { url: 'https://steamcommunity.com/profiles/' + A.steamid });
        }
      ]);
      items.push([
        'Sign out (' + (A.name || 'account') + ')',
        function () {
          invoke('steam_logout').then(function () {
            toast('Signed out');
            V.start();
          });
        }
      ]);
    } else
      items.push([
        'Sign in with QR code',
        function () {
          signIn(function () {
            V.start();
          });
        }
      ]);
    menu('STEAM', 'Account', items);
  }

  K.profileScreen = profileScreen;
  K.acctMenu = acctMenu;
  K.views.profile = profileView;
})();
