// Steam in Iris: the background of the own profile. Like the banner on Home it lies over the whole width behind the header
// and fades into the page. Animated Steam backgrounds are videos: they play only while the profile is visible and Iris
// has the focus (not behind a running game), and not at all with "reduce motion" (then their still picture).
(function () {
  var stage = document.getElementById('stage');
  if (!stage) return;
  var el = null,
    key = '';
  var still = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  function node() {
    if (el) return el;
    el = document.createElement('div');
    el.className = 'pfbg';
    el.setAttribute('aria-hidden', 'true');
    var after = document.getElementById('herobg');
    stage.insertBefore(el, after ? after.nextSibling : stage.firstChild);
    return el;
  }
  function sync() {
    var v = el && el.querySelector('video');
    if (!v) return;
    if (stage.dataset.view === 'profile' && !document.hidden && document.hasFocus()) {
      var p = v.play();
      if (p && p.catch) p.catch(function () {});
    } else v.pause();
  }
  // P: the profile ({ banner, bannerVideo }); shift: how far the page is scrolled, the picture goes up with it
  function set(P, shift) {
    var video = still ? '' : P.bannerVideo || '',
      pic = P.banner || '',
      k = pic + '|' + video;
    stage.classList.toggle('has-pfbg', !!(pic || video));
    node().style.transform = 'translateY(' + -(shift || 0) + 'px)';
    if (k !== key) {
      key = k;
      el.textContent = '';
      if (video) {
        var v = document.createElement('video');
        v.muted = true;
        v.loop = true;
        v.playsInline = true;
        v.disablePictureInPicture = true;
        if (pic) v.poster = pic;
        v.src = video;
        el.appendChild(v);
      } else if (pic) {
        var i = document.createElement('img'); // also plays a background that is a GIF
        i.alt = '';
        i.src = pic;
        el.appendChild(i);
      }
    }
    sync();
  }
  function clear() {
    key = '';
    if (el) el.textContent = '';
    stage.classList.remove('has-pfbg');
  }

  if (window.MutationObserver) new MutationObserver(sync).observe(stage, { attributes: true, attributeFilter: ['data-view'] });
  document.addEventListener('visibilitychange', sync);
  window.addEventListener('focus', sync);
  window.addEventListener('blur', sync);
  window.irisProfileBg = { set: set, clear: clear };
})();
