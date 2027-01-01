// Module Steam online (UI): Steam account and sign-in, the parts of the former steam-ui.js that are Steam's own:
// account state (K.A) and avatar at the top right, QR sign-in (K.signIn; the account row in Settings), the
// "sign in" hint (K.needLogin), store cards (K.gameCard, K.moneyLine) and the Steam tile in the store list.
// The shared frame (window.irisViewKit, menus, text input, tabs) is in src/view-kit.js; the Steam views are in
// steam-store.js, steam-profile.js and steam-friends.js. Main process: main/modules/steam-online.
(function () {
  var K = window.irisViewKit;
  if (!K) return;
  var UI = K.UI,
    invoke = K.invoke,
    listen = K.listen,
    esc = K.esc,
    toast = K.toast,
    img = K.img,
    err = K.err;
  K.tabs.friends = 1; // tabs FRIENDS and PROFILE belong to Steam
  K.tabs.profile = 1;

  // ================= Account =================
  var A = { loggedIn: false, name: '', avatar: '', steamid: '' };
  function setAvatar() {
    var av = document.querySelector('.avatar');
    if (!av) return;
    if (!av.dataset.orig) av.dataset.orig = av.innerHTML;
    av.innerHTML =
      A.loggedIn && A.avatar
        ? '<img src="' + esc(A.avatar) + '" alt="" style="width:100%;height:100%;border-radius:inherit;object-fit:cover">'
        : av.dataset.orig;
  }
  function applyState(s) {
    if (!s) return;
    var was = A.loggedIn;
    A.loggedIn = !!s.loggedIn;
    A.name = s.name || '';
    A.avatar = s.avatar || '';
    A.steamid = s.steamid || '';
    setAvatar();
    if (window.irisSettings && Iris.app.view === 'settings') window.irisSettings.render(); // Steam account in Settings
    if (A.loggedIn !== was && window.irisSteamChanged) window.irisSteamChanged(s);
    if (A.loggedIn !== was && K.tabs[Iris.app.view] && !UI.depth()) K.render();
  }
  invoke('steam_state').then(applyState);
  listen('steam-state', applyState);
  listen('steam-friends', function () {
    var cur = K.current();
    if (Iris.app.view === 'friends' && cur && cur.refreshFriends) cur.refreshFriends();
  });

  // ================= Store cards =================
  function gameCard(g, on, wish, big) {
    var price = g.discount
      ? '<span class="sv-d">-' + g.discount + '%</span><span>' + esc(g.price) + '</span>'
      : '<span>' + esc(g.price || '') + '</span>';
    return (
      '<div class="sv-g' +
      (on ? ' on' : '') +
      '" data-id="' +
      g.id +
      '"><div class="sv-c">' +
      img(g.cover, g.header) +
      '<div class="sv-n">' +
      esc(g.name) +
      '</div>' +
      (wish ? '<i class="sv-w">★</i>' : '') +
      '</div><div class="sv-t">' +
      esc(g.name) +
      '</div><div class="sv-p">' +
      price +
      '</div></div>'
    );
  }
  function moneyLine(d) {
    return d.discount
      ? '<span class="sv-d" style="font-size:26px">-' + d.discount + '%</span><span>' + esc(d.price) + '</span><s>' + esc(d.old) + '</s>'
      : '<span>' + esc(d.price || '') + '</span>';
  }

  // ================= Sign-in (QR) =================
  function loginScreen(done) {
    var scr = {},
      S = { qr: '', state: 'wait', msg: '' };
    function textFor() {
      switch (S.state) {
        case 'scanned':
          return 'Confirm the sign-in on your phone…';
        case 'connecting':
          return 'Connecting to Steam…';
        case 'timeout':
          return 'The code expired. Press A for a new one.';
        case 'error':
          return (S.msg || 'Sign-in failed') + ' · Press A to retry';
        default:
          return S.qr ? 'Waiting for you to scan…' : 'Getting a code…';
      }
    }
    scr.build = function (r) {
      r.innerHTML =
        '<div class="mg-box"><div class="mg-t">STEAM SIGN-IN</div><div class="mg-sub">Scan with your phone</div><div class="qr">' +
        '<div class="qr-img" id="qrimg"></div><div><div class="qr-t">1. Open the <b>Steam</b> app on your phone<br>2. Tap the <b>Steam Guard</b> shield and choose <b>Sign in with QR</b><br>3. Scan this code and confirm<br><br>Your password is never entered in Iris.</div><div class="qr-s" id="qrs"></div></div></div>' +
        UI.foot([
          ['A', 'New code'],
          ['B', 'Cancel']
        ]) +
        '</div>';
      scr.update();
    };
    scr.update = function () {
      var i = document.getElementById('qrimg'),
        s = document.getElementById('qrs');
      if (i)
        i.innerHTML =
          S.qr && S.state !== 'timeout' ? '<img src="' + S.qr + '" alt="QR code">' : S.state === 'timeout' ? 'Expired' : 'Loading…';
      if (s) s.textContent = textFor();
    };
    function start() {
      S.qr = '';
      S.state = 'wait';
      scr.update();
      invoke('steam_login_qr').then(function (r) {
        if (err(r)) {
          S.state = 'error';
          S.msg = err(r);
          scr.update();
        }
      });
    }
    scr.onAuth = function (m) {
      if (scr.dead || !m) return;
      if (m.state === 'qr') {
        S.qr = m.qr;
        if (S.state === 'wait' || S.state === 'timeout' || S.state === 'error') S.state = 'wait';
      } else {
        S.state = m.state;
        S.msg = m.msg || '';
      }
      if (m.state === 'ok') {
        UI.close();
        toast('Signed in' + (m.saved === false ? ' (not saved on this PC)' : ''));
        if (done) setTimeout(done, 200);
        return;
      }
      scr.update();
    };
    authScreen = scr;
    scr.act = function (a) {
      if (a === 'b') {
        invoke('steam_login_cancel');
        UI.close();
        return;
      }
      if (a === 'a' && (S.state === 'timeout' || S.state === 'error' || (S.state === 'wait' && S.qr))) start();
    };
    scr.dispose = function () {
      invoke('steam_login_cancel');
    };
    scr.start = start;
    return scr;
  }
  // One listener for all sign-in windows (no stacking on every open)
  var authScreen = null;
  listen('steam-auth', function (m) {
    if (authScreen && !authScreen.dead) authScreen.onAuth(m);
  });
  function signIn(done) {
    var s = loginScreen(done);
    UI.open(s);
    s.start();
  }

  function needLogin(what) {
    return '<div class="sv-empty">' + esc(what) + '<br><button class="sv-btn foc" id="svin">Sign in with QR code</button></div>';
  }

  // ---------- Step of the guided setup (setup.js): the same QR sign-in, on the page itself ----------
  function setupStep() {
    var qr = '',
      msg = '',
      busy = false,
      ctx = null,
      me = {
        onAuth: function (m) {
          if (!busy || !m) return;
          if (m.state === 'qr') {
            qr = m.qr;
            msg = '';
          } else if (m.state === 'ok') {
            busy = false;
            Iris.app.toast('Signed in' + (m.saved === false ? ' (not saved on this PC)' : ''));
          } else if (m.state === 'scanned') msg = 'Confirm the sign-in on your phone…';
          else if (m.state === 'connecting') msg = 'Connecting to Steam…';
          else {
            busy = false;
            qr = '';
            msg = m.state === 'timeout' ? 'The code expired.' : m.msg || 'Sign-in failed';
          }
          if (ctx) ctx.redraw();
        }
      };
    function start() {
      busy = true;
      qr = '';
      msg = 'Getting a code…';
      authScreen = me;
      ctx.redraw();
      invoke('steam_login_qr').then(function (r) {
        if (!err(r)) return;
        busy = false;
        msg = err(r);
        ctx.redraw();
      });
    }
    return {
      order: 40,
      label: 'Steam',
      title: 'Sign in\nto Steam',
      text: 'For your friends, your wishlist and the games you own. Your password is never entered in Iris.',
      skip: true,
      leave: function () {
        if (busy) invoke('steam_login_cancel');
        busy = false;
        qr = msg = '';
      },
      view: function (c) {
        ctx = c;
        if (A.loggedIn)
          return {
            html: '<div class="su-ok">✓ Signed in as ' + esc(A.name || 'your account') + '</div>',
            items: [{ label: 'Continue', primary: true, run: c.next }]
          };
        var html = busy
          ? Iris.setup.qrBox(
              qr,
              '1 · Open the Steam app on your phone<br>2 · Steam Guard → Sign in with QR<br>3 · Scan this code and confirm'
            )
          : '';
        if (msg) html += '<div class="su-note">' + esc(msg) + '</div>';
        var list = busy ? [] : [{ label: 'Show QR code', primary: true, run: start }];
        list.push({ label: 'Later', primary: busy, run: c.next });
        return { html: html, items: list };
      }
    };
  }

  K.A = A;
  K.gameCard = gameCard;
  K.moneyLine = moneyLine;
  K.signIn = signIn;
  K.needLogin = needLogin;

  // Steam as a tile in the store list (store-hub.js; formerly fixed in its STORES)
  K.steamHooks = { id: 'steam-online' }; // one Iris.mods entry for the whole module; steam-library.js adds its hooks
  Iris.mods.add(
    Object.assign(K.steamHooks, {
      setupStep: setupStep,
      // Row in Settings → Steam & Artwork (formerly fixed in settings.js)
      accountSettings: function () {
        return [
          {
            k: 'steam',
            t: 'action',
            l: 'Steam account',
            d: A.loggedIn ? 'Signed in as ' + (A.name || 'your account') : 'Sign in to see friends, your wishlist and the games you own',
            b: [A.loggedIn ? 'Sign out' : 'Sign in']
          }
        ];
      },
      settingRun: function (r, j, again) {
        if (r.k !== 'steam') return false;
        if (A.loggedIn)
          invoke('steam_logout').then(function () {
            Iris.app.toast('Signed out');
            again();
          });
        else
          signIn(function () {
            again();
          });
        return true;
      },
      stores: function () {
        return {
          id: 'steam',
          order: 10,
          view: 'store',
          name: 'Steam',
          c: ['#0E1B2E', '#2A5D8C'],
          sub: function () {
            return A.loggedIn
              ? 'Signed in as ' + (A.name || 'you') + ' · specials, top sellers and your wishlist'
              : 'Specials, top sellers, new releases and your wishlist';
          }
        };
      }
    })
  );
})();
