// Module Steam online (UI): Steam in the Downloads row (downloads.js, formerly there): installs (installs.js →
// 'install-progress'), pending Steam updates (steam-updates.js, polled) and their actions. Uses window.irisDownloads
// (put, drop, list, fast, say, mb, eta) and the Iris.mods hooks 'downloadActions' and 'downloadsPoll'.
(function () {
  var K = window.irisViewKit,
    D = window.irisDownloads;
  if (!K || !K.steamHooks || !D) return;
  var invoke = K.invoke,
    listen = K.listen;
  var { toast } = Iris.app;
  var { INST } = Iris.library;
  var put = D.put,
    drop = D.drop,
    say = D.say,
    mb = D.mb,
    eta = D.eta;

  // ---------- Steam (installs.js → 'install-progress') ----------
  function steamName(appid) {
    var n = 'Steam game';
    (Iris.app.G || []).forEach(function (g) {
      if (g.id === 'steam:' + appid) n = g.t;
    });
    (Iris.library.OWN || []).forEach(function (g) {
      if (g.appid === appid) n = g.t;
    });
    return n;
  }
  listen('install-progress', function (m) {
    if (!m || !m.appid) return;
    var key = 'steam:' + m.appid,
      name = steamName(m.appid),
      st = m.state;
    if (st === 'removed' || st === 'removefailed') {
      drop(key);
      return;
    }
    if (st === 'done') put(key, { src: 'Steam', name: name, text: 'Installed', p: 1, cls: 'ok', active: false, appid: m.appid });
    else if (st === 'cancelled' || st === 'failed')
      put(key, {
        src: 'Steam',
        name: name,
        text: st === 'failed' ? 'The download did not start' : 'Canceled',
        p: null,
        cls: 'bad',
        active: false,
        appid: m.appid
      });
    else {
      var pct = m.pct != null ? Math.max(0, Math.min(1, m.pct / 100)) : null;
      var text =
        st === 'waiting'
          ? 'Waiting for Steam…'
          : st === 'paused'
            ? 'Paused in Steam' + (pct != null ? ' · ' + Math.round(pct * 100) + ' %' : '')
            : 'Downloading' + (pct != null ? ' · ' + Math.round(pct * 100) + ' %' : '') + (m.rate ? ' · ' + mb(m.rate) + '/s' : '');
      put(key, { src: 'Steam', name: name, text: text, p: pct, cls: st === 'downloading' ? 'go' : 'wait', active: true, appid: m.appid });
    }
  });

  // ---------- Pending Steam updates (steam-updates.js, polled instead of reported) ----------
  var upTimer = null,
    control = false,
    ran = {};
  // Last measured speed: Iris uses it to estimate the duration of updates that are not running yet
  function lastRate() {
    try {
      return +localStorage.getItem('irisSteamRate') || 0;
    } catch (e) {
      return 0;
    }
  }
  function took(left) {
    var r = lastRate();
    return r && left ? '~' + eta(Math.max(1, left / r)) : '';
  }
  function when(ms) {
    var d = new Date(ms),
      time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    return d.toDateString() === new Date().toDateString()
      ? time
      : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) + ' ' + time;
  }
  function updateItem(u) {
    var left = Math.max(0, u.total - u.got),
      p = u.total ? Math.min(1, u.got / u.total) : 0,
      t;
    if (u.running)
      t = 'Updating · ' + Math.round(p * 100) + ' %' + (u.eta ? ' · ' + eta(u.eta) + ' left' : u.rate ? ' · ' + mb(u.rate) + '/s' : '');
    else if (u.paused) t = 'Paused' + (left ? ' · ' + mb(left) + ' left' : '');
    else
      t =
        'Update' +
        (left ? ' · ' + mb(left) : '') +
        (u.scheduled > Date.now() ? ' · auto ' + when(u.scheduled) : took(left) ? ' · ' + took(left) : '');
    return {
      src: 'Steam update',
      name: u.name,
      text: t,
      p: p,
      cls: u.running ? 'go' : 'wait',
      active: u.running,
      appid: u.appid,
      u: u,
      left: left
    };
  }
  function pollUpdates() {
    clearTimeout(upTimer);
    var next = function () {
      clearTimeout(upTimer);
      upTimer = setTimeout(pollUpdates, D.fast() ? 4000 : 60000);
    };
    invoke('steam_updates')
      .then(function (r) {
        if (!r || r.error) return;
        control = !!r.control;
        var keep = {};
        (r.items || []).forEach(function (u) {
          var key = 'supd:' + u.appid;
          keep[key] = 1;
          if (u.running) {
            ran[key] = true;
            if (u.rate > 0) {
              try {
                localStorage.setItem('irisSteamRate', String(u.rate));
              } catch (e) {}
            }
          }
          put(key, updateItem(u), true); // pending updates are listed even before they ran
        });
        D.list().forEach(function (it) {
          var k = it.key;
          if (k.indexOf('supd:') !== 0 || keep[k] || it.done) return;
          if (ran[k]) {
            delete ran[k];
            put(k, { src: 'Steam update', name: it.name, text: 'Updated', p: 1, cls: 'ok', active: false, appid: it.appid, done: true });
          } else drop(k);
        });
      })
      .catch(function () {})
      .then(next);
  }
  function updateCmd(appid, cmd) {
    return invoke('steam_update_cmd', { appid: appid, cmd: cmd }).then(function (r) {
      say(r);
      return !(r && r.error);
    });
  }
  function waiting() {
    return D.list()
      .sort(function (a, b) {
        return a.t - b.t; // in the order they came in
      })
      .filter(function (x) {
        return x.src === 'Steam update' && !x.done && !x.active;
      });
  }
  function updateActions(it) {
    var l = [];
    if (it.done) return l;
    if (!control) {
      l.push([
        'Open Steam downloads',
        function () {
          invoke('open_steam', { uri: 'steam://open/downloads' }).then(say);
        },
        'Sign in to Steam in Iris (Profile) to start updates here'
      ]);
      return l;
    }
    var later = function () {
      setTimeout(pollUpdates, 1500);
    };
    if (it.active)
      l.push([
        'Pause',
        function () {
          updateCmd(it.appid, 'pause').then(function (ok) {
            if (ok) toast('Update paused');
            later();
          });
        },
        'Continue it any time'
      ]);
    else {
      var info = [
        it.left ? mb(it.left) : '',
        took(it.left),
        it.u.scheduled > Date.now() ? 'Steam plans it for ' + when(it.u.scheduled) : ''
      ]
        .filter(Boolean)
        .join(' · ');
      l.push([
        'Update now',
        function () {
          updateCmd(it.appid, 'resume').then(function (ok) {
            if (ok) toast('Update started: ' + it.name);
            later();
          });
        },
        info
      ]);
    }
    var all = waiting();
    if (all.length > 1) {
      var size = all.reduce(function (n, x) {
        return n + x.left;
      }, 0);
      l.push([
        'Update all (' + all.length + ')',
        function () {
          all
            .reduce(function (p, x) {
              return p.then(function () {
                return updateCmd(x.appid, 'resume');
              });
            }, Promise.resolve())
            .then(function () {
              toast('Steam updates them one after another');
              later();
            });
        },
        [size ? mb(size) : '', took(size)].filter(Boolean).join(' · ')
      ]);
    }
    return l;
  }

  // At start: what is already running (INST, filled by steam-library.js)
  setTimeout(function () {
    var I = INST;
    Object.keys(I).forEach(function (id) {
      var m = I[id] || {},
        pct = m.pct != null ? m.pct / 100 : null;
      put('steam:' + id, {
        src: 'Steam',
        name: steamName(+id),
        text: m.state === 'paused' ? 'Paused in Steam' : 'Downloading' + (pct != null ? ' · ' + Math.round(pct * 100) + ' %' : '…'),
        p: pct,
        cls: 'wait',
        active: true,
        appid: +id
      });
    });
    pollUpdates();
  }, 1500);

  Object.assign(K.steamHooks, {
    // Menu on A in the Downloads row; 'fixed' = a pending update cannot be removed from the list
    downloadActions: function (it, l) {
      if (it.src === 'Steam update') {
        l.push.apply(l, updateActions(it));
        return it.done ? true : 'fixed';
      }
      if (it.src !== 'Steam') return false;
      if (it.active)
        l.push([
          'Pause or cancel in Steam',
          function () {
            toast('Steam runs this download: open Steam → Downloads to pause or cancel it');
          }
        ]);
      return true;
    },
    downloadsPoll: pollUpdates
  });
})();
