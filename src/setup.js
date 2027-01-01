// Iris – guided setup: the first start, and again from Settings → System. Left: one thing at a time; right: the sphere
// with one node per step. Everything works with the controller; long keys are best typed on a paired phone (PhoneLink).
//   Iris.setup.open()      start at the first step
//   Iris.setup.dismiss()   close without marking it as finished
//   Iris.setup.isOpen()
// Modules add to it through Iris.mods (util.js):
//   setupStep() → screen          an own step (Steam: sign-in)
//   setupExtra() → extra          a row under "Anything else?" (Spotify, Discord, itch.io)
// screen: { order, label, title, text?, skip?, view(ctx) → { html?, items }, enter?(ctx), leave?() }
// item:   { label, run?, primary?, options?, value?, set?(i), desc?, status?, ok?, color? }  (options: a choice, left/right)
// extra:  { order, label, desc, color, status() → { text, ok }, refresh?(done), open(ctx) }
// ctx:    redraw(), next(), push(screen), pop(), top(), suspend(isOver)
// Runs last, so all modules are registered.
(function () {
  // from other files of the UI (namespace Iris, see util.js)
  var { esc } = Iris.util;
  var { irisMorph } = Iris.morph;
  var { $, stage, toast, save, apply } = Iris.app;
  var invoke = window.irisNative ? window.irisNative.invoke : null;
  var KEY = 'iris_setup'; // 'open' = first setup not finished yet, 'done' = finished

  var root = null,
    steps = [],
    at = 0,
    subs = [], // screens pushed on top of the current step
    sel = 0,
    first = false, // the first start (B on the first step does not close it)
    hidden = false, // suspended: another part of Iris has the screen (sign-in in the browser)
    timer = null,
    items = [];

  function call(cmd, args) {
    return invoke ? invoke(cmd, args) : Promise.reject(new Error('Only available in the app'));
  }
  function flag(v) {
    try {
      if (v === undefined) return localStorage.getItem(KEY);
      localStorage.setItem(KEY, v);
    } catch (e) {}
    return null;
  }

  // ---------- QR codes of web pages (made in the main process) ----------
  var QRS = {};
  function qr(url) {
    if (QRS[url] === undefined) {
      QRS[url] = '';
      call('qr_code', { url: url })
        .then(function (r) {
          QRS[url] = (r && r.qr) || '';
          draw();
        })
        .catch(function () {});
    }
    return QRS[url];
  }
  function qrBox(src, text) {
    return (
      '<div class="su-qr"><div class="su-code">' +
      (src ? '<img alt="QR code" src="' + esc(src) + '">' : '') +
      '</div><div class="su-how">' +
      text +
      '</div></div>'
    );
  }

  // ---------- Phone (PhoneLink) ----------
  var phone = { connected: 0, devices: 0 };
  function phoneState() {
    call('remote_status')
      .then(function (r) {
        if (r && typeof r.connected === 'number') {
          phone = r;
          draw();
        }
      })
      .catch(function () {});
  }
  if (window.irisNative)
    window.irisNative.listen('remote-status', function (s) {
      if (s) phone = s;
      draw();
    });
  function phoneHint() {
    return phone.connected
      ? '<div class="su-ok">● Phone connected · the text field also opens on it</div>'
      : '<div class="su-note">Tip: with a connected phone you can paste long keys there.</div>';
  }

  // Ask for a text (on-screen keyboard, or the connected phone)
  function ask(title, sub, okLabel, cb) {
    var K = window.irisViewKit;
    if (!K || !K.askText) return;
    K.askText(title, sub, '', okLabel, cb);
  }

  // ---------- Steps of the core ----------
  function choice(label, key, options) {
    return {
      label: label,
      options: options,
      value: Iris.app.S[key] || 0,
      set: function (i) {
        Iris.app.S[key] = i;
        save();
        apply();
      }
    };
  }
  // secondary: another button of the screen is the main action
  function nextItem(label, secondary) {
    return { label: label || 'Continue', primary: !secondary, run: next };
  }
  var welcome = {
    order: 10,
    label: 'Welcome',
    title: 'Welcome\nto Iris',
    text: 'A few steps and your PC feels like a console.',
    view: function () {
      var reactor = Iris.app.S.theme === 0;
      var list = [
        choice(
          'Color',
          reactor ? 'rxAccent' : 'accent',
          reactor ? ['Blue', 'Green', 'Orange', 'Pink'] : ['Blue', 'Orange', 'Green', 'Pink']
        ),
        choice('Clock', 'clock', ['12-hour', '24-hour']),
        nextItem('Let’s go')
      ];
      if (first) list.push({ label: 'Skip setup', run: finish });
      return {
        html: '<div class="su-advice"><b>We strongly recommend doing the setup.</b>Without it, covers, friends and music are missing and Iris is not half as good. Single steps can still be skipped and done later.</div>',
        items: list
      };
    }
  };

  var link = null; // { qr, url } once the phone server was started
  var phoneStep = {
    order: 20,
    label: 'Phone',
    title: 'Connect\nyour phone',
    text: 'Optional, but handy: type keys on your phone and use it as a remote.',
    skip: true,
    enter: phoneState,
    view: function (ctx) {
      var html = '';
      if (phone.connected) html = '<div class="su-ok">● Phone connected</div>';
      else if (link)
        html = qrBox(
          link.qr,
          'Scan with your phone camera. The phone must be on the same Wi-Fi.<br><br>Windows may ask to allow Iris in the network.'
        );
      var list = [];
      if (!phone.connected && !link)
        list.push({
          label: 'Show QR code',
          primary: true,
          run: function () {
            call('remote_open')
              .then(function (r) {
                if (!r || r.error) toast((r && r.error) || 'Could not start PhoneLink');
                else {
                  link = r;
                  sel = 0;
                }
                ctx.redraw();
              })
              .catch(function (e) {
                toast(String(e.message || e));
              });
          }
        });
      list.push(nextItem(phone.connected ? 'Continue' : 'Without a phone', !phone.connected && !link));
      return { html: html, items: list };
    }
  };

  var gamesStep = {
    order: 30,
    label: 'Games',
    title: 'Your games',
    text: 'Iris finds games from Steam, Epic, GOG, Ubisoft and Xbox by itself. Add everything else by hand.',
    skip: true,
    view: function () {
      var G = Iris.app.G || [],
        by = {};
      G.forEach(function (g) {
        by[g.g] = (by[g.g] || 0) + 1;
      });
      var chips = Object.keys(by)
        .sort()
        .map(function (k) {
          return '<span><b>' + by[k] + '</b>' + esc(k) + '</span>';
        })
        .join('');
      var games = window.irisGames || {};
      return {
        html:
          '<div class="su-big">' +
          G.length +
          (G.length === 1 ? ' game found' : ' games found') +
          '</div><div class="su-chips">' +
          chips +
          '</div>',
        items: [
          nextItem(),
          {
            label: 'Search programs',
            run: function () {
              if (games.search) games.search();
            }
          },
          {
            label: 'Add a program',
            run: function () {
              if (games.addExe) games.addExe();
            }
          }
        ]
      };
    }
  };

  var SGDB = 'https://www.steamgriddb.com/profile/preferences/api';
  var coversStep = {
    order: 50,
    label: 'Covers',
    title: 'Covers for\nyour games',
    text: 'Iris gets covers and banners from SteamGridDB. You need your own free key.',
    skip: true,
    enter: phoneState,
    view: function (ctx) {
      var has = !!Iris.sgdb.sgKey();
      var enter = {
        label: has ? 'Change the key' : 'Enter the key',
        primary: !has,
        run: function () {
          ask('STEAMGRIDDB KEY', 'Preferences → API on steamgriddb.com', 'Save', function (v) {
            if (!v) return;
            Iris.sgdb.setKey(v);
            sel = 0;
            ctx.redraw();
          });
        }
      };
      if (has) return { html: '<div class="su-ok">✓ A key is set</div>', items: [nextItem(), enter] };
      return {
        html:
          qrBox(qr(SGDB), '1 · Scan and sign in<br>2 · Create the key and copy it<br>3 · Enter it here or paste it on your phone') +
          phoneHint(),
        items: [enter, nextItem('Later', true)]
      };
    }
  };

  function extrasStep(extras) {
    return {
      order: 60,
      label: 'Extras',
      title: 'Anything else?',
      text: 'Only what you want. The rest can wait in Settings.',
      skip: true,
      enter: function (ctx) {
        phoneState();
        extras.forEach(function (x) {
          if (x.refresh) x.refresh(ctx.redraw);
        });
      },
      view: function (ctx) {
        return {
          items: extras
            .map(function (x) {
              var s = x.status();
              return {
                label: x.label,
                desc: x.desc,
                color: x.color,
                status: s.text,
                ok: s.ok,
                run: function () {
                  x.open(ctx);
                }
              };
            })
            .concat(nextItem('Continue', true))
        };
      }
    };
  }

  var done = {
    order: 90,
    label: 'Done',
    title: 'You are\nready',
    text: 'You can run this setup again under Settings → System.',
    view: function () {
      return {
        html:
          '<div class="su-keys"><p><b>Guide button</b>Menu over any page and over your game: resume, quit, friends, music, power</p>' +
          '<p><b>View button</b>Your friends list</p><p><b>Y on a game</b>Options: cover, banner, name</p></div>',
        items: [{ label: 'Start using Iris', primary: true, run: finish }]
      };
    }
  };

  // ---------- Window ----------
  function build() {
    steps = [welcome, phoneStep, gamesStep, coversStep, done].concat(Iris.mods.collect('setupStep'));
    var extras = Iris.mods.collect('setupExtra').sort(function (a, b) {
      return a.order - b.order;
    });
    if (extras.length) steps.push(extrasStep(extras));
    steps.sort(function (a, b) {
      return a.order - b.order;
    });
    root = document.createElement('div');
    root.id = 'setup';
    var orb = document.querySelector('.rx-orb');
    root.innerHTML =
      '<div class="su-floor"></div><div class="su-ring"><svg class="su-sph" viewBox="-480 -480 960 960">' +
      (orb ? orb.innerHTML : '') +
      '</svg><i class="su-circle"></i><svg class="su-logo ilogo" viewBox="-52 -52 104 104">' +
      Iris.logo.inner() +
      '</svg><div class="su-nodes"></div></div><div class="su-main"></div><div class="su-foot"></div>';
    root.addEventListener('click', click);
    stage.appendChild(root);
  }
  function screen() {
    return subs.length ? subs[subs.length - 1] : steps[at];
  }
  var ctx = {
    redraw: draw,
    next: next,
    // back to the step itself, from any depth
    top: function () {
      leave();
      subs = [];
      show();
    },
    push: function (s) {
      leave();
      subs.push(s);
      show();
    },
    pop: function () {
      leave();
      subs.pop();
      show();
    },
    // hide the setup while another part of Iris has the screen; it returns once isOver() says so
    suspend: function (isOver) {
      if (!root) return;
      hidden = true;
      root.hidden = true;
      var iv = setInterval(function () {
        if (!root) return clearInterval(iv);
        if (isOver()) {
          clearInterval(iv);
          hidden = false;
          root.hidden = false;
          draw();
        }
      }, 500);
    }
  };
  function leave() {
    var s = screen();
    if (s && s.leave) s.leave();
  }
  // a new screen: select its main action, run enter, slide the text in
  function show() {
    var s = screen(),
      list = s.view(ctx).items,
      p = 0;
    list.forEach(function (it, i) {
      if (it.primary) p = i;
    });
    sel = s === welcome ? 0 : p;
    if (s.enter) s.enter(ctx);
    draw();
    var main = root.querySelector('.su-main');
    if (main.animate)
      main.animate(
        [
          { opacity: 0, transform: 'translateX(-40px)' },
          { opacity: 1, transform: 'translateX(0)' }
        ],
        { duration: 340, easing: 'cubic-bezier(0.2,0.8,0.2,1)' }
      );
  }
  function itemHTML(it, i) {
    var on = i === sel ? ' foc' : '',
      d = ' data-i="' + i + '" data-id="i' + i + '"';
    if (it.options)
      return (
        '<div class="su-choice' +
        on +
        '"' +
        d +
        '><span>' +
        esc(it.label) +
        '</span>' +
        it.options
          .map(function (o, j) {
            return '<b data-j="' + j + '"' + (it.value === j ? ' class="set"' : '') + '>' + esc(o) + '</b>';
          })
          .join('') +
        '</div>'
      );
    if (it.status !== undefined)
      return (
        '<div class="su-row' +
        on +
        '"' +
        d +
        ' style="--c:' +
        esc(it.color) +
        '"><i></i><div><h3>' +
        esc(it.label) +
        '</h3><p>' +
        esc(it.desc) +
        '</p></div><span' +
        (it.ok ? ' class="su-ok"' : '') +
        '>' +
        esc(it.status) +
        '</span></div>'
      );
    return '<button class="su-btn' + (it.primary ? ' pri' : '') + on + '"' + d + '>' + esc(it.label) + '</button>';
  }
  function draw() {
    if (!root || hidden) return;
    var s = screen(),
      v = s.view(ctx);
    items = v.items;
    sel = Math.max(0, Math.min(sel, items.length - 1));
    // buttons next to each other form one line, rows and choices stand on their own
    var body = '',
      line = '';
    function flush() {
      if (line) body += '<div class="su-line">' + line + '</div>';
      line = '';
    }
    items.forEach(function (it, i) {
      if (it.options || it.status !== undefined) {
        flush();
        body += itemHTML(it, i);
      } else line += itemHTML(it, i);
    });
    flush();
    var step = steps[at];
    irisMorph(
      root.querySelector('.su-main'),
      '<div class="su-kick">' +
        esc(subs.length ? s.kick || step.label : 'Step ' + (at + 1) + ' of ' + steps.length) +
        '</div><h1>' +
        esc(s.title).replace(/\n/g, '<br>') +
        '</h1>' +
        (s.text ? '<p class="su-text">' + esc(s.text) + '</p>' : '') +
        '<div class="su-html">' +
        (v.html || '') +
        '</div><div class="su-items">' +
        body +
        '</div>'
    );
    irisMorph(
      root.querySelector('.su-nodes'),
      steps
        .map(function (x, i) {
          var a = -Math.PI / 2 + (i * Math.PI * 2) / steps.length;
          return (
            '<div class="su-node' +
            (i < at ? ' done' : i === at ? ' now' : '') +
            (Math.sin(a) < -0.5 ? ' above' : '') +
            '" data-id="n' +
            i +
            '" style="left:' +
            Math.round(400 + 360 * Math.cos(a)) +
            'px;top:' +
            Math.round(400 + 360 * Math.sin(a)) +
            'px"><i></i><span>' +
            esc(x.label) +
            '</span></div>'
          );
        })
        .join('')
    );
    root.style.setProperty('--su-p', steps.length > 1 ? at / (steps.length - 1) : 1);
    var cur = items[sel];
    var hints = [['a', cur && cur.options ? 'Change' : 'Select']];
    if (s.skip) hints.push(['y', 'Skip']);
    if (subs.length || at > 0 || !first) hints.push(['b', subs.length || at > 0 ? 'Back' : 'Close']);
    irisMorph(
      root.querySelector('.su-foot'),
      hints
        .map(function (h) {
          return '<button data-act="' + h[0] + '"><b>' + h[0].toUpperCase() + '</b>' + h[1] + '</button>';
        })
        .join('')
    );
  }
  function next() {
    leave();
    subs = [];
    if (at < steps.length - 1) {
      at++;
      show();
    } else finish();
  }
  function back() {
    if (subs.length) return ctx.pop();
    if (at > 0) {
      leave();
      at--;
      show();
    } else if (!first) close();
  }
  function open() {
    if (root) return;
    build();
    at = 0;
    subs = [];
    hidden = false;
    link = null;
    phoneState();
    timer = setInterval(draw, 1500); // games added or accounts connected in the meantime
    show();
  }
  function close() {
    if (!root) return;
    leave();
    clearInterval(timer);
    root.remove();
    root = null;
    first = false;
    subs = [];
    if (window.irisSettings && Iris.app.view === 'settings') window.irisSettings.render();
  }
  function finish() {
    flag('done');
    if (first && Iris.app.go) Iris.app.go('home');
    close();
  }

  // ---------- Controls ----------
  function change(it, d) {
    var n = it.options.length;
    it.set((it.value + d + n) % n);
    draw();
  }
  // left/right inside a line of buttons, up/down between lines
  function move(a) {
    var cur = items[sel],
      button = function (it) {
        return it && !it.options && it.status === undefined;
      };
    if (a === 'left' || a === 'right') {
      var d = a === 'left' ? -1 : 1;
      if (cur && cur.options) return change(cur, d);
      if (button(cur) && button(items[sel + d])) sel += d;
    } else if (a === 'up') {
      var i = sel;
      if (button(cur)) while (button(items[i])) i--;
      else i--;
      if (i >= 0) sel = i;
    } else {
      var k = sel;
      if (button(cur)) while (button(items[k])) k++;
      else k++;
      if (k < items.length) sel = k;
    }
    draw();
  }
  function act(a) {
    var cur = items[sel];
    if (a === 'a') {
      if (cur && cur.options) change(cur, 1);
      else if (cur && cur.run) cur.run();
    } else if (a === 'b') back();
    else if (a === 'y') {
      if (screen().skip) {
        if (subs.length) ctx.pop();
        else next();
      }
    } else if (a === 'up' || a === 'down' || a === 'left' || a === 'right') move(a);
  }
  function click(e) {
    var h = e.target.closest('[data-act]');
    if (h) return act(h.dataset.act);
    var el = e.target.closest('[data-i]');
    if (!el) return;
    sel = Number(el.dataset.i);
    var b = e.target.closest('[data-j]');
    if (b) {
      items[sel].set(Number(b.dataset.j));
      draw();
    } else if (!items[sel].options) act('a');
    else draw();
  }

  // Below the windows that open on top of it (manager.js 800, on-screen keyboard 900, Guide and power menu)
  Iris.input.irisInput.layer('setup', 450, function (a) {
    if (!root || hidden) return false;
    Iris.sound.snd(a);
    act(a);
    return true;
  });
  // the friends list would otherwise open on top (friends-drawer.js, 700)
  Iris.input.irisInput.layer('setup-guard', 710, function (a) {
    return !!root && !hidden && a === 'view' && !(window.irisUI && window.irisUI.depth && window.irisUI.depth());
  });

  Object.assign(Iris.setup, {
    open: open,
    dismiss: close,
    isOpen: function () {
      return !!root && !hidden;
    },
    qr: qr,
    qrBox: qrBox,
    phoneHint: phoneHint,
    ask: ask
  });

  // First start: show it, also again after a restart until it is finished or skipped
  if (flag() === 'open' || (Iris.app.fresh && flag() !== 'done')) {
    flag('open');
    first = true;
    open();
  }
})();
