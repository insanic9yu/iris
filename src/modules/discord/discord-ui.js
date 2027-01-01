// Iris – Discord overlay: voice channel, members (who is talking), microphone/sound, channel choice, volume per person.
// The main process (discord.js) talks to the local Discord client; only display and controls run here.
// Input: own layer 'discord-overlay' (priority 650, above power and guide menu). The overlay is opened from
// Settings (category "Discord") and from the guide menu without a game ("Discord"); the guide menu also has its own
// area (discord-guide.js). Connected through Iris.mods (util.js): menuRun, Guide/Power, category in Settings.
(function () {
  // from other files of the UI (namespace Iris, see util.js)
  var { esc } = Iris.util;
  var { closeLaunch, toast } = Iris.app;
  var { irisInput } = Iris.input;

  var N = window.irisNative,
    UI = window.irisUI;
  if (!N || !UI) return;
  var invoke = N.invoke,
    listen = N.listen;
  var stage = document.getElementById('stage');

  var root = null; // overlay element while it is open
  var view = ''; // connecting | error | setup | servers | channels | voice
  var foc = 0; // selected row
  var st = null; // last state from the main process (discord_state)
  var msg = '',
    fatalErr = false;
  var guilds = [],
    chans = [],
    guild = null;
  var occ = {}; // server ID → { channels: [{ name, members }] }: who is in which channel right now (only occupied ones)
  var scan = false; // the overview is being fetched right now
  var joining = false; // joining a channel, the channel comes shortly as an event
  var onClose = null;

  function apply(s) {
    if (s && typeof s.status === 'string') {
      st = s;
      if (Iris.app.view === 'settings' && window.irisSettings) irisSettings.render(); // Status in Settings → Discord
    }
  }
  function members() {
    return st && st.members ? st.members : [];
  }

  // ---------- Layout ----------
  function pill(on, yes, no) {
    return '<span class="dc-pill' + (on ? '' : ' off') + '">' + (on ? yes : no) + '</span>';
  }
  function headHTML() {
    var sub = '',
      pills = '';
    if (view === 'voice') sub = st && st.channel ? '# ' + st.channel.name : 'Joining…';
    else if (view === 'servers') sub = 'Choose a server';
    else if (view === 'channels') sub = guild ? guild.name : '';
    else if (view === 'setup') sub = 'Set up';
    else if (view === 'error') sub = 'Not connected';
    else sub = st && st.status === 'authorizing' ? 'Waiting for you…' : 'Connecting…';
    if ((view === 'voice' || view === 'servers' || view === 'channels') && st) {
      pills = '<div class="dc-pills">' + pill(!st.mute, 'Mic on', 'Mic muted') + pill(!st.deaf, 'Sound on', 'Deafened') + '</div>';
    }
    return '<div class="dc-tt"><div class="dc-t"><i></i>DISCORD</div><div class="dc-sub">' + esc(sub) + '</div></div>' + pills;
  }
  function row(i, inner, cls) {
    return '<div class="dc-r' + (cls || '') + (i === foc ? ' foc' : '') + '" data-i="' + i + '">' + inner + '</div>';
  }
  function memberRow(m, i) {
    var sub = m.self ? 'You' : m.muted ? 'Muted by you' : m.deaf ? 'Sound off' : m.mute ? 'Mic off' : '';
    var flags = (m.mute ? '<i class="dc-f">MIC</i>' : '') + (m.deaf ? '<i class="dc-f">SOUND</i>' : '');
    var vol = m.self
      ? ''
      : '<span class="dc-vol' +
        (m.muted ? ' mu' : '') +
        '"><i style="width:' +
        Math.min(100, m.volume / 2) +
        '%"></i><b>' +
        (m.muted ? 'Muted' : m.volume + '%') +
        '</b></span>';
    return row(
      i,
      '<span class="dc-av"><img src="' +
        esc(m.avatar) +
        '" alt=""></span><span class="dc-n">' +
        esc(m.name) +
        (sub ? '<small>' + sub + '</small>' : '') +
        '</span>' +
        flags +
        vol,
      m.speaking ? ' sp' : ''
    );
  }
  function names(ms) {
    var n = ms
      .slice(0, 3)
      .map(function (m) {
        return m.name;
      })
      .join(', ');
    return ms.length > 3 ? n + ' +' + (ms.length - 3) : n;
  }
  function avatars(ms) {
    return (
      '<span class="dc-avs">' +
      ms
        .slice(0, 5)
        .map(function (m) {
          return '<img src="' + esc(m.avatar) + '" alt="">';
        })
        .join('') +
      '</span>'
    );
  }
  // Server: below it, who is in which channel ("# Gaming: Kai, Mara · # Lobby: Tom")
  function guildRow(g, i) {
    var o = occ[g.id],
      sub = '',
      n = 0;
    if (o) {
      sub = o.channels
        .map(function (c) {
          n += c.members.length;
          return '# ' + c.name + ': ' + names(c.members);
        })
        .join(' · ');
    }
    return row(
      i,
      '<span class="dc-n">' +
        esc(g.name) +
        (sub ? '<small>' + esc(sub) + '</small>' : '') +
        '</span>' +
        (n ? '<span class="dc-cnt">' + n + ' in voice</span>' : '')
    );
  }
  function channelRow(c, i) {
    var ms = c.members || [];
    return row(
      i,
      '<span class="dc-n"># ' +
        esc(c.name) +
        (ms.length ? '<small>' + esc(names(ms)) + '</small>' : '') +
        '</span>' +
        (ms.length ? avatars(ms) + '<span class="dc-cnt">' + ms.length + '</span>' : '')
    );
  }
  function textRow(i, t, cls) {
    return row(i, '<span class="dc-n">' + esc(t) + '</span>', cls);
  }
  function listHTML() {
    var h = '',
      i;
    if (view === 'voice') {
      var ms = members();
      if (!ms.length) h = '<div class="dc-msg">' + (joining || !st || !st.channel ? 'Joining the channel…' : 'Nobody here yet.') + '</div>';
      for (i = 0; i < ms.length; i++) h += memberRow(ms[i], i);
      h += textRow(ms.length, 'Leave channel', ' danger');
    } else if (view === 'servers') {
      if (!guilds.length) h = '<div class="dc-msg">No servers found.</div>';
      for (i = 0; i < guilds.length; i++) h += guildRow(guilds[i], i);
    } else if (view === 'channels') {
      if (!chans.length) h = '<div class="dc-msg">This server has no voice channels you can see.</div>';
      for (i = 0; i < chans.length; i++) h += channelRow(chans[i], i);
    } else if (view === 'setup') {
      h =
        '<div class="dc-msg">Iris talks to the Discord app on this PC. Once, you need an app of your own:' +
        '<ol><li>Open <b>discord.com/developers/applications</b> and create an application.</li>' +
        '<li>Under <b>OAuth2</b> add the redirect <b>http://127.0.0.1</b> and copy the <b>Client ID</b> and <b>Client secret</b>.</li></ol></div>';
    } else if (view === 'error') {
      h = '<div class="dc-msg"><b>' + esc(msg || 'Something went wrong.') + '</b></div>';
    } else {
      h =
        '<div class="dc-msg">' +
        (st && st.status === 'authorizing'
          ? 'Discord is asking you to allow Iris. Confirm it in the Discord app.'
          : 'Connecting to the Discord app…') +
        '</div>';
    }
    return h;
  }
  function footHTML() {
    if (view === 'voice')
      return UI.foot(
        [
          ['A', 'Mute person'],
          ['X', 'Mic'],
          ['Y', 'Sound'],
          ['LT', 'Channel'],
          ['B', 'Close']
        ],
        '◀ ▶ volume'
      );
    if (view === 'servers')
      return UI.foot(
        [
          ['A', 'Open'],
          ['B', st && st.channel ? 'Back' : 'Close']
        ],
        scan ? 'Checking who is in voice…' : ''
      );
    if (view === 'channels')
      return UI.foot([
        ['A', 'Join'],
        ['B', 'Back']
      ]);
    if (view === 'setup')
      return UI.foot([
        ['A', st && st.configured ? 'Change' : 'Set up'],
        ['Y', 'Forget Discord'],
        ['B', 'Close']
      ]);
    if (view === 'error')
      return UI.foot([
        ['A', 'Try again'],
        ['X', 'Set up again'],
        ['B', 'Close']
      ]);
    return UI.foot([['B', 'Close']]);
  }
  function render() {
    if (!root) return;
    document.getElementById('dch').innerHTML = headHTML();
    var l = document.getElementById('dcl');
    if (Iris.morph.irisMorph) Iris.morph.irisMorph(l, listHTML());
    else l.innerHTML = listHTML();
    document.getElementById('dcf').innerHTML = footHTML();
    var f = l.querySelector('.foc');
    if (f && f.scrollIntoView) f.scrollIntoView({ block: 'nearest' });
    l.classList.toggle('more', l.scrollHeight - l.scrollTop - l.clientHeight > 6); // it continues below
  }
  function count() {
    if (view === 'voice') return members().length + 1;
    if (view === 'servers') return guilds.length;
    if (view === 'channels') return chans.length;
    return 0;
  }

  // ---------- Flows ----------
  function fail(r) {
    view = 'error';
    msg = (r && r.error) || 'Could not reach Discord';
    fatalErr = !!(r && r.fatal);
    foc = 0;
    render();
  }
  function cmd(name, args) {
    return invoke(name, args).then(function (r) {
      if (r && r.error) {
        toast(r.error);
        return null;
      }
      apply(r);
      return r;
    });
  }
  function loadGuilds() {
    view = 'servers';
    guilds = [];
    occ = {};
    foc = 0;
    render();
    invoke('discord_guilds').then(function (r) {
      if (!root || view !== 'servers') return;
      if (r && r.error) {
        fail(r);
        return;
      }
      guilds = r.guilds || [];
      render();
      scanVoice();
    });
  }
  // Fetch in the background who is where in voice; servers with people move up (the selected row stays selected)
  function scanVoice() {
    scan = true;
    render();
    invoke('discord_overview').then(function (r) {
      scan = false;
      if (!root || view !== 'servers') return;
      if (r && !r.error) {
        var keep = guilds[foc] && guilds[foc].id;
        occ = {};
        (r.guilds || []).forEach(function (g) {
          occ[g.id] = g;
        });
        var on = guilds.filter(function (g) {
            return occ[g.id];
          }),
          off = guilds.filter(function (g) {
            return !occ[g.id];
          });
        guilds = on.concat(off);
        foc = Math.max(
          0,
          guilds
            .map(function (g) {
              return g.id;
            })
            .indexOf(keep)
        );
      }
      render();
    });
  }
  function loadChannels(g) {
    guild = g;
    view = 'channels';
    chans = [];
    foc = 0;
    render();
    invoke('discord_channels', { guildId: g.id }).then(function (r) {
      if (!root || view !== 'channels') return;
      if (r && r.error) {
        toast(r.error);
        loadGuilds();
        return;
      }
      chans = r.channels || [];
      render();
    });
  }
  function enterReady() {
    if (st && st.channel) {
      view = 'voice';
      foc = 0;
      render();
    } else loadGuilds();
  }
  function connect() {
    view = 'connecting';
    render();
    invoke('discord_connect').then(function (r) {
      if (!root) return;
      if (r && r.error) {
        fail(r);
        return;
      }
      apply(r);
      enterReady();
    });
  }
  function begin() {
    invoke('discord_state').then(function (s) {
      if (!root) return;
      apply(s);
      if (!s || !s.configured) {
        view = 'setup';
        render();
        return;
      }
      if (s.status === 'ready') {
        enterReady();
        return;
      }
      connect();
    });
  }
  // Enter client ID and secret (on-screen keyboard via the input window of the Steam view)
  function runSetup(after) {
    var K = window.irisViewKit;
    if (!K || !K.askText) {
      toast('Setup is not available');
      return;
    }
    K.askText('DISCORD · CLIENT ID', 'From your application in the Discord developer portal', '', 'Next', function (id) {
      if (!id) return;
      K.askText('DISCORD · CLIENT SECRET', 'OAuth2 → Client secret (it is stored encrypted on this PC)', '', 'Save', function (secret) {
        if (!secret) return;
        invoke('discord_setup', { clientId: id, clientSecret: secret }).then(function (r) {
          if (r && r.error) {
            toast(r.error);
            return;
          }
          apply(r);
          if (root) connect();
          else if (typeof after === 'function') after();
        });
      });
    });
  }
  function setVolume(m, d) {
    var v = Math.max(0, Math.min(200, m.volume + d));
    if (v === m.volume) return;
    m.volume = v;
    render(); // show right away, Discord confirms shortly after
    cmd('discord_user_volume', { userId: m.id, volume: v }).then(render);
  }

  // ---------- Controls ----------
  function handle(a) {
    if (a === 'b') {
      if (view === 'channels') {
        loadGuilds();
        return;
      }
      if (view === 'servers' && st && st.channel) {
        view = 'voice';
        foc = 0;
        render();
        return;
      }
      close();
      return;
    }
    if (view === 'voice') {
      var ms = members(),
        n = ms.length;
      var m = ms[foc];
      if (a === 'up') foc = Math.max(0, foc - 1);
      else if (a === 'down') foc = Math.min(n, foc + 1);
      else if (a === 'left' && m && !m.self) setVolume(m, -10);
      else if (a === 'right' && m && !m.self) setVolume(m, 10);
      else if (a === 'x') cmd('discord_mute').then(render);
      else if (a === 'y') cmd('discord_deafen').then(render);
      else if (a === 'lt') {
        loadGuilds();
        return;
      } else if (a === 'a') {
        if (foc >= n) {
          cmd('discord_leave').then(function () {
            joining = false;
            loadGuilds();
          });
          return;
        }
        if (m.self) cmd('discord_mute').then(render);
        else cmd('discord_user_mute', { userId: m.id, mute: !m.muted }).then(render);
        return;
      }
      render();
    } else if (view === 'servers' || view === 'channels') {
      var c = count();
      if (a === 'up') foc = Math.max(0, foc - 1);
      else if (a === 'down') foc = Math.min(Math.max(0, c - 1), foc + 1);
      else if (a === 'a') {
        if (view === 'servers' && guilds[foc]) {
          loadChannels(guilds[foc]);
          return;
        }
        if (view === 'channels' && chans[foc]) {
          var ch = chans[foc];
          joining = true;
          view = 'voice';
          foc = 0;
          render();
          cmd('discord_join', { channelId: ch.id }).then(function (r) {
            if (r || !root) return; // error: back to the channel list (cmd already reported it)
            joining = false;
            if (guild) loadChannels(guild);
          });
          return;
        }
      }
      render();
    } else if (view === 'setup') {
      if (a === 'a') runSetup();
      else if (a === 'y' && st && st.configured)
        cmd('discord_forget').then(function () {
          toast('Discord forgotten');
          render();
        });
    } else if (view === 'error') {
      if (a === 'a' && st && st.configured && !fatalErr) connect();
      else if (a === 'a' || a === 'x') {
        view = 'setup';
        render();
      }
    }
  }
  irisInput.layer('discord-overlay', 650, function (a) {
    if (!root) return false;
    handle(a);
    return true; // while the overlay is open, every input belongs to it
  });

  function onClick(e) {
    var b = e.target.closest('.mg-foot button');
    if (b) {
      handle(b.dataset.act);
      return;
    }
    var r = e.target.closest('.dc-r');
    if (r) {
      var i = +r.dataset.i;
      if (i === foc) handle('a');
      else {
        foc = i;
        render();
      }
      return;
    }
    if (e.target === root) close();
  }

  // ---------- Opening and closing ----------
  // opts.onClose: called on close (this way the game menu opens again)
  function open(opts) {
    if (root) return;
    onClose = (opts && opts.onClose) || null;
    // The splash screen of a game hides everything else, this overlay too: close it first
    if (Iris.app.lstate === 'in' || Iris.app.lstate === 'run' || Iris.app.lstate === 'load') closeLaunch();
    root = document.createElement('div');
    root.id = 'dcv';
    root.innerHTML =
      '<div class="dc-box"><div class="dc-head" id="dch"></div><div class="dc-list" id="dcl"></div><div id="dcf"></div></div>';
    root.addEventListener('click', onClick);
    stage.appendChild(root);
    view = 'connecting';
    foc = 0;
    joining = false;
    render();
    begin();
  }
  function close(silent) {
    if (!root) return;
    root.remove();
    root = null;
    var cb = onClose;
    onClose = null;
    if (cb && !silent) cb();
  }

  // State from the main process: talking, join/leave, microphone, channel switch, connection loss
  listen('discord-voice-state', function (s) {
    apply(s);
    if (!root) return;
    if (s.status === 'off' && (view === 'voice' || view === 'servers' || view === 'channels')) {
      fail({ error: s.error || 'Discord was closed' });
      return;
    }
    if (view === 'voice') {
      if (s.channel) joining = false;
      else if (!joining) {
        loadGuilds();
        return;
      } // left the channel (e.g. in Discord itself)
      foc = Math.min(foc, members().length);
    }
    render();
  });
  // Fetch the state at start, so Settings shows the status
  invoke('discord_state').then(apply);

  // ---------- Category in Settings (formerly in settings.js) ----------
  function S_() {
    return st || { status: 'off', configured: false, user: null };
  }
  function discordText() {
    var d = S_();
    if (!d.configured) return 'Not set up';
    if (d.status === 'ready') return 'Connected as ' + ((d.user && d.user.name) || 'you');
    if (d.status === 'authorizing') return 'Waiting for your OK in Discord';
    if (d.status === 'connecting') return 'Connecting…';
    return 'Not connected (start the Discord app)';
  }
  function settings() {
    return {
      l: 'Discord',
      rows: [
        { t: 'info', l: 'Status', v: discordText() },
        {
          k: 'discord',
          t: 'action',
          l: 'Voice chat',
          d: 'See who is talking and control your microphone, sound and volumes with the controller',
          b: [S_().configured ? 'Open' : 'Set up']
        },
        {
          k: 'discordforget',
          t: 'action',
          l: 'Forget Discord',
          d: 'Removes the login and the app details from this PC',
          b: ['Forget'],
          danger: [true],
          confirm: true,
          off: !S_().configured,
          offMsg: 'Discord is not set up'
        }
      ]
    };
  }
  // Actions of the rows; true = done (Settings redraws)
  function settingRun(r, j, again) {
    if (r.k === 'discord') {
      open();
      return true;
    }
    if (r.k === 'discordforget') {
      invoke('discord_forget').then(function (s) {
        if (s && typeof s.status === 'string') st = s;
        toast('Discord forgotten');
        again();
      });
      return true;
    }
    return false;
  }

  // ---------- Row and pages in the guided setup (setup.js): one instruction at a time ----------
  var PORTAL = 'https://discord.com/developers/applications';
  function page(ctx, kick, title, text, html, next) {
    return {
      kick: kick,
      title: title,
      text: text,
      view: function () {
        return {
          html: html(),
          items: [
            {
              label: 'Next',
              primary: true,
              run: function () {
                ctx.push(next(ctx));
              }
            }
          ]
        };
      }
    };
  }
  function setupConnect(ctx) {
    var busy = false,
      error = '';
    return {
      kick: 'Discord · Connect',
      title: 'Allow Iris\nin Discord',
      text: 'The Discord app on this PC asks once. Confirm it there; that may need a mouse click.',
      view: function () {
        if (st && st.status === 'ready')
          return { html: '<div class="su-ok">✓ Connected</div>', items: [{ label: 'Done', primary: true, run: ctx.top }] };
        return {
          html: busy ? '<div class="su-note">Waiting for Discord…</div>' : error ? '<div class="su-note">' + esc(error) + '</div>' : '',
          items: [
            {
              label: 'Connect',
              primary: true,
              run: function () {
                if (busy) return;
                busy = true;
                error = '';
                ctx.redraw();
                invoke('discord_connect').then(function (r) {
                  busy = false;
                  if (r && r.error) error = r.error;
                  else apply(r);
                  ctx.redraw();
                });
              }
            }
          ]
        };
      }
    };
  }
  function setupKeys(ctx) {
    return {
      kick: 'Discord · 3 of 3',
      title: 'ID and secret',
      text: 'Under OAuth2, copy the Client ID and the Client secret. The secret is stored encrypted on this PC.',
      view: function () {
        var done = !!(st && st.configured);
        var enter = {
          label: done ? 'Change them' : 'Enter them',
          primary: !done,
          run: function () {
            runSetup(function () {
              ctx.push(setupConnect(ctx));
            });
          }
        };
        var list = done
          ? [
              {
                label: 'Continue',
                primary: true,
                run: function () {
                  ctx.push(setupConnect(ctx));
                }
              },
              enter
            ]
          : [enter];
        return { html: Iris.setup.phoneHint(), items: list };
      }
    };
  }
  function setupRedirect(ctx) {
    return page(
      ctx,
      'Discord · 2 of 3',
      'The redirect\naddress',
      'In your application, open OAuth2, add this redirect and save.',
      function () {
        return '<div class="su-how"><code>http://127.0.0.1</code></div>';
      },
      setupKeys
    );
  }
  function setupOpen(ctx) {
    if (st && st.configured) return ctx.push(st.status === 'ready' ? setupConnect(ctx) : setupKeys(ctx));
    ctx.push(
      page(
        ctx,
        'Discord · 1 of 3',
        'Create your\nDiscord app',
        'Iris talks to the Discord app on this PC. Once, you need an application of your own.',
        function () {
          return Iris.setup.qrBox(Iris.setup.qr(PORTAL), 'Scan, sign in and choose<br><b>New Application</b>.');
        },
        setupRedirect
      )
    );
  }
  function setupExtra() {
    return {
      order: 20,
      label: 'Discord',
      color: '#7d8bff',
      desc: 'Voice channels with the controller',
      status: function () {
        if (st && st.status === 'ready') return { text: '✓ Connected', ok: true };
        return { text: st && st.configured ? 'Connect' : 'Set up · about 3 min' };
      },
      refresh: function (done) {
        invoke('discord_state').then(function (s) {
          apply(s);
          done();
        });
      },
      open: setupOpen
    };
  }

  // ---------- Hooks into the core (Iris.mods, util.js) ----------
  var ICON =
    '<path d="M5 17c4 2.5 10 2.5 14 0 .6-4.5-.6-8-2.5-11l-2.5.7h-4L7.5 6C5.6 9 4.4 12.5 5 17z"/><circle cx="9.5" cy="12.5" r="1"/><circle cx="14.5" cy="12.5" r="1"/>';
  Iris.mods.add({
    id: 'discord',
    setupExtra: setupExtra,
    // chosen: close the menu, open the voice overlay; on close the menu comes back (c.reopen)
    menuRun: function (k, c) {
      if (k !== 'discord') return false;
      c.close();
      open({ onClose: c.reopen });
      return true;
    },
    guidePress: function () {
      if (!root) return false;
      close(); // Guide closes the overlay (afterwards as when closing with B)
      return true;
    },
    powerOpen: function () {
      if (root) close(true);
    },
    settings: settings,
    settingsRefresh: function () {
      invoke('discord_state').then(apply);
    },
    settingRun: settingRun
  });

  window.irisDiscord = {
    open: open,
    close: close,
    isOpen: function () {
      return !!root;
    },
    state: function () {
      return st;
    }
  };
})();
