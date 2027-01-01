// Settings: the categories on the left, the settings of the selected category on the right.
// Controls: up/down picks the category, right or A goes in, B or left (at the start of a row) goes back.
// A row is either a choice (choice: left/right changes the value, A cycles), an action
// (buttons, A triggers; dangerous actions require A a second time) or only a display (info, not selectable).
// Stored values (S, DEF, ACC, save, apply) are in app.js, sgKey/openKey/clearKey in sgdb-key.js.
(function () {
  // from other files of the UI (namespace Iris, see util.js)
  var { esc } = Iris.util;
  var { irisMorph } = Iris.morph;
  var { ACC, DEF, apply, go, introOnce, save, toast } = Iris.app;
  var { glassPill } = Iris.pill;
  var { clearKey, openKey, sgKey } = Iris.sgdb;
  var { snd } = Iris.sound;

  var N = window.irisNative;
  function invoke(c, a) {
    return N ? N.invoke(c, a) : Promise.resolve({});
  }

  // Values the main process provides (refreshed when Settings opens)
  var ST = {
    dl: null,
    hidden: 0,
    phones: { devices: 0, connected: 0 },
    info: { version: '', dataDir: '' }
  };
  var shown = -1, // category drawn last
    cat = 0, // selected category
    zone = 'cats', // 'cats' = the category list has the focus, 'rows' = settings
    foc = 0, // selected row
    btn = 0, // selected button in an action row
    conf = ''; // key of the action waiting for the confirmation (A once more)

  function hasKey() {
    return !!(sgKey() || window.IRIS_SGDB_KEY);
  }
  // Stores, sorted by area: general, then the rows of the modules (Iris.mods 'storeSettings': itch.io, then Altstore),
  // last download folder and clearing (belong to the core, are listed under the Altstore heading)
  function altRows() {
    var rows = [];
    rows.push({ t: 'head', l: 'General' });
    rows.push({
      k: 'storeOpen',
      t: 'choice',
      l: 'Stores opens',
      d: 'What you see when you open Stores: the store you used last, or the list of stores (B inside a store always goes back to the list)',
      o: ['Last store', 'Store list']
    });

    Iris.mods.collect('storeSettings').forEach(function (l) {
      rows.push.apply(rows, l);
    });

    rows.push({
      k: 'tbfolder',
      t: 'action',
      l: 'Downloads folder',
      d: 'Where finished downloads are saved (Downloads\\Iris)',
      b: ['Open folder']
    });
    var dl = ST.dl,
      gb = dl ? (dl.bytes >= 1073741824 ? (dl.bytes / 1073741824).toFixed(1) + ' GB' : Math.round(dl.bytes / 1048576) + ' MB') : '';
    rows.push({
      k: 'dlclear',
      t: 'action',
      l: 'Clear downloads',
      d: !dl
        ? 'Deletes downloaded ZIPs and unpacked setups. Installed games stay installed'
        : dl.bytes
          ? gb + ' in Downloads\\Iris · installed games stay installed'
          : 'The folder is empty',
      b: ['Clear'],
      danger: [true],
      confirm: true,
      off: !dl || !dl.bytes || dl.busy,
      offMsg: dl && dl.busy ? 'Wait until downloads and installs are finished' : 'Nothing to clear'
    });
    return rows;
  }
  // Ad blocker in the browser: state from browser.js
  function adText() {
    var b = ST.bw || {};
    if (Iris.app.S.adblock === 1) return 'Off · pages show ads and trackers';
    if (b.adblockError) return b.adblockError;
    if (b.adblockReady)
      return 'On · blocks ads and trackers (EasyList, uBlock Origin lists)' + (b.blocked ? ' · ' + b.blocked + ' blocked since start' : '');
    return 'On · loading the filter lists…';
  }
  function plural(n, one, many) {
    return n + ' ' + (n === 1 ? one : many);
  }

  // Each theme keeps its own accent color. sw: the colors for the swatches
  function accentRow() {
    var reactor = Iris.app.S.theme === 0;
    return {
      k: reactor ? 'rxAccent' : 'accent',
      t: 'choice',
      l: 'Accent color',
      d: reactor ? 'The glow of Reactor: background, highlights and selections' : 'Highlights, buttons and selections',
      o: reactor ? ['Blue', 'Green', 'Orange', 'Pink'] : ['Blue', 'Orange', 'Green', 'Pink'],
      sw: reactor
        ? Iris.app.RX.map(function (r) {
            return [r.colors[1]]; // the bright one: it is what the theme glows in
          })
        : ACC
    };
  }

  // Layout of the page. Recalculated on every draw, because values (sign-in, count …) change.
  function cats() {
    var p = ST.phones;
    return [
      {
        l: 'Appearance',
        rows: [
          {
            k: 'theme',
            t: 'choice',
            l: 'Theme',
            d: 'Reactor: dark with a glowing sphere; Legacy: the earlier look',
            o: ['Reactor', 'Legacy']
          },
          accentRow(),
          {
            k: 'guideStyle',
            t: 'choice',
            l: 'Guide menu',
            d: 'Look of the menu during a game. Side blade: a column on the left; Command deck: everything at once; Orbit dock: round buttons at the bottom',
            o: ['Side blade', 'Command deck', 'Orbit dock']
          },
          { k: 'clock', t: 'choice', l: 'Clock', d: 'Time format in the header', o: ['12-hour', '24-hour'] },
          {
            k: 'boot',
            t: 'choice',
            l: 'Startup animation',
            d: 'The logo animation when Iris starts',
            o: ['Reactor', 'Legacy', 'Off']
          }
        ]
      },
      {
        l: 'Sound',
        rows: [
          { k: 'sound', t: 'choice', l: 'UI sounds', d: 'Clicks and the startup sound', o: ['On', 'Off'] },
          { k: 'vol', t: 'choice', l: 'UI sound volume', d: 'How loud clicks and the startup sound are', o: ['Low', 'Medium', 'High'] },
          {
            k: 'music',
            t: 'choice',
            l: 'Menu music',
            d: 'The background music in Iris (silent while a game or Spotify plays)',
            o: ['Off', 'Quiet', 'Low', 'Medium', 'High']
          }
        ]
      },
      {
        l: 'Library & Games',
        rows: [
          { k: 'search', t: 'action', l: 'Search programs', d: 'Find installed games and programs and add them to Iris', b: ['Search'] },
          { k: 'addexe', t: 'action', l: 'Add a program', d: 'Pick a .exe or shortcut yourself', b: ['Choose file…'] },
          {
            k: 'restore',
            t: 'action',
            l: 'Hidden games',
            d: ST.hidden ? plural(ST.hidden, 'game is', 'games are') + ' hidden from your library' : 'No games are hidden',
            b: ['Restore all'],
            off: !ST.hidden,
            offMsg: 'Nothing is hidden'
          }
        ]
      },
      {
        l: 'Steam & Artwork',
        rows: [
          // Accounts of the modules (Iris.mods 'accountSettings': Steam), then the SteamGridDB key
          ...[].concat.apply([], Iris.mods.collect('accountSettings')),
          {
            k: 'sgdb',
            t: 'action',
            l: 'SteamGridDB key',
            d: hasKey()
              ? 'A key is set. Covers and banners are downloaded automatically'
              : 'Needed to download covers and banners (free key from steamgriddb.com)',
            b: hasKey() ? ['Change', 'Remove'] : ['Add key'],
            danger: hasKey() ? [false, true] : [false]
          }
        ]
      },
      { l: 'Stores', rows: altRows() },
      {
        l: 'Browser',
        rows: [
          { k: 'adblock', t: 'choice', l: 'Ad blocker', d: adText(), o: ['On', 'Off'] },
          {
            k: 'bwclear',
            t: 'action',
            l: 'Clear browser data',
            d: 'Deletes cookies, sign-ins, history and the cache of the Iris browser. Iris itself is not affected',
            b: ['Clear'],
            danger: [true],
            confirm: true
          }
        ]
      },
      {
        l: 'PhoneLink',
        rows: [
          {
            t: 'info',
            l: 'Status',
            v: p.devices
              ? plural(p.devices, 'phone', 'phones') + ' paired · ' + (p.connected ? p.connected + ' connected now' : 'none connected')
              : 'No phone paired yet'
          },
          { t: 'info', l: 'Address', v: p.address || 'Starts when Iris starts (after a phone is paired)' },
          {
            k: 'connect',
            t: 'action',
            l: 'Connect a phone',
            d: 'Shows a QR code. Your phone must be on the same Wi-Fi',
            b: ['Show QR code']
          },
          {
            k: 'forget',
            t: 'action',
            l: 'Forget all phones',
            d: 'Every paired phone has to scan a new code',
            b: ['Forget'],
            danger: [true],
            confirm: true,
            off: !p.devices,
            offMsg: 'No phone is paired'
          }
        ]
      },
      // Categories of the modules (Discord, Spotify from src/modules/<id>/), before Experimental
      ...Iris.mods.collect('settings'),
      {
        l: 'Experimental',
        rows: [
          {
            k: 'overlay',
            t: 'choice',
            l: 'Menu over the game',
            d: 'Guide and power menu appear over the running game instead of switching to Iris (Windows, games in a window or borderless)',
            o: ['Off', 'On']
          },
          {
            k: 'overlayPause',
            t: 'choice',
            l: 'Pause the game behind the menu',
            d: 'Stops the game from reacting to your controller while the menu is open. Online games can lose the connection',
            o: ['On', 'Off']
          },
          {
            k: 'pauseAway',
            t: 'choice',
            l: 'Pause the game while in Iris',
            d: 'The game stays paused after switching to Iris, so it does not react to your controller there. Online games can lose the connection (Windows)',
            o: ['Off', 'On']
          }
        ]
      },
      {
        l: 'System',
        rows: [
          { t: 'info', l: 'Version', v: 'Iris ' + (ST.info.version || '') },
          { k: 'setup', t: 'action', l: 'Setup', d: 'The guided setup: phone, games, accounts and covers', b: ['Run again'] },
          {
            k: 'files',
            t: 'action',
            l: 'File manager',
            d: 'Browse, copy, move, rename and delete files with the controller (deleted files go to the Recycle Bin)',
            b: ['Open']
          },
          {
            k: 'winsettings',
            t: 'action',
            l: 'Windows Settings',
            d: 'Open the Windows Settings app (Wi-Fi, display, Bluetooth, updates …)',
            b: ['Open']
          },
          { k: 'data', t: 'action', l: 'Data folder', d: ST.info.dataDir || 'Settings, artwork and the log', b: ['Open'] },
          { k: 'log', t: 'action', l: 'Log file', d: 'launch.log shows what Iris did, handy when something goes wrong', b: ['Show'] },
          { k: 'relaunch', t: 'action', l: 'Restart Iris', d: 'Close Iris and start it again', b: ['Restart'] },
          { k: 'quit', t: 'action', l: 'Close Iris', d: 'A running game keeps running', b: ['Close'], danger: [true], confirm: true },
          {
            k: 'reset',
            t: 'action',
            l: 'Reset settings',
            d: 'Back to the default look and sound. Your games and Steam stay as they are',
            b: ['Reset'],
            danger: [true],
            confirm: true
          }
        ]
      }
    ];
  }

  function still(r) {
    return r.t === 'info' || r.t === 'head';
  } // not selectable: info rows and subheadings
  function firstFocus(c) {
    for (var i = 0; i < c.rows.length; i++) if (!still(c.rows[i])) return i;
    return -1;
  }
  function moveFocus(c, d) {
    var i = foc + d;
    while (i >= 0 && i < c.rows.length && still(c.rows[i])) i += d;
    if (i >= 0 && i < c.rows.length) {
      foc = i;
      btn = 0;
      conf = '';
    }
  }
  function changed() {
    foc = 0;
    btn = 0;
    conf = '';
    if (Iris.app.introOnce) introOnce(document.getElementById('sxp'), true);
  }

  // ---------- Drawing ----------
  function rowHTML(r, i) {
    var isFoc = zone === 'rows' && i === foc;
    if (r.t === 'head') return '<div class="sx-h">' + esc(r.l) + '</div>';
    if (r.t === 'info') {
      return (
        '<div class="row ro" data-r="' + i + '"><div class="rl"><b>' + esc(r.l) + '</b></div><span class="rv">' + esc(r.v) + '</span></div>'
      );
    }
    var ctl;
    if (r.t === 'choice') {
      ctl =
        r.o
          .map(function (o, j) {
            return (
              '<button class="opt" data-o="' +
              j +
              '" aria-pressed="' +
              (Iris.app.S[r.k] === j) +
              '">' +
              (r.sw ? '<i class="sw" style="background:' + r.sw[j][0] + '"></i>' : '') +
              esc(o) +
              '</button>'
            );
          })
          .join('') + '<i class="navpill"></i>';
    } else {
      ctl = r.b
        .map(function (b, j) {
          var asking = r.confirm && conf === r.k && j === btn;
          return (
            '<button class="opt act' +
            (r.danger && r.danger[j] ? ' danger' : '') +
            (isFoc && j === btn ? ' on' : '') +
            (r.off ? ' dis' : '') +
            '" data-b="' +
            j +
            '">' +
            esc(asking ? 'Press A again' : b) +
            '</button>'
          );
        })
        .join('');
    }
    return (
      '<div class="row' +
      (isFoc ? ' foc' : '') +
      '" data-r="' +
      i +
      '"><div class="rl"><b>' +
      esc(r.l) +
      '</b>' +
      (r.d ? '<small>' + esc(r.d) + '</small>' : '') +
      '</div><div class="opts">' +
      ctl +
      '</div></div>'
    );
  }
  function render() {
    var list = cats(),
      c = list[cat];
    irisMorph(
      document.getElementById('sxc'),
      list
        .map(function (x, i) {
          return (
            '<button class="cat' +
            (i === cat ? ' sel' : '') +
            (zone === 'cats' && i === cat ? ' foc' : '') +
            '" data-c="' +
            i +
            '">' +
            esc(x.l) +
            '</button>'
          );
        })
        .join('')
    );
    // keep the selected category visible in the list (only scroll the list)
    var cl = document.getElementById('sxc'),
      ce = cl.querySelector('.cat.sel');
    if (ce) {
      var lr = cl.getBoundingClientRect(),
        er = ce.getBoundingClientRect();
      if (er.bottom > lr.bottom - 32) cl.scrollTop += er.bottom - lr.bottom + 32;
      else if (er.top < lr.top + 32) cl.scrollTop -= lr.top + 32 - er.top;
    }
    var pane = document.getElementById('sxp'),
      moved = shown !== cat;
    shown = cat;
    irisMorph(pane, '<div class="sx-t">' + esc(c.l) + '</div>' + c.rows.map(rowHTML).join(''));
    // Glass pill under the selected value of every choice row (without sliding after a category switch, the rows are different then)
    Array.prototype.forEach.call(pane.querySelectorAll('.opts'), function (o) {
      var p = o.querySelector(':scope > .navpill');
      if (!p) return;
      if (moved) p._x = null;
      glassPill(o, o.querySelector('.opt[aria-pressed="true"]'));
    });
    // Long categories: only scroll the panel (scrollIntoView would shift the whole UI)
    if (moved || zone !== 'rows') pane.scrollTop = 0;
    var fr = zone === 'rows' && pane.querySelector('.row.foc');
    if (fr) {
      var pr = pane.getBoundingClientRect(),
        rr = fr.getBoundingClientRect(),
        pad = 28;
      if (rr.bottom > pr.bottom - pad) pane.scrollTop += rr.bottom - pr.bottom + pad;
      else if (rr.top < pr.top + pad) pane.scrollTop -= pr.top + pad - rr.top;
      if (fr === pane.querySelector('.row:not(.ro)')) pane.scrollTop = 0; // first row: show the headings again
    }
  }

  // ---------- Data from the main process ----------
  function again() {
    if (Iris.app.view === 'settings') render();
  }
  function refresh() {
    invoke('hidden_count').then(function (n) {
      if (typeof n === 'number') {
        ST.hidden = n;
        again();
      }
    });
    invoke('remote_status').then(function (r) {
      if (r && typeof r.devices === 'number') {
        ST.phones = r;
        again();
      }
    });
    Iris.mods.call('settingsRefresh', again); // modules fetch their values themselves (e.g. itch.io and TorBox: key set?)
    invoke('downloads_info').then(function (r) {
      if (r && typeof r.bytes === 'number') {
        ST.dl = r;
        again();
      }
    });
    invoke('app_info').then(function (r) {
      if (r && r.version) {
        ST.info = r;
        again();
      }
    });
    invoke('browser_state').then(function (r) {
      if (r && typeof r.adblock === 'boolean') {
        ST.bw = r;
        again();
      }
    });
  }

  // ---------- Controls ----------
  function set(r, v) {
    Iris.app.S[r.k] = v;
    save();
    apply();
    Iris.mods.call('settingSet', r); // e.g. Spotify: redraw the pill at the top
    if (r.k === 'adblock') {
      setTimeout(refresh, 400);
      setTimeout(refresh, 5000);
    } // fetch the ad blocker state again (lists take a few seconds to load)
  }
  function run(r, j) {
    if (r.off) {
      toast(r.offMsg || 'Nothing to do');
      return;
    }
    if (r.confirm && conf !== r.k) {
      conf = r.k;
      render();
      return;
    } // dangerous: press A once more first
    conf = '';
    var G_ = window.irisGames || {};
    switch (r.k) {
      case 'search':
        if (G_.search) G_.search();
        break;
      case 'addexe':
        if (G_.addExe) G_.addExe();
        break;
      case 'restore':
        if (G_.restore)
          G_.restore().then(function (n) {
            if (n) {
              ST.hidden = 0;
              again();
            }
          });
        break;
      case 'sgdb':
        if (j === 0) {
          openKey();
          return;
        }
        clearKey();
        break;
      case 'connect':
        if (window.irisOpenRemote) irisOpenRemote();
        break;
      case 'forget':
        invoke('remote_forget').then(function (s) {
          if (s && typeof s.devices === 'number') ST.phones = s;
          toast('All phones removed');
          again();
        });
        break;
      case 'tbfolder':
        invoke('open_path', { what: 'downloads' }).then(function (x) {
          if (x && x.error) toast(x.error);
        });
        break;
      case 'dlclear':
        invoke('downloads_clear').then(function (x) {
          if (x && x.error) {
            toast(x.error);
            return;
          }
          var mb = Math.round((x.freed || 0) / 1048576);
          toast(
            (mb >= 1024 ? (mb / 1024).toFixed(1) + ' GB' : mb + ' MB') +
              ' freed' +
              (x.failed ? ' · ' + x.failed + ' item(s) could not be deleted' : '')
          );
          refresh();
        });
        break;
      case 'bwclear':
        invoke('browser_clear').then(function (x) {
          toast(x && x.error ? x.error : 'Browser data cleared');
        });
        break;
      case 'files':
        if (window.irisFiles) irisFiles.open('');
        return;
      case 'winsettings':
        invoke('open_path', { what: 'winsettings' }).then(function (x) {
          if (x && x.error) toast(x.error);
        });
        break;
      case 'data':
        invoke('open_path', { what: 'data' }).then(function (x) {
          if (x && x.error) toast(x.error);
        });
        break;
      case 'log':
        invoke('open_path', { what: 'log' }).then(function (x) {
          if (x && x.error) toast(x.error);
        });
        break;
      case 'relaunch':
        toast('Restarting Iris…');
        invoke('power_action', { action: 'relaunch' });
        break;
      case 'quit':
        invoke('power_action', { action: 'quit' });
        break;
      case 'setup':
        Iris.setup.open();
        break;
      case 'reset':
        Iris.app.S = Object.assign({}, DEF);
        save();
        apply();
        toast('Settings reset');
        break;
      default:
        // Rows of the modules (e.g. Spotify); 'stay' = do not redraw
        if (Iris.mods.any('settingRun', r, j, again) === 'stay') return;
    }
    render();
  }

  function act(a) {
    var list = cats(),
      c = list[cat];
    if (zone === 'cats') {
      if (a === 'up') {
        if (cat > 0) {
          cat--;
          changed();
        }
      } else if (a === 'down') {
        if (cat < list.length - 1) {
          cat++;
          changed();
        }
      } else if (a === 'right' || a === 'a') {
        var f = firstFocus(c);
        if (f > -1) {
          zone = 'rows';
          foc = f;
          btn = 0;
          conf = '';
        }
      } else if (a === 'b') {
        go('home');
        return;
      }
      render();
      return;
    }
    var r = c.rows[foc];
    if (a === 'up') moveFocus(c, -1);
    else if (a === 'down') moveFocus(c, 1);
    else if (a === 'b') {
      zone = 'cats';
      conf = '';
    } else if (r.t === 'choice') {
      var v = Iris.app.S[r.k],
        n = r.o.length;
      if (a === 'left') {
        if (v === 0) zone = 'cats';
        else set(r, v - 1);
      } // at the first value: back to the categories
      else if (a === 'right') {
        if (v < n - 1) set(r, v + 1);
      } else if (a === 'a') set(r, (v + 1) % n);
      else return;
    } else {
      if (a === 'left') {
        if (btn === 0) {
          zone = 'cats';
        } else btn--;
        conf = '';
      } else if (a === 'right') {
        if (btn < r.b.length - 1) btn++;
        conf = '';
      } else if (a === 'a') {
        run(r, btn);
        return;
      } else return;
    }
    render();
  }

  document.getElementById('settings').addEventListener('click', function (e) {
    var ct = e.target.closest('.cat');
    if (ct) {
      cat = +ct.dataset.c;
      zone = 'cats';
      changed();
      render();
      return;
    }
    var row = e.target.closest('.row');
    if (!row) return;
    var c = cats()[cat],
      r = c.rows[+row.dataset.r];
    if (!r || still(r)) return;
    zone = 'rows';
    foc = +row.dataset.r;
    conf = '';
    var o = e.target.closest('.opt');
    if (r.t === 'choice') {
      if (o) {
        set(r, +o.dataset.o);
        if (typeof snd === 'function') snd('a');
      }
      render();
    } else if (o) {
      btn = +o.dataset.b;
      run(r, btn);
    } else {
      btn = 0;
      render();
    }
  });

  window.renderSettings = render; // sgdb-key.js calls this after closing the key window
  window.irisSettings = {
    enter: function () {
      cat = 0;
      zone = 'cats';
      changed();
      refresh();
      render();
    },
    act: act,
    render: render,
    refresh: refresh, // fetch all values from the main process again (e.g. after an input in a module)
    phones: function (s) {
      if (s && typeof s.devices === 'number') ST.phones = s;
      again();
    }
  };
  render();
})();
