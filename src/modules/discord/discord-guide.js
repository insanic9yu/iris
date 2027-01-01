// Module Discord: the area "Voice" of the guide menu (src/guide/guide-menu.js), in the Iris window and in the overlay
// over the game: who is in the channel, volume per person, microphone, sound, change the channel. Setting Discord up
// stays in Settings → Discord.
(function () {
  var N = window.irisNative,
    G = Iris.guide;
  if (!N || !G) return;
  var { esc } = Iris.util;
  var invoke = N.invoke;
  var st = null, // last state (discord_state)
    mode = 'voice', // voice | servers | channels
    guilds = null,
    chans = null,
    guild = null,
    error = '';

  function take(s) {
    if (s && typeof s.status === 'string') st = s;
    G.redraw();
  }
  N.listen('discord-voice-state', take);
  function cmd(name, args) {
    return invoke(name, args).then(function (r) {
      if (r && r.error) G.flash(r.error);
      else take(r);
      return r;
    });
  }
  function ready() {
    return !!st && st.status === 'ready';
  }
  function loadServers() {
    mode = 'servers';
    guilds = null;
    G.redraw();
    invoke('discord_guilds').then(function (r) {
      if (r && r.error) error = r.error;
      guilds = (r && r.guilds) || [];
      G.redraw();
    });
  }
  function loadChannels(g) {
    mode = 'channels';
    guild = g;
    chans = null;
    G.redraw();
    invoke('discord_channels', { guildId: g.id }).then(function (r) {
      if (r && r.error) G.flash(r.error);
      chans = (r && r.channels) || [];
      G.redraw();
    });
  }
  // connect quietly if needed; then show the channel, or the servers if you are in none
  function load() {
    error = '';
    function then(s) {
      take(s);
      if (s && s.status === 'ready' && !s.channel && mode === 'voice' && G.shows('voice')) loadServers();
    }
    invoke('discord_state').then(function (s) {
      if (!s || !s.configured || s.status === 'ready') {
        then(s);
        return;
      }
      take(s);
      invoke('discord_connect').then(function (r) {
        if (r && r.error) error = r.error;
        then(r);
      });
    });
  }

  function member(m) {
    var sub = m.self ? 'You' : m.muted ? 'Muted by you' : m.deaf ? 'Sound off' : m.mute ? 'Mic off' : '';
    return {
      key: 'm-' + m.id,
      group: 'IN THE CHANNEL',
      html:
        '<span class="gb-av' +
        (m.speaking ? ' talk' : '') +
        '"><img alt="" src="' +
        esc(m.avatar) +
        '"></span>' +
        G.row(m.name, sub) +
        (m.self ? '' : '<span class="gb-bar"><i style="width:' + Math.min(100, m.volume / 2) + '%"></i></span>'),
      hint: m.self ? 'Mute your mic' : m.muted ? 'Unmute' : 'Mute (◀ ▶ volume)',
      run: function () {
        if (m.self) cmd('discord_mute');
        else cmd('discord_user_mute', { userId: m.id, mute: !m.muted });
      },
      side: m.self
        ? null
        : function (d) {
            var v = Math.max(0, Math.min(200, m.volume + d * 10));
            if (v === m.volume) return;
            m.volume = v; // show it right away, Discord confirms shortly after
            cmd('discord_user_volume', { userId: m.id, volume: v });
          }
    };
  }
  function button(key, title, sub, run, danger) {
    return { key: key, html: G.row(title, sub), run: run, danger: danger };
  }
  function view() {
    if (!st) return { rows: [], note: 'Connecting to Discord…' };
    if (!st.configured) return { rows: [], note: 'Set up Discord once in Iris under Settings → Discord.' };
    if (!ready()) return { rows: [], note: error || 'Connecting to Discord… Is the Discord app running?' };
    if (mode === 'channels')
      return {
        rows: (chans || []).map(function (c) {
          var who = (c.members || [])
            .map(function (m) {
              return m.name;
            })
            .join(', ');
          return {
            key: 'c-' + c.id,
            group: guild.name.toUpperCase(),
            html: G.row('# ' + c.name, who),
            hint: 'Join',
            run: function () {
              mode = 'voice';
              cmd('discord_join', { channelId: c.id });
            }
          };
        }),
        note: !chans ? 'Loading…' : !chans.length ? 'No voice channels you can see here.' : ''
      };
    if (mode === 'servers' || !st.channel)
      return {
        rows: (guilds || []).map(function (g) {
          return {
            key: 'g-' + g.id,
            group: 'CHOOSE A SERVER',
            html: G.row(g.name, ''),
            hint: 'Open',
            run: function () {
              loadChannels(g);
            }
          };
        }),
        note: error || (!guilds ? 'Loading…' : !guilds.length ? 'No servers found.' : '')
      };
    var rows = (st.members || []).map(member);
    rows.push(
      button('mic', st.mute ? 'Unmute your mic' : 'Mute your mic', st.mute ? 'Mic is off' : 'Mic is on', function () {
        cmd('discord_mute');
      }),
      button('deaf', st.deaf ? 'Turn sound on' : 'Deafen', st.deaf ? 'Sound is off' : 'Sound is on', function () {
        cmd('discord_deafen');
      }),
      button('switch', 'Change channel', '# ' + st.channel.name, loadServers),
      button(
        'leave',
        'Leave channel',
        '',
        function () {
          cmd('discord_leave').then(loadServers);
        },
        true
      )
    );
    return {
      rows: rows,
      hints: [
        ['X', 'Mic'],
        ['Y', 'Sound']
      ]
    };
  }

  // the voice window with setup and channel list, from the menu without a game
  G.link({
    key: 'open-discord',
    label: 'Discord',
    order: 6,
    icon: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>'
  });
  G.tab({
    id: 'voice',
    order: 20,
    label: 'Voice',
    icon: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
    opened: function () {
      invoke('discord_state').then(take); // for the line in the Game area
    },
    show: function () {
      mode = 'voice';
      load();
    },
    view: view,
    key: function (a) {
      if ((a !== 'x' && a !== 'y') || !ready() || !st.channel || mode !== 'voice') return false;
      cmd(a === 'x' ? 'discord_mute' : 'discord_deafen');
      return true;
    },
    back: function () {
      if (mode === 'channels') {
        loadServers();
        return true;
      }
      if (mode === 'servers' && st && st.channel) {
        mode = 'voice';
        return true;
      }
      return false;
    },
    summary: function () {
      if (!ready() || !st.channel) return null;
      return { label: '# ' + st.channel.name, sub: (st.members || []).length + ' in voice' + (st.mute ? ' · mic off' : '') };
    }
  });
})();
