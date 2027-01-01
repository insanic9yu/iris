// Iris – marks the button hints A, B, X and Y with data-pad="a|b|x|y", so a theme can color them (CSS cannot select by text).
// One observer for the whole page: also covers hints drawn later by views and modules. Colors: css/reactor.css.
(function () {
  // the same elements as the "Controller buttons" rule in css/glass.css
  var SEL =
    ':is(.mg-foot, .legend, .st-hint, .hub-h, .al-dh, .gm-hint, .gb-hint, .bw-hint, .osk-h, .rq-h, .su-foot) b, .sv-btn .kk, .pf-chg .kk';
  function mark(el) {
    var t = el.textContent.trim().toLowerCase();
    var pad = /^[abxy]$/.test(t) ? t : null;
    if (el.getAttribute('data-pad') === pad) return;
    if (pad) el.setAttribute('data-pad', pad);
    else el.removeAttribute('data-pad');
  }
  function scan(node) {
    var el = node.nodeType === 1 ? node : node.parentElement;
    if (!el) return;
    var own = el.closest(SEL);
    if (own) mark(own);
    else Array.prototype.forEach.call(el.querySelectorAll(SEL), mark);
  }
  new MutationObserver(function (list) {
    list.forEach(function (m) {
      if (m.type === 'childList') {
        Array.prototype.forEach.call(m.addedNodes, scan);
        var own = m.target.nodeType === 1 && m.target.closest(SEL); // new text inside a hint
        if (own) mark(own);
      } else scan(m.target); // text changed, or a redraw (irisMorph) removed the attribute
    });
  }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['data-pad'] });
  scan(document.body);
})();
