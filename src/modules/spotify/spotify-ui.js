// Spotify in the Iris UI: holds the state from the main process (spotify.js, event 'spotify-state'),
// shows the "now playing" pill in the top bar and offers helpers for Settings and the guide menu:
//   irisSpotify.state()          current state
//   irisSpotify.onChange(fn)     fn(state) on every change
//   irisSpotify.control(op)      play | pause | toggle | next | prev | like … (errors as a toast)
//   irisSpotify.askClientId(cb)  enter the client ID (on-screen keyboard)
//   irisSpotify.login()          open the sign-in in the Iris browser
// Connected through Iris.mods (util.js): music card in the guide menu, game start, menu music silent (musicBusy), category in Settings.
// When music plays on Spotify, Iris' menu music pauses.
(function () {
  // from other files of the UI (namespace Iris, see util.js)
  var { esc } = Iris.util;
  var { go, toast, save } = Iris.app;

  // Own settings: add the defaults (Reset in Settings uses DEF)
  var DEF = Iris.app.DEF,
    S0 = Iris.app.S;
  if (DEF.spGame === undefined) DEF.spGame = 0; // on game start: 0 keep playing, 1 quieter, 2 pause
  if (DEF.spBar === undefined) DEF.spBar = 0; // pill at the top: 0 on, 1 off
  if (S0.spGame == null) S0.spGame = 0;
  if (S0.spBar == null) S0.spBar = 0;
  // Spotify on game start: formerly "quieter" was the default. Switch to "keep playing" once (after that your own choice applies)
  if (S0.spMig !== 1) {
    S0.spGame = 0;
    S0.spMig = 1;
    save();
  }

  var N = window.irisNative;
  if (!N) return;
  var invoke = N.invoke;
  var ST = { status: 'setup', configured: false, player: null, user: null };
  var subs = [];

  // ---------- Pill in the top bar ----------
  var head = document.querySelector('header');
  var pill = document.createElement('span');
  pill.className = 'sp-pill';
  pill.id = 'sppill';
  pill.hidden = true;
  if (head) head.insertBefore(pill, head.firstChild); // top left
  var pillKey = '';
  // The pill gets exactly the space between the left edge and the navigation (centered, absolute); if it is not enough for the title,
  // only cover and equalizer remain (.mini), with even less it disappears.
  function fitPill() {
    if (pill.hidden) return;
    var nav = document.querySelector('header .navwrap'),
      st = document.getElementById('stage');
    if (!nav || !st) return;
    var k = st.getBoundingClientRect().width / 1920 || 1;
    var avail = (nav.getBoundingClientRect().left - pill.getBoundingClientRect().left) / k - 24; // distance to the navigation
    pill.classList.toggle('mini', avail < 230); // for fewer than ~8 letters rather no text at all
    pill.style.maxWidth = Math.max(0, Math.floor(avail)) + 'px';
    pill.style.visibility = avail < 70 ? 'hidden' : '';
  }
  window.addEventListener('resize', fitPill);
  // View switched (Stores → Spotify and back): show or hide the pill
  var stg = document.getElementById('stage');
  if (stg && window.MutationObserver)
    new MutationObserver(function () {
      drawPill();
    }).observe(stg, { attributes: true, attributeFilter: ['data-sub', 'data-view'] });
  function drawPill() {
    var st = document.getElementById('stage');
    var inView = !!(st && st.dataset.view === 'media'); // the music view (MEDIA tab) shows the song at the bottom itself
    var p = ST.player,
      on = !!(p && window.irisSpotifyCard.shown(ST) && !(Iris.app.S && Iris.app.S.spBar === 1) && !inView);
    pill.hidden = !on;
    if (!on) {
      pillKey = '';
      return;
    }
    var key = p.id + '|' + p.playing + '|' + p.art;
    if (key === pillKey) {
      fitPill();
      return;
    }
    pillKey = key;
    pill.classList.toggle('on', !!p.playing);
    pill.innerHTML =
      (p.art ? '<img alt="" src="' + esc(p.art) + '">' : '<i class="sp-note">♪</i>') +
      (p.playing
        ? '<span class="sp-eq" aria-hidden="true"><b></b><b></b><b></b></span>'
        : '<span class="sp-paused" aria-hidden="true">❚❚</span>') +
      '<span class="sp-pt">' +
      esc(p.title) +
      '<em> · ' +
      esc(p.artist) +
      '</em></span>';
    pill.title = p.title + ' · ' + p.artist;
    fitPill();
  }

  function update(s) {
    if (!s || typeof s.status !== 'string') return;
    var was = ST.status;
    ST = s;
    drawPill();
    if (was === 'waiting' && s.status === 'ready') {
      // just signed in (in the Iris browser)
      toast('Spotify connected' + (s.user ? ' as ' + s.user.name : '') + (s.user && !s.user.premium ? ' · controls need Premium' : ''));
      if (Iris.app.view === 'browser' && Iris.app.go) go('settings');
    }
    if (Iris.app.view === 'settings' && window.irisSettings && (was !== s.status || !s.player)) irisSettings.render(); // status row in Settings → Spotify
    subs.forEach(function (fn) {
      try {
        fn(s);
      } catch (e) {}
    });
  }
  N.listen('spotify-state', update);
  invoke('spotify_state').then(update);

  function control(op, arg) {
    return invoke('spotify_control', { op: op, arg: arg }).then(function (r) {
      if (r && r.error) toast(r.error);
      else update(r);
      return r;
    });
  }

  function askClientId(cb) {
    var K = window.irisViewKit;
    if (!K || !K.askText) return;
    K.askText(
      'SPOTIFY',
      'Client ID of your app (developer.spotify.com → Dashboard → your app → Settings). Redirect URI there: ' + (ST.redirect || ''),
      '',
      'Save',
      function (t) {
        if (!t) {
          if (cb) cb(false);
          return;
        }
        invoke('spotify_client', { clientId: t }).then(function (r) {
          if (r && r.error) {
            toast(r.error);
            if (cb) cb(false);
            return;
          }
          update(r);
          toast('Client ID saved · now sign in');
          if (cb) cb(true);
        });
      }
    );
  }
  function login() {
    return invoke('spotify_login').then(function (r) {
      if (r && r.error) toast(r.error);
      else toast('Sign in to Spotify in the browser, Iris continues by itself');
      return r;
    });
  }

  window.irisSpotify = {
    state: function () {
      return ST;
    },
    onChange: function (fn) {
      subs.push(fn);
    },
    control: control,
    refresh: function () {
      return invoke('spotify_refresh').then(update);
    },
    askClientId: askClientId,
    login: login,
    redraw: function () {
      pillKey = '';
      drawPill();
    }
  };

  // ---------- Category in Settings (formerly in settings.js) ----------
  function spText() {
    var s = ST;
    if (!s.configured) return 'Not set up';
    if (s.status === 'waiting') return 'Waiting for the sign-in in the browser…';
    if (s.status === 'signin') return 'Not signed in';
    if (s.status === 'error') return s.error || 'Something went wrong';
    if (s.status === 'connecting') return 'Connecting…';
    return (
      'Signed in as ' + (s.user ? s.user.name : 'you') + (s.user && !s.user.premium ? ' · Free (controls need Premium)' : ' · Premium')
    );
  }
  function spSigned() {
    return /^(ready|connecting|error)$/.test(ST.status);
  }
  function settings() {
    return {
      l: 'Spotify',
      rows: [
        { t: 'info', l: 'Status', v: spText() },
        {
          k: 'spredir',
          t: 'action',
          l: 'Redirect URI',
          d: (ST.redirect || 'http://127.0.0.1:43821/callback') + '  ·  paste it in your Spotify app under Redirect URIs',
          b: ['Copy']
        },
        {
          k: 'spclient',
          t: 'action',
          l: 'Spotify app',
          d: ST.configured
            ? 'Client ID is set'
            : 'Create an app on developer.spotify.com (Web API), add the Redirect URI above and enter its client ID here',
          b: [ST.configured ? 'Change' : 'Enter ID', 'Open dashboard']
        },
        {
          k: 'splogin',
          t: 'action',
          l: 'Account',
          d: spSigned()
            ? 'Iris shows and controls what plays on your Spotify devices'
            : 'Sign in once in the Iris browser; Iris remembers it (stored encrypted on this PC)',
          b: [spSigned() ? 'Sign out' : 'Sign in'],
          off: !ST.configured,
          offMsg: 'Enter the client ID first'
        },
        {
          k: 'spGame',
          t: 'choice',
          l: 'When a game starts',
          d: 'What happens to the music while you play (back to normal when the game ends). Change the volume yourself with LT/RT in the Guide menu',
          o: ['Keep playing', 'Quieter', 'Pause']
        },
        {
          k: 'spBar',
          t: 'choice',
          l: 'Now playing in the top bar',
          d: 'Shows the song where the controller name usually is',
          o: ['On', 'Off']
        },
        {
          k: 'spforget',
          t: 'action',
          l: 'Forget Spotify',
          d: 'Removes the sign-in and the client ID from this PC',
          b: ['Forget'],
          danger: [true],
          confirm: true,
          off: !ST.configured,
          offMsg: 'Spotify is not set up'
        }
      ]
    };
  }
  // Actions of the rows; true = done (Settings redraws), 'stay' = done, do not redraw
  function settingRun(r, j, again) {
    switch (r.k) {
      case 'spredir':
        invoke('spotify_copy_redirect').then(function (x) {
          toast(x && x.error ? x.error : 'Redirect URI copied · paste it with Ctrl+V');
        });
        return 'stay';
      case 'spclient':
        if (j === 1) {
          invoke('spotify_dashboard');
          return 'stay';
        }
        askClientId(function () {
          again();
        });
        return 'stay';
      case 'splogin':
        if (spSigned())
          invoke('spotify_signout').then(function () {
            toast('Signed out of Spotify');
          });
        else login();
        return true;
      case 'spforget':
        invoke('spotify_forget').then(function () {
          toast('Spotify forgotten');
        });
        return true;
    }
    return false;
  }

  // ---------- Row and pages in the guided setup (setup.js): one instruction at a time ----------
  var DASH = 'https://developer.spotify.com/dashboard';
  function setupSignIn(ctx) {
    return {
      kick: 'Spotify · Sign in',
      title: 'Sign in\nto Spotify',
      text: 'The sign-in opens in the Iris browser on this PC. Iris continues by itself afterwards.',
      view: function () {
        if (spSigned())
          return {
            html: '<div class="su-ok">✓ ' + esc(spText()) + '</div>',
            items: [{ label: 'Done', primary: true, run: ctx.top }]
          };
        return {
          items: [
            {
              label: 'Sign in',
              primary: true,
              run: function () {
                var since = Date.now(),
                  seen = false;
                login();
                // back to the setup once signed in, or when the browser is left again
                ctx.suspend(function () {
                  if (Iris.app.view === 'browser') seen = true;
                  return spSigned() || (seen ? Iris.app.view !== 'browser' : Date.now() - since > 6000);
                });
              }
            }
          ]
        };
      }
    };
  }
  function setupId(ctx) {
    return {
      kick: 'Spotify · 3 of 3',
      title: 'The Client ID',
      text: 'Open the settings of your app and copy the Client ID.',
      view: function () {
        var done = !!ST.configured;
        var enter = {
          label: done ? 'Change the Client ID' : 'Enter the Client ID',
          primary: !done,
          run: function () {
            askClientId(function (ok) {
              if (ok) ctx.push(setupSignIn(ctx));
            });
          }
        };
        var list = done
          ? [
              {
                label: 'Continue',
                primary: true,
                run: function () {
                  ctx.push(setupSignIn(ctx));
                }
              },
              enter
            ]
          : [enter];
        return { html: (done ? '<div class="su-ok">✓ A Client ID is set</div>' : '') + Iris.setup.phoneHint(), items: list };
      }
    };
  }
  function setupRedirect(ctx) {
    return {
      kick: 'Spotify · 2 of 3',
      title: 'The redirect\naddress',
      text: 'In the app form, enter exactly this Redirect URI, tick “Web API” and save.',
      view: function () {
        return {
          html: '<div class="su-how"><code>' + esc(ST.redirect || 'http://127.0.0.1:43821/callback') + '</code></div>',
          items: [
            {
              label: 'Next',
              primary: true,
              run: function () {
                ctx.push(setupId(ctx));
              }
            }
          ]
        };
      }
    };
  }
  function setupOpen(ctx) {
    if (ST.configured) return ctx.push(spSigned() ? setupSignIn(ctx) : setupId(ctx));
    ctx.push({
      kick: 'Spotify · 1 of 3',
      title: 'Create your\nSpotify app',
      text: 'Spotify needs a free app of your own. Controls need Spotify Premium.',
      view: function () {
        return {
          html: Iris.setup.qrBox(Iris.setup.qr(DASH), 'Scan, sign in and choose <b>Create app</b>.<br>Name and description are up to you.'),
          items: [
            {
              label: 'Next',
              primary: true,
              run: function () {
                ctx.push(setupRedirect(ctx));
              }
            }
          ]
        };
      }
    });
  }
  function setupExtra() {
    return {
      order: 10,
      label: 'Spotify',
      color: '#1ed760',
      desc: 'Music in the guide menu and while you play',
      status: function () {
        if (spSigned()) return { text: '✓ Connected', ok: true };
        return { text: ST.configured ? 'Sign in' : 'Set up · about 3 min' };
      },
      open: setupOpen
    };
  }

  // ---------- Hooks into the core (Iris.mods, util.js) ----------
  var Card = window.irisSpotifyCard;
  Iris.mods.add({
    id: 'spotify',
    setupExtra: setupExtra,
    guideBrowse: function () {
      return Card.shown(ST) ? 'media' : ''; // "Browse music" in the guide menu: the music view (spotify-view.js)
    },
    gameState: function (on) {
      invoke('spotify_game', { on: on, mode: Iris.app.S.spGame });
    },
    musicBusy: function () {
      return !!(ST.player && ST.player.playing);
    },
    settings: settings,
    settingRun: settingRun,
    settingSet: function (r) {
      if (r.k === 'spBar') window.irisSpotify.redraw();
    }
  });
})();
