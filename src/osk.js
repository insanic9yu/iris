// On-screen keyboard for the controller.
// Opens automatically as soon as a text field gets the focus via the controller (or A in the focused field),
// writes directly into the field and fires the same events as the real keyboard (input, Enter, Escape).
// Controls: D-pad/stick = move, A = key, B = delete (with an empty field: close),
//           X = space, Y = shift, LB/RB = cursor left/right, LT = paste (clipboard).
// Suggestions: if the field has a function el._oskSuggest(text, cb), the keyboard shows a row of suggestions above the keys
//           (cb([{ l: text, s: extra, v: value, go: true = confirm right away }])). Up from the top
//           key row selects it, A takes it.
(function () {
  'use strict';
  // from other files of the UI (namespace Iris, see util.js)
  var { toast } = Iris.app;
  var { irisInput } = Iris.input;
  var { snd } = Iris.sound;

  var stage = document.getElementById('stage');
  if (!stage) return;

  // ---------- Layout (German layout) ----------
  function chars(s) {
    return s.split(' ').map(function (c) {
      return { k: 'ch', v: c, l: c };
    });
  }
  var BACK = { k: 'back', l: '⌫', w: 2 };
  function bottom(symLabel) {
    return [
      { k: 'sym', l: symLabel, w: 2 },
      { k: 'paste', l: 'Paste', w: 2 },
      { k: 'left', l: '◀', w: 1.2 },
      { k: 'space', l: 'Space', w: 5 },
      { k: 'right', l: '▶', w: 1.2 },
      { k: 'cancel', l: 'Cancel', w: 2 },
      { k: 'ok', l: 'OK', w: 2 }
    ];
  }
  var SHIFT = { k: 'shift', l: '⇧', w: 1.7 };
  var LAYERS = {
    abc: [
      chars('1 2 3 4 5 6 7 8 9 0 ß').concat([BACK]),
      chars('q w e r t z u i o p ü +'),
      chars('a s d f g h j k l ö ä #'),
      [SHIFT].concat(chars('y x c v b n m , . - _')),
      bottom('#+=')
    ],
    up: [
      chars('! " § $ % & / ( ) = ?').concat([BACK]),
      chars('Q W E R T Z U I O P Ü *'),
      chars("A S D F G H J K L Ö Ä '"),
      [{ k: 'shift', l: '⇧', w: 1.7, on: true }].concat(chars('Y X C V B N M ; : - _')),
      bottom('#+=')
    ],
    sym: [
      chars('@ # € * ~ ^ ° ´ ` < >').concat([BACK]),
      chars('{ } [ ] \\ | / & % $ § ='),
      chars('( ) ! ? " \' ; : + - _ .'),
      [{ k: 'shift', l: '⇧', w: 1.7 }].concat(chars('1 2 3 4 5 6 7 8 9 0')),
      bottom('abc')
    ]
  };

  // ---------- Style ----------
  // ---------- State ----------
  var root = null,
    cur = null,
    layer = 'abc',
    fr = 1,
    fc = 4,
    fx = null,
    keysEl = [];
  var sug = [],
    sugSeq = 0,
    sugTimer = 0; // suggestions; fr = -1 means: focus in the suggestion row

  function isText(el) {
    if (!el || !el.tagName) return false;
    if (el.tagName === 'TEXTAREA') return true;
    if (el.tagName !== 'INPUT') return false;
    return /^(text|search|password|url|tel|email)?$/i.test(el.getAttribute('type') || '');
  }
  function sound(a) {
    try {
      if (typeof snd === 'function') snd(a);
    } catch (e) {}
  }

  // ---------- Detect the input: controller / keyboard / mouse ----------
  var dev = 'kb',
    lastKey = 0,
    lastPtr = 0;
  document.addEventListener(
    'keydown',
    function (e) {
      if (!e.isTrusted) return;
      lastKey = performance.now();
      dev = 'kb';
      if (cur) close(); // the real keyboard takes over
    },
    true
  );
  document.addEventListener(
    'pointerdown',
    function () {
      lastPtr = performance.now();
      dev = 'mouse';
    },
    true
  );
  document.addEventListener(
    'focusin',
    function (e) {
      if (!cur && dev === 'pad' && isText(e.target)) open(e.target);
    },
    true
  );

  // ---------- Editing text ----------
  function fire() {
    if (!cur) return;
    cur.dispatchEvent(new Event('input', { bubbles: true }));
    preview();
    askSuggest();
  }
  // ---------- Suggestions ----------
  function askSuggest(now) {
    clearTimeout(sugTimer);
    if (!cur || typeof cur._oskSuggest !== 'function') return;
    var el = cur,
      seq = ++sugSeq;
    sugTimer = setTimeout(
      function () {
        try {
          el._oskSuggest(el.value, function (list) {
            if (seq !== sugSeq || el !== cur) return; // typed on in the meantime
            sug = (Array.isArray(list) ? list : [])
              .filter(function (x) {
                return x && x.l;
              })
              .slice(0, 5);
            drawSug();
          });
        } catch (e) {}
      },
      now ? 0 : 160
    );
  }
  function drawSug() {
    if (!root) return;
    var box = root.querySelector('.osk-sug');
    if (fr < 0 && !sug.length) {
      fr = 0;
      fc = Math.min(fc, keysEl[0] ? keysEl[0].length - 1 : 0);
    }
    if (fr < 0) fc = Math.min(fc, sug.length - 1);
    box.innerHTML = sug
      .map(function (x, i) {
        return (
          '<div class="osk-s" data-s="' + i + '"><span>' + escH(x.l) + '</span>' + (x.s ? '<em>' + escH(x.s) + '</em>' : '') + '</div>'
        );
      })
      .join('');
    box.classList.toggle('on', sug.length > 0);
    paintFocus();
  }
  function escH(t) {
    return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  function pick(i) {
    var x = sug[i];
    if (!x || !cur) return;
    cur.value = String(x.v != null ? x.v : x.l);
    try {
      cur.setSelectionRange(cur.value.length, cur.value.length);
    } catch (e) {}
    if (x.go) {
      cur.dispatchEvent(new Event('input', { bubbles: true }));
      done(true);
      return;
    }
    fr = 0;
    fc = Math.min(fc, keysEl[0].length - 1);
    fire();
  }
  function selOf(el) {
    var s = el.selectionStart,
      e = el.selectionEnd;
    if (s == null) {
      s = e = el.value.length;
    }
    return [s, e];
  }
  function insert(t) {
    var el = cur,
      se = selOf(el);
    if (el.maxLength > 0 && se[0] === se[1] && el.value.length >= el.maxLength) return;
    try {
      el.setRangeText(t, se[0], se[1], 'end');
    } catch (err) {
      el.value = el.value + t;
    }
    fire();
  }
  // Paste the Windows clipboard (read by the main process; line breaks become spaces in single-line fields)
  function paste() {
    var el = cur,
      N = window.irisNative;
    if (!N) return;
    N.invoke('clipboard_text').then(function (r) {
      if (r && r.error) {
        if (Iris.app.toast) toast('Paste failed: ' + r.error);
        return;
      }
      var t = r && typeof r.text === 'string' ? r.text : '';
      if (!t) {
        if (Iris.app.toast) toast('Clipboard is empty');
        return;
      }
      if (el !== cur) return;
      if (el.tagName !== 'TEXTAREA') t = t.replace(/[\r\n]+/g, ' ').trim();
      if (el.maxLength > 0) t = t.slice(0, Math.max(0, el.maxLength - el.value.length + (el.selectionEnd - el.selectionStart)));
      if (t) insert(t);
    });
  }
  function backspace() {
    var el = cur,
      se = selOf(el);
    if (se[0] === se[1]) {
      if (se[0] === 0) return false;
      try {
        el.setSelectionRange(se[0] - 1, se[0]);
      } catch (err) {
        el.value = el.value.slice(0, -1);
        fire();
        return true;
      }
    }
    try {
      el.setRangeText('', el.selectionStart, el.selectionEnd, 'end');
    } catch (err) {
      el.value = el.value.slice(0, -1);
    }
    fire();
    return true;
  }
  function caret(d) {
    var el = cur,
      se = selOf(el),
      p = Math.max(0, Math.min(el.value.length, (d < 0 ? se[0] : se[1]) + d));
    try {
      el.setSelectionRange(p, p);
    } catch (err) {}
    preview();
  }
  function key(type, opts) {
    var ev = new KeyboardEvent(type, { key: opts.key, code: opts.code, keyCode: opts.kc, which: opts.kc, bubbles: true, cancelable: true });
    cur.dispatchEvent(ev);
  }

  // ---------- Display ----------
  function notify() {
    try {
      var d = cur ? { open: true, value: cur.value, placeholder: cur.placeholder || '', type: cur.type } : { open: false };
      window.dispatchEvent(new CustomEvent('iris-osk', { detail: d }));
    } catch (e) {}
  }
  function preview() {
    notify();
    if (!root || !cur) return;
    var pv = root.querySelector('.osk-pv'),
      v = cur.value,
      se = selOf(cur);
    if (cur.type === 'password') v = v.replace(/./g, '•');
    pv.textContent = '';
    if (!v && cur.placeholder) {
      var cr0 = document.createElement('span');
      cr0.className = 'cr';
      pv.appendChild(cr0);
      var ph = document.createElement('span');
      ph.className = 'ph';
      ph.textContent = cur.placeholder;
      pv.appendChild(ph);
      return;
    }
    pv.appendChild(document.createTextNode(v.slice(0, se[0])));
    var cr = document.createElement('span');
    cr.className = 'cr';
    pv.appendChild(cr);
    pv.appendChild(document.createTextNode(v.slice(se[1])));
  }
  function label(k) {
    if (k.k === 'ok') return cur && cur.type === 'search' ? 'Search' : 'OK';
    return k.l;
  }
  function build() {
    var rows = LAYERS[layer],
      html = '';
    rows.forEach(function (r, ri) {
      html += '<div class="osk-r">';
      r.forEach(function (k, ci) {
        var cls = 'osk-k' + (k.k === 'ch' ? '' : ' sp') + (k.k === 'ok' ? ' ok' : '') + (k.on ? ' on' : '');
        html +=
          '<div class="' +
          cls +
          '" style="flex-grow:' +
          (k.w || 1) +
          '" data-r="' +
          ri +
          '" data-c="' +
          ci +
          '">' +
          label(k).replace(/&/g, '&amp;').replace(/</g, '&lt;') +
          '</div>';
      });
      html += '</div>';
    });
    root.querySelector('.osk-keys').innerHTML = html;
    keysEl = rows.map(function (r, ri) {
      return Array.prototype.slice.call(root.querySelectorAll('.osk-k[data-r="' + ri + '"]'));
    });
    paintFocus();
  }
  function centers(ri) {
    if (ri < 0)
      return sug.map(function (x, i) {
        return (i + 0.5) / sug.length;
      });
    var r = LAYERS[layer][ri],
      tot = 0,
      out = [];
    r.forEach(function (k) {
      tot += k.w || 1;
    });
    var acc = 0;
    r.forEach(function (k) {
      var w = k.w || 1;
      out.push((acc + w / 2) / tot);
      acc += w;
    });
    return out;
  }
  function paintFocus() {
    keysEl.forEach(function (row, ri) {
      row.forEach(function (el, ci) {
        el.classList.toggle('foc', ri === fr && ci === fc);
      });
    });
    if (root)
      Array.prototype.forEach.call(root.querySelectorAll('.osk-s'), function (el, i) {
        el.classList.toggle('foc', fr < 0 && i === fc);
      });
  }
  function setFocus(r, c, keepX) {
    fr = r;
    fc = c;
    if (!keepX) fx = centers(fr)[fc];
    paintFocus();
  }
  function move(dir) {
    var rows = LAYERS[layer];
    if (fr < 0) {
      // suggestion row
      if (dir === 'left' || dir === 'right') {
        setFocus(-1, (fc + (dir === 'left' ? -1 : 1) + sug.length) % sug.length);
        return;
      }
      if (dir === 'up') return;
      fx = centers(-1)[fc];
    } else if (dir === 'up' && fr === 0 && sug.length) {
      if (fx == null) fx = centers(fr)[fc];
      var sc = centers(-1),
        sb = 0,
        sd = 9;
      sc.forEach(function (x, i) {
        var d = Math.abs(x - fx);
        if (d < sd) {
          sd = d;
          sb = i;
        }
      });
      setFocus(-1, sb, true);
      return;
    }
    if (fr < 0) {
      var c0 = centers(0),
        b0 = 0,
        d0 = 9;
      c0.forEach(function (x, i) {
        var d = Math.abs(x - fx);
        if (d < d0) {
          d0 = d;
          b0 = i;
        }
      });
      setFocus(0, b0, true);
      return;
    }
    if (dir === 'left' || dir === 'right') {
      var n = rows[fr].length;
      setFocus(fr, (fc + (dir === 'left' ? -1 : 1) + n) % n);
      return;
    }
    var nr = (fr + (dir === 'up' ? -1 : 1) + rows.length) % rows.length;
    if (fx == null) fx = centers(fr)[fc];
    var cs = centers(nr),
      best = 0,
      bd = 9;
    cs.forEach(function (x, i) {
      var d = Math.abs(x - fx);
      if (d < bd) {
        bd = d;
        best = i;
      }
    });
    setFocus(nr, best, true);
  }

  // ---------- Keys ----------
  function setLayer(l) {
    layer = l;
    if (fr < 0) {
      build();
      return;
    }
    var n = LAYERS[layer][fr] ? LAYERS[layer][fr].length : 1;
    if (fc >= n) fc = n - 1;
    build();
  }
  function press(k) {
    if (!cur) return;
    switch (k.k) {
      case 'ch':
        insert(k.v);
        if (layer === 'up') setLayer('abc'); // shift only applies to one character
        break;
      case 'space':
        insert(' ');
        break;
      case 'paste':
        paste();
        break;
      case 'back':
        backspace();
        break;
      case 'left':
        caret(-1);
        break;
      case 'right':
        caret(1);
        break;
      case 'shift':
        setLayer(layer === 'up' ? 'abc' : 'up');
        break;
      case 'sym':
        setLayer(layer === 'sym' ? 'abc' : 'sym');
        break;
      case 'ok':
        done(true);
        break;
      case 'cancel':
        done(false);
        break;
    }
  }
  // Done: fire Enter or Escape as on the real keyboard; the UI reacts to it as usual
  function done(ok) {
    var el = cur;
    close();
    if (!el || !el.isConnected) return;
    var o = ok ? { key: 'Enter', code: 'Enter', kc: 13 } : { key: 'Escape', code: 'Escape', kc: 27 };
    el.dispatchEvent(
      new KeyboardEvent('keydown', { key: o.key, code: o.code, keyCode: o.kc, which: o.kc, bubbles: true, cancelable: true })
    );
    el.dispatchEvent(new KeyboardEvent('keyup', { key: o.key, code: o.code, keyCode: o.kc, which: o.kc, bubbles: true, cancelable: true }));
    if (!ok && document.activeElement === el) el.blur();
  }

  // ---------- Windows move out of the keyboard's way ----------
  // Input windows (manager windows, key windows) sit centered and would end up behind the keyboard.
  // If a window reaches into the keyboard, it moves up just far enough to end right above it, and comes back on close.
  // Calculated in stage pixels (the stage is 1920×1080 and only scaled); the keyboard sits at the bottom with a 34 px gap.
  function dodge(on) {
    var boxes = stage.querySelectorAll('#mgr .mg-box, #keybox.on .kb');
    Array.prototype.forEach.call(boxes, function (b) {
      var kb = on && root ? root.querySelector('.osk-box') : null;
      var shift = 0;
      if (kb) {
        var h = b.offsetHeight,
          kbTop = 1080 - 34 - kb.offsetHeight;
        shift = Math.max(0, (1080 + h) / 2 - (kbTop - 24));
        shift = Math.min(shift, Math.max(0, (1080 - h) / 2 - 24)); // never out of the picture at the top
      }
      b.style.transition = 'transform .25s cubic-bezier(.2,.8,.2,1)';
      b.style.transform = shift ? 'translateY(' + -shift + 'px)' : '';
    });
  }

  // ---------- Open / close ----------
  function open(el) {
    if (cur) return;
    cur = el;
    layer = 'abc';
    fr = 2;
    fc = 4;
    fx = null;
    root = document.createElement('div');
    root.id = 'osk';
    sug = [];
    root.innerHTML =
      '<div class="osk-box"><div class="osk-pv"></div><div class="osk-sug"></div><div class="osk-keys"></div>' +
      '<div class="osk-h"><b>A</b>Type<b>B</b>Delete<b>X</b>Space<b>Y</b>Shift<b>LB</b><b>RB</b>Cursor<b>LT</b>Paste</div></div>';
    // Mouse/touch: click a key, the field keeps the focus
    root.addEventListener('mousedown', function (e) {
      e.preventDefault();
    });
    root.addEventListener('click', function (e) {
      var s = e.target.closest('.osk-s');
      if (s) {
        pick(+s.dataset.s);
        return;
      }
      var t = e.target.closest('.osk-k');
      if (!t) return;
      var k = LAYERS[layer][+t.dataset.r][+t.dataset.c];
      setFocus(+t.dataset.r, +t.dataset.c);
      press(k);
    });
    stage.appendChild(root);
    build();
    preview();
    askSuggest(true);
    dodge(true);
    try {
      root.firstChild.animate(
        [
          { transform: 'translateY(60px)', opacity: 0 },
          { transform: 'none', opacity: 1 }
        ],
        { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' }
      );
    } catch (e) {}
  }
  function close() {
    if (!root) {
      cur = null;
      return;
    }
    var r = root;
    dodge(false);
    root = null;
    cur = null;
    keysEl = [];
    sug = [];
    sugSeq++;
    clearTimeout(sugTimer);
    notify();
    try {
      var a = r.firstChild.animate(
        [
          { transform: 'none', opacity: 1 },
          { transform: 'translateY(60px)', opacity: 0 }
        ],
        { duration: 160, easing: 'ease-in', fill: 'forwards' }
      );
      a.onfinish = function () {
        r.remove();
      };
      setTimeout(function () {
        if (r.parentNode) r.remove();
      }, 400);
    } catch (e) {
      r.remove();
    }
  }
  // Field gone or focus elsewhere (e.g. window closed) → keyboard closed
  setInterval(function () {
    if (cur && (!cur.isConnected || document.activeElement !== cur)) close();
  }, 150);

  // ---------- Catch controller input ----------
  function oskAct(a) {
    var k;
    if (a === 'up' || a === 'down' || a === 'left' || a === 'right') {
      move(a);
      sound(a);
      return;
    }
    if (a === 'a' && fr < 0) {
      sound('a');
      pick(fc);
      return;
    }
    if (a === 'a') {
      k = LAYERS[layer][fr][fc];
      press(k);
      sound('a');
      return;
    }
    if (a === 'b') {
      if (!cur.value && selOf(cur)[0] === 0) {
        done(false);
        sound('b');
        return;
      }
      backspace();
      sound('b');
      return;
    }
    if (a === 'x') {
      insert(' ');
      sound('a');
      return;
    }
    if (a === 'y') {
      setLayer(layer === 'up' ? 'abc' : 'up');
      sound('a');
      return;
    }
    if (a === 'lb') {
      caret(-1);
      sound('left');
      return;
    }
    if (a === 'rb') {
      caret(1);
      sound('right');
      return;
    }
    if (a === 'lt') {
      paste();
      sound('a');
      return;
    }
  }
  // Input layer: at the very top while the keyboard is open
  irisInput.layer('osk', 900, function (a) {
    var now = performance.now();
    if (now - lastKey > 60 && now - lastPtr > 400) dev = 'pad';
    if (cur) {
      oskAct(a);
      return true;
    }
    // The field is focused, but the keyboard closed (e.g. after closing): A opens it again
    if (a === 'a' && dev === 'pad' && isText(document.activeElement)) {
      open(document.activeElement);
      return true;
    }
    return false;
  });

  // From the phone: set text / confirm
  function setValue(v) {
    if (!cur) return;
    cur.value = String(v == null ? '' : v);
    try {
      cur.setSelectionRange(cur.value.length, cur.value.length);
    } catch (e) {}
    cur.dispatchEvent(new Event('input', { bubbles: true }));
    preview();
    askSuggest();
  }
  window.irisOSK = {
    open: open,
    close: close,
    isOpen: function () {
      return !!cur;
    },
    setValue: setValue,
    done: done
  };
})();
