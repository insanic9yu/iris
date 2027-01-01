// Iris browser: runs in every web page of the browser (sandbox, isolated context, no Node).
// Makes the page usable with the controller ("jump navigation"):
//  - collects clickable elements (links, buttons, fields …) and jumps with the d-pad to the next one in that direction,
//  - draws the focus frame over the page,
//  - tells the UI what A should do: click (the UI then sends a real mouse click),
//    text field (on-screen keyboard) or select list (Iris menu),
//  - scrolls for stick and triggers.
// Messages: UI → page over channel 'iris-nav', page → UI via sendToHost('iris-nav', …).
// Embedded frames (iframes): this script runs in them too. A on a frame "enters" it: the outer frame
// sends a message in, the inner script reports to the UI, which steers there from then on.
// The page itself sees none of this (isolated context); it gets no access to Iris.
/* global window, document, requestAnimationFrame, getComputedStyle, Event */
(function () {
  'use strict';

  // ---------- Direction choice (pure calculation, also for tests) ----------
  // o: rect of the current element {l,t,r,b}; items: rects of the candidates; dir: up/down/left/right.
  // Returns the candidates in that direction, best first (list of indexes).
  function rank(o, items, dir) {
    var ocx = (o.l + o.r) / 2,
      ocy = (o.t + o.b) / 2,
      out = [];
    for (var i = 0; i < items.length; i++) {
      var c = items[i],
        cx = (c.l + c.r) / 2,
        cy = (c.t + c.b) / 2,
        main,
        side,
        ok;
      if (dir === 'down') {
        ok = cy > o.b - 2 && c.t > o.t + 2;
        main = Math.max(0, c.t - o.b);
        side = Math.max(0, o.l - c.r, c.l - o.r);
      } else if (dir === 'up') {
        ok = cy < o.t + 2 && c.b < o.b - 2;
        main = Math.max(0, o.t - c.b);
        side = Math.max(0, o.l - c.r, c.l - o.r);
      } else if (dir === 'right') {
        ok = cx > o.r - 2 && c.l > o.l + 2;
        main = Math.max(0, c.l - o.r);
        side = Math.max(0, o.t - c.b, c.t - o.b);
      } else {
        ok = cx < o.l + 2 && c.r < o.r - 2;
        main = Math.max(0, o.l - c.r);
        side = Math.max(0, o.t - c.b, c.t - o.b);
      }
      if (!ok) continue;
      var horiz = dir === 'left' || dir === 'right';
      // staying in the same row/column matters more than raw distance
      var score = main + side * (horiz ? 4 : 2.5) + (side > 0 ? 40 : 0) + (horiz ? Math.abs(cy - ocy) : Math.abs(cx - ocx)) * 0.05;
      out.push({ i: i, s: score });
    }
    out.sort(function (a, b) {
      return a.s - b.s;
    });
    return out.map(function (x) {
      return x.i;
    });
  }

  if (typeof document === 'undefined') {
    module.exports = { rank: rank };
    return;
  } // Tests (Node)

  var ipc = require('electron').ipcRenderer;
  function tell(m) {
    m.top = window === window.top;
    try {
      ipc.sendToHost('iris-nav', m);
    } catch (e) {}
  }

  var cur = null; // element with the focus frame
  var color = '#3BC4FF';
  var mouseQuietUntil = 0; // shortly after our own click, do not count mouse movement as "mouse used"
  var ringOn = false;

  var SEL =
    'a[href], button, input:not([type="hidden"]), select, textarea, summary, label[for], [role="button"], [role="link"], [role="tab"], ' +
    '[role="menuitem"], [role="checkbox"], [role="radio"], [role="option"], [role="switch"], [role="combobox"], [role="textbox"], ' +
    '[tabindex]:not([tabindex="-1"]), [contenteditable=""], [contenteditable="true"], [onclick], iframe, video';
  var TOP = window === window.top;
  var TEXT = /^(text|search|email|url|tel|password|number|)$/;

  // ---------- Focus frame (own, isolated layer over the page) ----------
  var host = null,
    ring = null;
  // In fullscreen the fullscreen element is above everything (top layer): the frame must hang inside it, otherwise it is not visible
  function ringParent() {
    var f = document.fullscreenElement;
    return f && !/^(IFRAME|VIDEO|IMG|CANVAS)$/.test(f.tagName) ? f : document.body || document.documentElement;
  }
  function ensureRing() {
    if (ring && host && host.isConnected) {
      if (host.parentNode !== ringParent()) ringParent().appendChild(host);
      return;
    }
    host = document.createElement('iris-focus');
    host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;display:block;contain:strict';
    var sh = host.attachShadow({ mode: 'closed' });
    ring = document.createElement('div');
    sh.appendChild(ring);
    ringParent().appendChild(host);
    styleRing();
  }
  function styleRing() {
    if (!ring) return;
    ring.style.cssText =
      'position:fixed;left:0;top:0;width:0;height:0;border-radius:10px;pointer-events:none;opacity:0;' +
      'transition:left .12s ease-out,top .12s ease-out,width .12s ease-out,height .12s ease-out,opacity .15s;' +
      'box-shadow:0 0 0 3px ' +
      color +
      ',0 0 0 5px rgba(255,255,255,.6),0 0 24px 4px ' +
      color +
      '99';
  }
  function place() {
    if (!ringOn || !cur || !cur.isConnected) {
      if (ring) ring.style.opacity = '0';
      return;
    }
    ensureRing();
    var r = cur.getBoundingClientRect(),
      pad = 3;
    ring.style.left = r.left - pad + 'px';
    ring.style.top = r.top - pad + 'px';
    ring.style.width = r.width + pad * 2 + 'px';
    ring.style.height = r.height + pad * 2 + 'px';
    ring.style.opacity = r.bottom < 0 || r.top > window.innerHeight ? '0' : '1';
  }
  (function loop() {
    if (ringOn) place();
    requestAnimationFrame(loop);
  })(); // follows scrolling and page changes

  // Report links you clicked yourself that want to open in a new window to the main process (popup blocker, browser.js).
  // Only real clicks on visible links: transparent ad layers over the whole page do not count.
  window.addEventListener(
    'click',
    function (e) {
      if (!e.isTrusted) return;
      var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
      if (!a || !/^https?:/i.test(a.href)) return;
      var r = a.getBoundingClientRect(),
        cs = getComputedStyle(a);
      if (r.width * r.height > window.innerWidth * window.innerHeight * 0.6 || +cs.opacity < 0.1 || cs.visibility === 'hidden') return;
      try {
        ipc.send('iris-link', { href: a.href });
      } catch (er) {}
    },
    true
  );

  // Mouse used → frame gone until the next jump with the controller
  window.addEventListener(
    'mousemove',
    function (e) {
      if (Date.now() < mouseQuietUntil || (!e.movementX && !e.movementY)) return;
      ringOn = false;
      place();
    },
    true
  );

  // ---------- Candidates ----------
  function visible(el) {
    if (el.disabled || el.closest('[inert],[aria-hidden="true"]')) return false;
    if (el.checkVisibility) return el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
    var cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none' && +cs.opacity > 0;
  }
  function collect() {
    var vw = window.innerWidth,
      vh = window.innerHeight,
      out = [],
      all = document.querySelectorAll(SEL);
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (el === host) continue;
      var r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) continue;
      if (r.bottom < -vh * 3 || r.top > vh * 4 || r.right < 0 || r.left > vw) continue;
      // whole areas with onclick are no targets (in small embedded frames a button may fill everything)
      if (TOP && r.width * r.height > vw * vh * 0.6 && el.tagName !== 'IFRAME' && el.tagName !== 'VIDEO') continue;
      if (el.tagName === 'IFRAME' && (r.width < 120 || r.height < 80)) continue; // tiny counter iframes
      if (!visible(el)) continue;
      out.push({ el: el, l: r.left, t: r.top, r: r.right, b: r.bottom });
    }
    // nested (e.g. a button in a clickable box): the inner element counts
    return out.filter(function (c) {
      for (var j = 0; j < out.length; j++) if (out[j] !== c && c.el.contains(out[j].el)) return false;
      return true;
    });
  }
  // is something else on top (cookie banner, dialog)? Only checkable in the visible area.
  function reachable(c) {
    var vw = window.innerWidth,
      vh = window.innerHeight;
    var x = Math.min(Math.max((c.l + c.r) / 2, 1), vw - 2),
      y = Math.min(Math.max((c.t + c.b) / 2, 1), vh - 2);
    if (c.b < 0 || c.t > vh) return true;
    var h = document.elementFromPoint(x, y);
    return !!h && (h === c.el || c.el.contains(h) || (h.contains(c.el) && h !== document.body && h !== document.documentElement));
  }
  function rectOf(el) {
    var r = el.getBoundingClientRect();
    return { l: r.left, t: r.top, r: r.right, b: r.bottom };
  }

  // ---------- Scrolling ----------
  function scroller(el) {
    for (var e = el; e && e !== document.body && e !== document.documentElement; e = e.parentElement) {
      var cs = getComputedStyle(e);
      if (/(auto|scroll|overlay)/.test(cs.overflowY) && e.scrollHeight > e.clientHeight + 4) return e;
    }
    return document.scrollingElement || document.documentElement;
  }
  function scrollRoot() {
    var probe = cur && cur.isConnected ? cur : document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
    return scroller(probe);
  }
  function scrollBy(dx, dy, smooth) {
    var s = scrollRoot(),
      y0 = s.scrollTop,
      x0 = s.scrollLeft;
    s.scrollBy({ left: dx, top: dy, behavior: smooth ? 'smooth' : 'instant' });
    if (!smooth && s.scrollTop === y0 && s.scrollLeft === x0 && s !== document.scrollingElement && document.scrollingElement) {
      document.scrollingElement.scrollBy({ left: dx, top: dy, behavior: 'instant' }); // inner field at its end: scroll the page
    }
    return s.scrollTop !== y0 || s.scrollLeft !== x0;
  }
  function canScroll(dir) {
    var s = scrollRoot();
    if (dir === 'down') return s.scrollTop + s.clientHeight < s.scrollHeight - 2;
    if (dir === 'up') return s.scrollTop > 1;
    return false;
  }

  // ---------- Jumping ----------
  var armed = null; // embedded frame that was clicked once already (next A goes inside)
  function setCur(el) {
    if (el !== armed) armed = null; // jumped somewhere else: start over
    cur = el;
    ringOn = true;
    try {
      el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    } catch (e) {}
    place();
  }
  function move(dir) {
    var vw = window.innerWidth,
      vh = window.innerHeight,
      o = null;
    if (cur && cur.isConnected) {
      o = rectOf(cur);
      if (o.b < 0 || o.t > vh)
        o = null; // scrolled away: search from the edge of the view
      else if (!ringOn) {
        ringOn = true;
        place();
        return;
      } // after mouse use: show the frame again first
    }
    if (!o) {
      ringOn = true;
      o =
        dir === 'down'
          ? { l: 0, r: vw, t: -2, b: -1 }
          : dir === 'up'
            ? { l: 0, r: vw, t: vh + 1, b: vh + 2 }
            : dir === 'right'
              ? { l: -2, r: -1, t: 0, b: vh }
              : { l: vw + 1, r: vw + 2, t: 0, b: vh };
    }
    var items = collect(),
      order = rank(o, items, dir),
      best = null;
    for (var k = 0; k < order.length && k < 40; k++) {
      if (reachable(items[order[k]])) {
        best = items[order[k]];
        break;
      }
    }
    if (best) {
      var gap = dir === 'down' ? best.t - vh : dir === 'up' ? -best.b : 0;
      if (gap > vh * 0.35) {
        scrollBy(0, (dir === 'down' ? 1 : -1) * vh * 0.6, true);
        return;
      } // far away: first show the text in between
      setCur(best.el);
      return;
    }
    if ((dir === 'down' || dir === 'up') && canScroll(dir)) {
      scrollBy(0, (dir === 'down' ? 1 : -1) * vh * 0.6, true);
      return;
    }
    tell({ type: 'edge', dir: dir }); // reached the top: Iris jumps to the bar
  }

  // ---------- A ----------
  function labelOf(el) {
    var t = el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.getAttribute('title') || '';
    if (!t && el.labels && el.labels[0]) t = el.labels[0].innerText;
    if (!t) t = el.getAttribute('name') || '';
    return String(t).trim().slice(0, 80);
  }
  function kindOf(el) {
    if (el.tagName === 'SELECT') return 'select';
    if (el.tagName === 'TEXTAREA' || el.isContentEditable || el.getAttribute('role') === 'textbox') return 'text';
    if (el.tagName === 'INPUT' && TEXT.test((el.getAttribute('type') || '').toLowerCase())) return 'text';
    return 'click';
  }
  function clickPoint(el) {
    var r = el.getBoundingClientRect(),
      vw = window.innerWidth,
      vh = window.innerHeight;
    var l = Math.max(r.left, 0),
      t = Math.max(r.top, 0),
      rr = Math.min(r.right, vw),
      b = Math.min(r.bottom, vh);
    return { x: Math.round((l + rr) / 2), y: Math.round((t + b) / 2) };
  }
  function activate() {
    if (!cur || !cur.isConnected || !ringOn) {
      move('down');
      return;
    }
    var el = cur,
      kind = kindOf(el);
    try {
      el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    } catch (e) {}
    if (kind === 'select') {
      tell({
        type: 'select',
        label: labelOf(el),
        index: el.selectedIndex,
        options: Array.prototype.map.call(el.options, function (o) {
          return [
            String(o.label || o.text)
              .trim()
              .slice(0, 120),
            !!o.disabled
          ];
        })
      });
      return;
    }
    if (kind === 'text') {
      var pw = (el.getAttribute('type') || '').toLowerCase() === 'password';
      tell({
        type: 'text',
        label: labelOf(el),
        value: pw ? '' : String(el.isContentEditable ? el.innerText : el.value || '').slice(0, 2000),
        password: pw,
        multi: el.tagName === 'TEXTAREA' || el.isContentEditable
      });
      return;
    }
    var p = clickPoint(el);
    mouseQuietUntil = Date.now() + 1200;
    // embedded frame: first A clicks into the middle like on the page, a second A on the same frame goes inside
    if (el.tagName === 'IFRAME' && el.contentWindow && armed !== el) {
      armed = el;
      tell({ type: 'click', x: p.x, y: p.y });
      return;
    }
    if (el.tagName === 'IFRAME' && el.contentWindow) {
      // entered: the content reports itself (otherwise click into the middle)
      var r = el.getBoundingClientRect();
      tell({ type: 'frame', x: p.x, y: p.y, ox: Math.round(r.left + el.clientLeft), oy: Math.round(r.top + el.clientTop) });
      inside = el;
      insideAt = '';
      try {
        el.contentWindow.postMessage({ irisNav: 'enter', color: color }, '*');
      } catch (e) {}
      return;
    }
    tell({ type: 'click', x: p.x, y: p.y });
  }
  // Where is the entered frame now? Changes in fullscreen, on resize or when scrolling: report again
  var inside = null,
    insideAt = '';
  function reportOffset() {
    if (!inside || !inside.isConnected) return;
    var r = inside.getBoundingClientRect(),
      ox = Math.round(r.left + inside.clientLeft),
      oy = Math.round(r.top + inside.clientTop);
    if (ox + ',' + oy === insideAt) return;
    insideAt = ox + ',' + oy;
    tell({ type: 'offset', ox: ox, oy: oy });
  }
  function later() {
    reportOffset();
    setTimeout(reportOffset, 250);
    setTimeout(reportOffset, 900);
  }
  document.addEventListener('fullscreenchange', later, true);
  window.addEventListener('resize', later);
  window.addEventListener('scroll', reportOffset, true);

  // entered from the outer frame
  window.addEventListener('message', function (e) {
    if (TOP || e.source !== window.parent || !e.data || e.data.irisNav !== 'enter') return;
    if (typeof e.data.color === 'string' && /^#[0-9a-f]{3,8}$/i.test(e.data.color)) {
      color = e.data.color;
      styleRing();
    }
    cur = null;
    ringOn = false;
    var n = collect().length;
    tell({ type: 'entered', count: n });
    if (n) move('down');
  });

  // ---------- Commands from the UI ----------
  ipc.on('iris-nav', function (_e, m) {
    if (!m || typeof m !== 'object') return;
    switch (m.cmd) {
      case 'move':
        move(String(m.dir));
        break;
      case 'activate':
        activate();
        break;
      case 'checkText': {
        // after a pointer click: is the cursor now in a text field?
        var f = document.activeElement;
        if (f && f !== document.body && kindOf(f) === 'text') {
          cur = f;
          ringOn = true;
          activate();
          ringOn = false;
          place();
        }
        break;
      }
      case 'scroll':
        scrollBy(+m.dx || 0, +m.dy || 0, !!m.smooth);
        break;
      case 'cfg':
        if (typeof m.color === 'string' && /^#[0-9a-f]{3,8}$/i.test(m.color)) {
          color = m.color;
          styleRing();
        }
        break;
      case 'reset':
        cur = null;
        ringOn = false;
        place();
        break;
      case 'show':
        ringOn = !!(cur && cur.isConnected);
        place();
        break;
      case 'hide':
        ringOn = false;
        place();
        break; // while an embedded frame is being steered
      case 'exitFs':
        if (document.fullscreenElement) document.exitFullscreen().catch(function () {});
        inside = null;
        break;
      case 'prepFill': // enter text: focus the field and select its content, Iris then types the new text
        if (!cur || !cur.isConnected) break;
        try {
          cur.focus({ preventScroll: true });
        } catch (e) {}
        try {
          if (cur.select) cur.select();
          else {
            var rg = document.createRange();
            rg.selectNodeContents(cur);
            var se = window.getSelection();
            se.removeAllRanges();
            se.addRange(rg);
          }
        } catch (e) {}
        tell({ type: 'ready' });
        break;
      case 'choose':
        if (!cur || cur.tagName !== 'SELECT') break;
        cur.selectedIndex = +m.index;
        cur.dispatchEvent(new Event('input', { bubbles: true }));
        cur.dispatchEvent(new Event('change', { bubbles: true }));
        break;
    }
  });
  window.addEventListener('pagehide', function () {
    cur = null;
  });
})();
