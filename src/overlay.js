// Iris – overlay over the game, in a transparent window (overlay-window.js): the guide menu of a game
// (guide/guide-menu.js, the same as in the Iris window) and the power menu of a long Guide press.
// Only display and controls (controller, keyboard, mouse) run here; the main process carries out the actions
// (overlay_action).
(function () {
  var N = window.irisNative;
  if (!N) return;
  var invoke = N.invoke,
    listen = N.listen;
  var stage = document.getElementById('stage');

  var POWER = [
    ['quit', 'Close Iris'],
    ['relaunch', 'Restart Iris'],
    ['restart', 'Restart PC'],
    ['shutdown', 'Shut down PC'],
    ['cancel', 'Cancel']
  ];
  var PLABEL = { quit: 'Close Iris', restart: 'Restart PC', shutdown: 'Shut down PC' };

  var kind = '',
    foc = 0,
    step = 'list',
    pick = null,
    box = null,
    busy = false;
  var G = Iris.guide;

  function fit() {
    stage.style.transform = 'translate(-50%,-50%) scale(' + Math.min(innerWidth / 1920, innerHeight / 1080) + ')';
  }
  window.addEventListener('resize', fit);
  fit();

  // the clicks of the menus (ui-sounds.js) read these like in the Iris window; p.sounds: 0 = off, else volume + 1
  function sounds(p) {
    Iris.app.S = { theme: p.theme || 0, sound: p.sounds ? 0 : 1, vol: p.sounds ? p.sounds - 1 : 1 };
  }
  function theme(p) {
    var r = document.documentElement;
    var name = ['reactor', ''][p.theme]; // like THEMES in app.js
    if (name) r.setAttribute('data-theme', name);
    else r.removeAttribute('data-theme');
    r.style.setProperty('--rx-turn', p.turn || 0);
    if (p.accent) {
      r.style.setProperty('--accent', p.accent[0]);
      r.style.setProperty('--cyan', p.accent[1]);
    }
  }

  function opts() {
    return step === 'list'
      ? POWER
      : [
          ['yes', 'Yes, ' + PLABEL[pick].toLowerCase()],
          ['cancel', 'Cancel']
        ];
  }
  // The power menu (the guide menu is drawn by guide/guide-menu.js)
  function render() {
    if (kind !== 'power') return;
    var key = kind + step + (pick || '');
    if (!box || box.getAttribute('data-k') !== key) {
      box = document.getElementById('gmenu');
      if (!box) {
        box = document.createElement('div');
        box.id = 'gmenu';
        stage.appendChild(box);
        box.addEventListener('click', onClick);
      }
      box.innerHTML =
        '<div class="gm-box"><div class="gm-t">POWER</div><div class="gm-g">' +
        (step === 'list' ? 'What now?' : PLABEL[pick] + '?') +
        '</div>' +
        opts()
          .map(function (o) {
            return '<button class="gm-o' + (o[0] !== 'cancel' ? ' danger' : '') + '" data-o="' + o[0] + '">' + o[1] + '</button>';
          })
          .join('') +
        '</div>';
      box.setAttribute('data-k', key);
    }
    Array.prototype.forEach.call(box.querySelectorAll('.gm-o'), function (b, i) {
      b.classList.toggle('foc', i === foc);
    });
  }
  function removeMenu() {
    G.close();
    box = null;
    var old = document.getElementById('gmenu');
    if (old) old.remove();
  }
  // what the guide menu asks for → action of the main process
  function guideAction(what) {
    // 'go-…' and 'open-…': a page or a window of Iris (menu without a game)
    if (what === 'browse' || /^(go|open)-/.test(what)) send('home', what);
    else send(what);
  }

  function open(p) {
    var again = kind === p.kind && (G.isOpen() || !!box);
    kind = p.kind;
    var game = {
      playing: p.playing !== false,
      title: p.title || '',
      cover: p.cover || '',
      since: p.since || 0,
      hours: p.hours || 0,
      layout: p.layout || 0
    };
    theme(p);
    sounds(p);
    busy = false;
    var root = document.documentElement;
    if (!again) {
      removeMenu();
      foc = 0;
      step = 'list';
      pick = null;
      root.classList.remove('open', 'blade');
      root.removeAttribute('data-guide');
      void root.offsetWidth; // so the fade of the dimming starts again
      root.classList.add('open');
      hideCursor();
    }
    if (kind === 'menu') {
      root.classList.add('blade'); // a guide menu is open: its look dims the game itself (css/guide.css)
      root.setAttribute('data-guide', game.layout);
      if (again) G.update(game);
      else G.open(stage, Object.assign(game, { act: guideAction }));
    } else {
      render();
      var first = !again && box && box.querySelector('.gm-o.foc');
      if (first) first.classList.add('nopop'); // no bounce of the first button while the menu itself comes in
    }
    // two frames later the new menu is on screen: only then the window is made visible (no flash of the old picture)
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        invoke('overlay_shown');
      });
    });
  }

  // ---------- Mouse pointer: hidden until the mouse is really moved ----------
  var openedAt = 0,
    mouse = null,
    curTimer = 0;
  function hideCursor() {
    clearTimeout(curTimer);
    openedAt = performance.now();
    mouse = null;
    document.documentElement.classList.add('nocur');
  }
  window.addEventListener('mousemove', function (e) {
    var was = mouse;
    mouse = [e.screenX, e.screenY];
    // right after opening, the move comes from parking the pointer
    if (!was || performance.now() - openedAt < 500 || Math.abs(was[0] - mouse[0]) + Math.abs(was[1] - mouse[1]) < 4) return;
    document.documentElement.classList.remove('nocur');
    clearTimeout(curTimer);
    curTimer = setTimeout(function () {
      document.documentElement.classList.add('nocur');
    }, 2500);
  });
  function close() {
    kind = '';
    document.documentElement.classList.remove('open');
    busy = false;
    removeMenu();
  }
  // open: what the UI should show after "home"
  function send(k, open) {
    if (busy) return;
    busy = true;
    invoke('overlay_action', open ? { k: k, open: open } : { k: k }).then(function () {
      busy = false;
    });
  }

  // Power menu: restarting and shutting down the PC ask again
  function choose(k) {
    if (k === 'cancel') {
      if (step === 'confirm') {
        step = 'list';
        pick = null;
        foc = 0;
        render();
      } else send('cancel');
      return;
    }
    if (k === 'quit' || k === 'relaunch') {
      send(k);
      return;
    }
    if (k === 'restart' || k === 'shutdown') {
      step = 'confirm';
      pick = k;
      foc = 1;
      render();
      return;
    }
    if (k === 'yes') send(pick);
  }
  function act(a) {
    if (!kind) return;
    Iris.sound.snd(a);
    if (kind === 'menu') {
      G.act(a);
      return;
    }
    var n = opts().length;
    if (a === 'up') foc = (foc + n - 1) % n;
    else if (a === 'down') foc = (foc + 1) % n;
    else if (a === 'a') {
      choose(opts()[foc][0]);
      return;
    } else if (a === 'b') {
      if (step === 'confirm') {
        step = 'list';
        pick = null;
        foc = 0;
      } else {
        send('cancel');
        return;
      }
    }
    render();
  }
  function onClick(e) {
    var o = e.target.closest('.gm-o');
    if (o) choose(o.dataset.o);
  }

  // ---------- Input: controller (Gamepad API, only with focus), keyboard ----------
  var prev = {},
    held = {},
    armed = {};
  // A, B and Y can close the menu. They act when released: otherwise the game goes on while the button is still
  // held down, and reads it.
  var ON_RELEASE = { a: true, b: true, y: true };
  function poll() {
    requestAnimationFrame(poll);
    if (!kind || !document.hasFocus()) {
      prev = {};
      held = {};
      armed = {};
      return;
    }
    var pads = navigator.getGamepads ? navigator.getGamepads() : [],
      p = null,
      i;
    for (i = 0; i < pads.length; i++)
      if (pads[i] && pads[i].connected) {
        p = pads[i];
        break;
      }
    if (!p) return;
    var b = p.buttons,
      ax = p.axes;
    var m = {
      a: b[0] && b[0].pressed,
      b: b[1] && b[1].pressed,
      x: b[2] && b[2].pressed,
      y: b[3] && b[3].pressed,
      lb: b[4] && b[4].pressed,
      rb: b[5] && b[5].pressed,
      lt: b[6] && b[6].pressed,
      rt: b[7] && b[7].pressed,
      up: (b[12] && b[12].pressed) || ax[1] < -0.6,
      down: (b[13] && b[13].pressed) || ax[1] > 0.6,
      left: (b[14] && b[14].pressed) || ax[0] < -0.6,
      right: (b[15] && b[15].pressed) || ax[0] > 0.6
    };
    var now = performance.now();
    for (var k in m) {
      if (ON_RELEASE[k]) {
        if (m[k] && !prev[k]) armed[k] = true;
        else if (!m[k] && armed[k]) {
          armed[k] = false;
          act(k);
        }
      } else if (m[k] && !prev[k]) {
        act(k);
        held[k] = now + 380;
      } else if (m[k] && held[k] && (k === 'up' || k === 'down' || k === 'left' || k === 'right') && now >= held[k]) {
        act(k);
        held[k] = now + 95;
      }
      if (!m[k]) held[k] = 0;
      prev[k] = m[k];
    }
  }
  poll();
  window.addEventListener('keydown', function (e) {
    var a = {
      ArrowUp: 'up',
      ArrowDown: 'down',
      ArrowLeft: 'left',
      ArrowRight: 'right',
      Enter: 'a',
      ' ': 'a',
      Escape: 'b',
      Backspace: 'b',
      x: 'x',
      y: 'y',
      q: 'lb',
      e: 'rb',
      '-': 'lt',
      '+': 'rt'
    }[e.key];
    if (!a) return;
    e.preventDefault();
    act(a);
  });

  listen('overlay-open', open);
  listen('overlay-close', close);
})();
