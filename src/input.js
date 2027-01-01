// Iris – input: keyboard (KEYS), controller (Gamepad API, repeat while held), controller display and the
// input layers (irisInput) (from app.js). Runs after app.js (needs act).
(function () {
  // from other files of the UI (namespace Iris, see util.js)
  var { $, stage, toast } = Iris.app;
  // for other files: Iris.input.<name>
  Object.assign(Iris.input, { firstPad });
  var KEYS = {
    ArrowLeft: 'left',
    ArrowRight: 'right',
    ArrowUp: 'up',
    ArrowDown: 'down',
    Enter: 'a',
    x: 'x',
    X: 'x',
    y: 'y',
    Y: 'y',
    Escape: 'b',
    Backspace: 'b',
    q: 'lb',
    Q: 'lb',
    PageUp: 'lb',
    e: 'rb',
    E: 'rb',
    PageDown: 'rb',
    f: 'view', // friends list (modules/steam-online/friends-drawer.js)
    F: 'view'
  };
  document.addEventListener('keydown', function (e) {
    if (e.target.tagName === 'INPUT') {
      if (e.key === 'Escape' || e.key === 'Enter' || e.key === 'ArrowDown') {
        e.preventDefault();
        e.target.blur();
      }
      return;
    }
    if (e.key === '/' && Iris.app.view === 'library' && !Iris.app.lstate) {
      e.preventDefault();
      Iris.library.librarySearch();
      return;
    }
    var a = KEYS[e.key];
    if (a) {
      e.preventDefault();
      noteMove(a);
      Iris.app.repeating = e.repeat;
      Iris.app.act(a);
      Iris.app.repeating = false;
    }
  });
  var prev = {},
    held = {};
  // Fast scrolling (key/stick held): suspend bounce animations, otherwise it flickers
  var lastMove = 0,
    fastT;
  // All "selected" states that bounce up on focus (focPop in css/anim.css)
  var FOCSEL =
    '.card.on, .sv-g.on .sv-c, .fr-r.on, .row.foc, .cat.foc, .mg-o.foc, .mg-row.foc, .pk-t.foc, .gm-o.foc, .sv-chip.foc, .sv-btn.foc';
  function noteMove(a) {
    if (a !== 'up' && a !== 'down' && a !== 'left' && a !== 'right') return;
    var n = performance.now();
    if (n - lastMove < 200) {
      stage.classList.add('fast');
      clearTimeout(fastT);
      fastT = setTimeout(function () {
        // Formerly the bounce started belatedly on the last chosen element when "fast" ended
        // (it had already grown via the transition → looked doubled). It now skips this element.
        Array.prototype.forEach.call(document.querySelectorAll(FOCSEL), function (el) {
          el.classList.add('nopop');
        });
        stage.classList.remove('fast');
      }, 260);
    }
    lastMove = n;
    // remove "nopop" again as soon as the element is no longer selected
    requestAnimationFrame(function () {
      Array.prototype.forEach.call(document.querySelectorAll('.nopop'), function (el) {
        if (!el.matches(FOCSEL)) el.classList.remove('nopop');
      });
    });
  }
  // first connected controller (not necessarily slot 0)
  function firstPad() {
    var ps = navigator.getGamepads ? navigator.getGamepads() : [];
    for (var i = 0; i < ps.length; i++) if (ps[i] && ps[i].connected !== false) return ps[i];
    return null;
  }
  var padOff = false,
    fresh = false;
  if (window.irisNative)
    irisNative.listen('pad-block', function (d) {
      padOff = !!(d && d.on);
      if (padOff) fresh = true;
    });
  // Poll the controller; held directions repeat (only after 380 ms, later faster)
  function pad() {
    var p = firstPad();
    if (!p) return;
    var b = p.buttons,
      ax = p.axes,
      m = {
        a: b[0] && b[0].pressed,
        b: b[1] && b[1].pressed,
        x: b[2] && b[2].pressed,
        y: b[3] && b[3].pressed,
        up: (b[12] && b[12].pressed) || ax[1] < -0.6,
        down: (b[13] && b[13].pressed) || ax[1] > 0.6,
        left: (b[14] && b[14].pressed) || ax[0] < -0.6,
        right: (b[15] && b[15].pressed) || ax[0] > 0.6,
        lb: b[4] && b[4].pressed,
        rb: b[5] && b[5].pressed,
        lt: b[6] && b[6].pressed, // L2 / R2 (triggers): in the store they switch the category
        rt: b[7] && b[7].pressed,
        view: b[8] && b[8].pressed // View / Share: the friends list
      };
    var now = performance.now();
    // While a game runs in the foreground, the controller must not also drive Iris behind it.
    // Exception: the focus is in a web page of the Iris browser (then the Iris window has it anyway).
    // The main process also blocks it (overlay menu open, window minimized): the focus alone is not reliable.
    // The first round after a block only notes what is held, so a button pressed in the menu does nothing here.
    if (padOff || (!document.hasFocus() && !(window.irisBrowser && irisBrowser.hasWebFocus()))) {
      fresh = padOff;
      prev = m;
      held = {};
      return;
    }
    if (fresh) {
      fresh = false;
      prev = m;
      return;
    }
    // During the boot animation: a controller button skips it (formerly it navigated invisibly behind it)
    if (Iris.boot.boot) {
      for (var kb in m)
        if (m[kb] && !prev[kb]) {
          Iris.boot.skipBoot();
          break;
        }
      prev = m;
      return;
    }
    for (var k in m) {
      if (m[k] && !prev[k]) {
        noteMove(k);
        Iris.app.bumped = false;
        Iris.app.act(k);
        held[k] = now + 380;
        if ((k === 'lb' || k === 'rb') && Iris.app.bumped) held[k] = now + 400;
        else if (k === 'lb' || k === 'rb') held[k] = 0;
      } else if (m[k] && held[k] && (k === 'lb' || k === 'rb') && now >= held[k]) {
        Iris.app.bumped = false;
        Iris.app.act(k); // held bumper: continue through the bar (stops when something else takes over the press)
        held[k] = Iris.app.bumped ? now + 230 : 0;
      } else if (m[k] && held[k] && (k === 'up' || k === 'down' || k === 'left' || k === 'right') && now >= held[k]) {
        noteMove(k);
        Iris.app.repeating = true;
        Iris.app.act(k);
        Iris.app.repeating = false;
        held[k] = now + (now - (held['t' + k] || now) > 1200 ? 55 : 95);
        if (!held['t' + k]) held['t' + k] = now;
      }
      if (!m[k]) {
        held[k] = 0;
        held['t' + k] = 0;
      }
      prev[k] = m[k];
    }
  }
  (function loop() {
    pad();
    requestAnimationFrame(loop);
  })();
  function padState() {
    var ps = navigator.getGamepads ? navigator.getGamepads() : [],
      n = -1;
    for (var i = 0; i < ps.length; i++) {
      if (ps[i]) {
        n = i;
        break;
      }
    }
    $('pad').textContent = n < 0 ? 'Keyboard' : 'Controller ' + (n + 1);
    $('paddot').classList.toggle('off', n < 0);
  }
  addEventListener('gamepadconnected', function () {
    padState();
    toast('Controller connected');
  });
  addEventListener('gamepaddisconnected', function () {
    padState();
    toast('Controller disconnected');
  });
  padState();
  // ================= Input layers =================
  // All actions (controller, keyboard, phone) run through window.act → irisInput.dispatch.
  // Every part (keyboard, menus, manager …) registers with irisInput.layer(name, priority, fn).
  // Higher priority comes first; if fn(a) returns true, the action is consumed, otherwise it moves on.
  // If no layer consumes it, the area itself takes over (act above).
  var irisInput = (function () {
    var layers = [],
      base = Iris.app.act;
    function dispatch(a) {
      for (var i = 0; i < layers.length; i++) {
        var r = false;
        try {
          r = layers[i].fn(a);
        } catch (e) {
          console.error('Input layer "' + layers[i].name + '" failed', e);
        }
        if (r === true) return;
      }
      base(a);
    }
    return {
      dispatch: dispatch,
      layer: function (name, prio, fn) {
        layers.push({ name: name, prio: prio, fn: fn });
        layers.sort(function (x, y) {
          return y.prio - x.prio;
        });
      },
      names: function () {
        return layers.map(function (l) {
          return l.prio + ' ' + l.name;
        });
      }
    };
  })();
  Iris.input.irisInput = irisInput;
  Iris.app.act = irisInput.dispatch;
})();
