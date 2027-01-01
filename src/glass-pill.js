// Iris – glass pill under the selected tab (top bar, store tabs) (from app.js).
// Glass pill under the selected tab of the top bar: floats to the new position via a CSS transition
// Shared by the top bar and the store tabs: host = row with the tabs, cur = selected tab.
// The state (last position, timer) hangs as a property on the element, because irisMorph resets attributes on redraw.
(function () {
  // from other files of the UI (namespace Iris, see util.js)
  var { $ } = Iris.app;
  // for other files: Iris.pill.<name>
  Object.assign(Iris.pill, { glassPill, pillsGlass, navPill });
  function glassPill(host, cur, instant) {
    if (!host || !cur || !cur.offsetWidth) return;
    if (host.classList.contains('sv-chips')) return chipFill(host, cur, instant);
    var pill = host.querySelector(':scope > .navpill');
    if (!pill) {
      pill = document.createElement('i');
      pill.className = 'navpill';
      host.appendChild(pill);
    }
    var x = cur.offsetLeft,
      first = pill._x == null,
      moved = pill._x !== x;
    if (instant || first) pill.classList.add('still');
    pill.style.top = cur.offsetTop + 'px';
    pill.style.height = cur.offsetHeight + 'px';
    pill.style.width = cur.offsetWidth + 'px';
    pill.style.transform = 'translateX(' + x + 'px)';
    pill._x = x;
    pill.classList.add('ready');
    if (pill.classList.contains('still')) {
      void pill.offsetWidth;
      pill.classList.remove('still');
    } else if (moved) {
      pill.classList.add('swim');
      clearTimeout(pill._t);
      pill._t = setTimeout(function () {
        pill.classList.remove('swim');
      }, 550);
    }
  }
  // Store tabs (.sv-chips): single pills with gaps between them. A sliding pill would visibly travel over the
  // background there, so the new tab fills itself with blue, from the side you come from, and the old one
  // empties toward the same side (the pill in .sv-chip::before grows or shrinks, see glass.css).
  // The motion runs via Web Animations and hangs on the clock time of the switch: if the store redraws the tabs
  // (e.g. "Loading…" and then the results) and new elements appear, the animation continues on them at the same
  // point instead of starting over. The state hangs on the section (survives redraws);
  // the labels of the tabs tell whether it is still the same store.
  var CHIP_IN = 220,
    CHIP_OUT = 160,
    CHIP_W = '60px';
  function chipKeys(kind, right) {
    var side = (kind === 'in') === right ? 'right' : 'left'; // in from the left: right edge grows; out to the right: left edge moves
    var small = {},
      full = {};
    small[side] = 'calc(100% - ' + CHIP_W + ')';
    full[side] = '0px';
    if (kind === 'in') return [Object.assign({ opacity: 0 }, small), { opacity: 1, offset: 0.35 }, Object.assign({ opacity: 1 }, full)];
    return [Object.assign({ opacity: 1 }, full), Object.assign({ opacity: 0 }, small)];
  }
  function chipAnim(el, kind, mv, now) {
    if (!el || now - mv.t >= (kind === 'in' ? CHIP_IN : CHIP_OUT)) return; // already done: start nothing more
    if (kind === 'out') el.classList.add(mv.right ? 'out-r' : 'out-l'); // so the ::before of the old tab still exists
    if (el._chipMv === mv || !el.animate) return; // already running on this element
    el._chipMv = mv;
    try {
      var an = el.animate(chipKeys(kind, mv.right), {
        duration: kind === 'in' ? CHIP_IN : CHIP_OUT,
        fill: 'both',
        pseudoElement: '::before',
        easing: kind === 'in' ? 'cubic-bezier(0.32, 0.72, 0, 1)' : 'cubic-bezier(0.55, 0, 0.75, 0.4)'
      });
      an.currentTime = Math.max(0, now - mv.t); // new element: continue at the same point
      // in: afterwards the CSS applies again (full pill); out: stays invisible until the class is gone
      an.onfinish = function () {
        if (kind === 'in') {
          try {
            an.cancel();
          } catch (e) {}
          return;
        }
        el.classList.remove('out-l', 'out-r');
        try {
          an.cancel();
        } catch (e) {}
      };
    } catch (e) {}
  }
  function chipFill(host, cur, instant) {
    var chips = Array.prototype.slice.call(host.querySelectorAll('.sv-chip')),
      i = chips.indexOf(cur),
      now = Date.now();
    var keep = host.closest('section') || host;
    var sig = chips
      .map(function (c) {
        return c.textContent;
      })
      .join('|');
    var st = keep._chips && keep._chips.sig === sig ? keep._chips : (keep._chips = { sig: sig, at: null, mv: null });
    var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (st.at != null && st.at !== i && !instant && !reduce) st.mv = { from: st.at, to: i, right: i > st.at, t: now };
    st.at = i;
    var mv = st.mv;
    chips.forEach(function (c) {
      c.classList.remove('out-l', 'out-r');
    });
    if (!mv || now - mv.t > Math.max(CHIP_IN, CHIP_OUT)) {
      st.mv = null;
      return;
    }
    chipAnim(chips[mv.to], 'in', mv, now);
    chipAnim(chips[mv.from], 'out', mv, now);
    clearTimeout(st.timer);
    st.timer = setTimeout(
      function () {
        if (st.mv !== mv) return;
        st.mv = null;
        Array.prototype.forEach.call(host.querySelectorAll('.sv-chip'), function (c) {
          c.classList.remove('out-l', 'out-r');
        });
      },
      Math.max(CHIP_IN, CHIP_OUT) + 20
    );
  }
  function pillsGlass(instant) {
    var ps = $('pills');
    if (ps) glassPill(ps, ps.querySelector('[aria-pressed="true"]'), instant);
  }
  function navPill(instant) {
    var nv = $('nav');
    if (nv) glassPill(nv, nv.querySelector('[aria-current]'), instant);
  }
  addEventListener('resize', function () {
    navPill(true);
    pillsGlass(true);
  });
  if (window.ResizeObserver)
    new ResizeObserver(function () {
      navPill(true);
      pillsGlass(true);
    }).observe($('nav')); // font loaded, boot animation over …
  if (document.fonts && document.fonts.ready)
    document.fonts.ready.then(function () {
      navPill(true);
      pillsGlass(true);
    });
})();
