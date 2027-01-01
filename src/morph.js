// Iris – irisMorph and restartAnim (formerly in app.js). Runs before app.js.
// Take new HTML into a container without throwing away existing elements.
// innerHTML replaces all elements every time: transitions (sliding, zoom on focus) then never run,
// images reload and flicker. irisMorph only changes what really differs.
(function () {
  // for other files: Iris.morph.<name>
  Object.assign(Iris.morph, { irisMorph, restartAnim });
  function irisMorph(el, html) {
    var t = document.createElement('template');
    t.innerHTML = html;
    morphKids(el, t.content);
  }
  function morphSame(a, b) {
    if (a.nodeType !== b.nodeType) return false;
    if (a.nodeType !== 1) return true;
    return a.tagName === b.tagName && a.getAttribute('data-id') === b.getAttribute('data-id');
  }
  function morphKids(a, b) {
    var an = a.firstChild,
      bn = b.firstChild;
    while (bn) {
      var bNext = bn.nextSibling;
      if (!an) a.appendChild(bn);
      else {
        var aNext = an.nextSibling;
        if (morphSame(an, bn)) morphNode(an, bn);
        else a.replaceChild(bn, an);
        an = aNext;
      }
      bn = bNext;
    }
    while (an) {
      var n = an.nextSibling;
      a.removeChild(an);
      an = n;
    }
  }
  function morphNode(a, b) {
    if (a.nodeType !== 1) {
      if (a.nodeValue !== b.nodeValue) a.nodeValue = b.nodeValue;
      return;
    }
    var tag = a.tagName;
    // Leave an image/video with the same source unchanged (also after an error fallback image)
    if ((tag === 'IMG' || tag === 'VIDEO') && (a._want != null ? a._want : a.getAttribute('src')) === b.getAttribute('src')) {
      a._want = b.getAttribute('src');
      return;
    }
    var keepNoimg = a.classList && a.classList.contains('noimg'),
      keepNopop = a.classList && a.classList.contains('nopop');
    var i, at;
    for (i = a.attributes.length - 1; i >= 0; i--) {
      at = a.attributes[i].name;
      if (!b.hasAttribute(at)) a.removeAttribute(at);
    }
    for (i = 0; i < b.attributes.length; i++) {
      at = b.attributes[i];
      if (a.getAttribute(at.name) !== at.value) a.setAttribute(at.name, at.value);
    }
    if (keepNopop) a.classList.add('nopop'); // do not bounce up belatedly on redraw
    if (tag === 'IMG' || tag === 'VIDEO') {
      a._want = b.getAttribute('src');
      a._dead = false;
      return;
    }
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    morphKids(a, b);
    if (keepNoimg) {
      var im = a.querySelector(':scope > img');
      if (im && im._dead) a.classList.add('noimg');
    }
  }
  function restartAnim(el) {
    if (!el) return;
    el.style.animation = 'none';
    void el.offsetWidth;
    el.style.animation = '';
  }
})();
