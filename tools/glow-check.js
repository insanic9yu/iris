// Glow check for the screenshot test (tools/shot.js): finds selectable elements whose focus ring and glow would be cut
// off by a container (overflow hidden, clip, auto or scroll) or by the window edge.
//
// How: every visible element in the scene is selected once on trial (class "on", then "foc", the two focus classes
// of Iris); elements whose outer box-shadow appears or grows through it are selectable. From the shadow (offset,
// blur, spread) and the scale of the selected state follows the area the light covers. If it reaches beyond the inner
// edge of a clipping parent (or the window), the light is cut off there. Animations and transitions are switched off
// during the check, so the final selected state is measured.
//
// Rule that follows (docs/DEVELOPMENT.md, "Focus glow"): a container that clips (overflow other than visible) needs
// room for the glow of its children: padding of at least var(--glow-room) on the sides where selectable children
// can reach, with a negative margin of the same size if the layout should not move.
/* global window, document, getComputedStyle */ // the check runs in the page (browser globals)
'use strict';

// Runs in the page; returns [{ el, box, side, px }] (descriptions, not nodes)
function glowCheck(onlyFocused) {
  const BLUR_SEEN = 0.75; // the outer quarter of a blurred shadow is too faint to see (below about 3 % intensity)
  const TOLERANCE = 2; // px
  const FOCUS = ['on', 'foc'];
  const vw = window.innerWidth,
    vh = window.innerHeight;

  const off = document.createElement('style');
  off.textContent = '*,*::before,*::after{transition:none!important;animation:none!important}';
  document.head.appendChild(off);

  const name = el => {
    const c = typeof el.className === 'string' ? el.className.trim().split(/\s+/).slice(0, 3).join('.') : '';
    const t = (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 24);
    return el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (c ? '.' + c : '') + (t ? ' "' + t + '"' : '');
  };
  // outer shadows of an element: [{ x, y, blur, spread }]
  function shadows(el) {
    const s = getComputedStyle(el).boxShadow;
    if (!s || s === 'none') return [];
    const parts = [];
    let depth = 0,
      cur = '';
    for (const ch of s) {
      if (ch === '(') depth++;
      if (ch === ')') depth--;
      if (ch === ',' && !depth) {
        parts.push(cur);
        cur = '';
      } else cur += ch;
    }
    parts.push(cur);
    return parts
      .filter(p => !/\binset\b/.test(p))
      .filter(p => !/rgba\([^)]*,\s*0\)/.test(p) && !/\btransparent\b/.test(p))
      .map(p => {
        const n = (p.replace(/rgba?\([^)]*\)|color-mix\(.*\)|#[0-9a-f]+|[a-z-]+\(/gi, ' ').match(/-?[\d.]+px/g) || []).map(parseFloat);
        return { x: n[0] || 0, y: n[1] || 0, blur: n[2] || 0, spread: n[3] || 0 };
      });
  }
  // area the light of an element covers (bounding box with scale, plus the visible part of its shadows)
  function lightRect(el) {
    const r = el.getBoundingClientRect();
    const k = el.offsetWidth ? r.width / el.offsetWidth : 1;
    const o = { l: r.left, t: r.top, r: r.right, b: r.bottom };
    for (const s of shadows(el)) {
      const e = (s.spread + s.blur * BLUR_SEEN) * k;
      if (e <= 0 && !s.x && !s.y) continue;
      o.l = Math.min(o.l, r.left - e + s.x * k);
      o.t = Math.min(o.t, r.top - e + s.y * k);
      o.r = Math.max(o.r, r.right + e + s.x * k);
      o.b = Math.max(o.b, r.bottom + e + s.y * k);
    }
    return o;
  }
  // clipping parents with their inner edge; the window counts as one
  function clips(el) {
    const L = [];
    for (let p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) {
      const cs = getComputedStyle(p);
      const cx = cs.overflowX !== 'visible',
        cy = cs.overflowY !== 'visible';
      if (!cx && !cy) continue;
      const r = p.getBoundingClientRect();
      const m = cs.overflowX === 'clip' || cs.overflowY === 'clip' ? parseFloat(cs.overflowClipMargin) || 0 : 0;
      L.push({
        el: p,
        x: cx,
        y: cy,
        l: r.left + parseFloat(cs.borderLeftWidth) - m,
        t: r.top + parseFloat(cs.borderTopWidth) - m,
        r: r.right - parseFloat(cs.borderRightWidth) + m,
        b: r.bottom - parseFloat(cs.borderBottomWidth) + m
      });
    }
    L.push({ el: null, x: true, y: true, l: 0, t: 0, r: vw, b: vh });
    return L;
  }
  const inside = (r, c) => (!c.x || (r.left >= c.l - 1 && r.right <= c.r + 1)) && (!c.y || (r.top >= c.t - 1 && r.bottom <= c.b + 1));
  const visible = el =>
    el.checkVisibility ? el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) : el.offsetParent !== null;

  // the light of the selected state of el (or its parts) against its clipping parents
  function test(el, found) {
    for (const g of [el, ...el.querySelectorAll('*')].slice(0, 60)) {
      if (!shadows(g).length || !visible(g)) continue;
      const lr = lightRect(g);
      for (const c of clips(g)) {
        const cut = [];
        if (c.x && c.l - lr.l > TOLERANCE) cut.push(['left', c.l - lr.l]);
        if (c.x && lr.r - c.r > TOLERANCE) cut.push(['right', lr.r - c.r]);
        if (c.y && c.t - lr.t > TOLERANCE) cut.push(['top', c.t - lr.t]);
        if (c.y && lr.b - c.b > TOLERANCE) cut.push(['bottom', lr.b - c.b]);
        for (const [side, px] of cut) found.push({ el: name(g), box: c.el ? name(c.el) : 'window', side, px: Math.round(px) });
      }
    }
  }
  const glowOf = el =>
    [el, ...el.querySelectorAll('*')]
      .slice(0, 60)
      .map(g => shadows(g).reduce((a, s) => a + s.spread + s.blur, 0))
      .join(',');

  const found = [];
  const all = [...document.body.querySelectorAll('*')].filter(el => {
    if (!visible(el)) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 16 || r.height < 16 || r.width * r.height > vw * vh * 0.4) return false;
    const now = FOCUS.some(c => el.classList.contains(c));
    if (onlyFocused && !now) return false;
    // only what is fully in view where it stands now: things scrolled away are not reachable without scrolling.
    // What is selected right now is always checked (enlarged, it may reach over the edge: exactly what is looked for)
    if (!now && !clips(el).every(c => inside(r, c))) return false;
    // not covered by something else (a menu or window above it): only what can be selected right now
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!top && (el.contains(top) || top.contains(el));
  });
  // inside a faded row (mask-image) an element at the edge is only half in view; selecting it scrolls the row, so
  // only the walk (shot.js, real moves) shows where it ends up
  const masked = el => {
    for (let p = el.parentElement; p; p = p.parentElement) {
      const cs = getComputedStyle(p);
      if ((cs.maskImage || cs.webkitMaskImage || 'none') !== 'none') return true;
    }
    return false;
  };
  for (const el of all) {
    const has = FOCUS.filter(c => el.classList.contains(c));
    if (has.length) {
      test(el, found);
      continue;
    }
    if (onlyFocused || masked(el)) continue;
    const before = glowOf(el);
    for (const c of FOCUS) {
      el.classList.add(c);
      if (glowOf(el) !== before) test(el, found);
      el.classList.remove(c);
    }
  }
  off.remove();
  // one line per element, container and side (the largest cut)
  const seen = new Map();
  for (const f of found) {
    const k = f.el + '|' + f.box + '|' + f.side;
    if (!seen.has(k) || seen.get(k).px < f.px) seen.set(k, f);
  }
  return [...seen.values()];
}

// source: every element on trial; focused: only what is selected right now (after each move of the walk in shot.js)
module.exports = { source: '(' + glowCheck.toString() + ')()', focused: '(' + glowCheck.toString() + ')(true)' };
