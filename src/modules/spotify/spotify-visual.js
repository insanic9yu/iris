// Visualizer of the Spotify page "Now Playing" (theme "Reactor"): the wireframe sphere of the theme pulses with the bass,
// around the cover a ring of bars shows the spectrum. The sound comes from this PC (audio-loopback.js); while Spotify
// plays on another device there is nothing to hear and the bars only breathe slowly.
// Runs only while the page is visible: spotify-view.js calls sync() when it draws the page.
(function () {
  var N = window.irisNative;
  var SIZE = 760,
    BARS = 96,
    INNER = 196, // radius of the ring of bars
    LEN = 150;
  var box = null,
    orb,
    core,
    glow,
    cv,
    g,
    raf = 0,
    watch = 0,
    art = '';
  var away = false; // stopped because Iris was in the background: coming back is not "opening the page"
  var stream = null,
    ctx = null,
    an = null,
    data = null,
    asked = false,
    listenTimer = 0;
  var level = new Float32Array(BARS / 2),
    bass = 0;

  function stage() {
    return document.getElementById('stage');
  }
  // the page is on screen and Iris is in front
  function wanted() {
    var s = stage();
    return !!(s && s.dataset.view === 'media' && s.querySelector('#steamv .spv-nowpage') && !document.hidden && document.hasFocus());
  }
  function build() {
    var src = document.querySelector('.rx-orb');
    box = document.createElement('div');
    box.className = 'spviz';
    box.setAttribute('aria-hidden', 'true');
    box.innerHTML =
      '<i class="spviz-glow"></i><div class="spviz-orb"><svg viewBox="-480 -480 960 960">' +
      (src ? src.innerHTML : '') +
      '</svg></div><canvas></canvas><div class="spviz-cover"></div>';
    stage().appendChild(box);
    glow = box.querySelector('.spviz-glow');
    orb = box.querySelector('.spviz-orb');
    core = box.querySelector('.spviz-cover');
    cv = box.querySelector('canvas');
    cv.width = cv.height = SIZE;
    g = cv.getContext('2d');
  }

  // ---------- Sound of the PC ----------
  // called by the main process (it provides the "user gesture" the capture needs)
  function capture() {
    var md = navigator.mediaDevices;
    if (stream || !md || !md.getDisplayMedia) return;
    md.getDisplayMedia({ video: true, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } })
      .then(function (s) {
        s.getVideoTracks().forEach(function (t) {
          t.stop(); // only the sound is needed
        });
        if (!wanted() || !s.getAudioTracks().length) {
          s.getTracks().forEach(function (t) {
            t.stop();
          });
          return;
        }
        stream = s;
        ctx = new AudioContext();
        an = ctx.createAnalyser(); // not connected to the speakers: that would echo
        an.fftSize = 2048;
        an.smoothingTimeConstant = 0.7;
        an.minDecibels = -85;
        an.maxDecibels = -20;
        ctx.createMediaStreamSource(s).connect(an);
        data = new Uint8Array(an.frequencyBinCount);
      })
      .catch(function (e) {
        console.warn('visualizer: no sound', e && e.message);
      });
  }
  function release() {
    if (stream)
      stream.getTracks().forEach(function (t) {
        t.stop();
      });
    if (ctx) ctx.close();
    stream = ctx = an = data = null;
    clearTimeout(listenTimer);
    asked = false;
  }

  // ---------- Drawing ----------
  // loudness 0..1 per bar, logarithmic from 40 Hz to 12 kHz
  function measure(t, playing) {
    var heard = false,
      i;
    if (an) an.getByteFrequencyData(data);
    for (i = 0; i < level.length; i++) {
      var v = 0;
      if (an && playing) {
        var hz = ctx.sampleRate / an.fftSize,
          lo = Math.floor((40 * Math.pow(300, i / level.length)) / hz),
          hi = Math.max(lo + 1, Math.floor((40 * Math.pow(300, (i + 1) / level.length)) / hz));
        for (var b = lo; b < hi && b < data.length; b++) v = Math.max(v, data[b] / 255);
        v = Math.pow(v, 1.6) * (0.85 + (i / level.length) * 0.4); // highs are quieter by nature
        if (v > 0.02) heard = true;
      }
      level[i] += (Math.min(1, v) - level[i]) * (v > level[i] ? 0.6 : 0.18); // fast up, slow down
    }
    if (!heard) for (i = 0; i < level.length; i++) level[i] = Math.max(level[i], 0.05 + 0.04 * Math.sin(t / 600 + i / 3));
    var low = 0;
    for (i = 0; i < 6; i++) low += level[i];
    bass += (low / 6 - bass) * 0.35;
  }
  function draw() {
    var c = SIZE / 2;
    g.clearRect(0, 0, SIZE, SIZE);
    g.lineCap = 'round';
    g.lineWidth = 7;
    for (var i = 0; i < BARS; i++) {
      // mirrored: lows at the bottom, highs at the top, left and right alike
      var v = level[i < BARS / 2 ? i : BARS - 1 - i],
        a = Math.PI / 2 + ((i + 0.5) / BARS) * Math.PI * 2,
        x = Math.cos(a),
        y = Math.sin(a),
        len = 4 + v * LEN;
      g.strokeStyle = 'hsla(' + (88 - v * 14) + ',100%,' + (45 + v * 25) + '%,' + (0.45 + v * 0.55) + ')';
      g.beginPath();
      g.moveTo(c + x * INNER, c + y * INNER);
      g.lineTo(c + x * (INNER + len), c + y * (INNER + len));
      g.stroke();
    }
    orb.style.transform = 'scale(' + (0.96 + bass * 0.16).toFixed(3) + ')';
    core.style.transform = 'scale(' + (1 + bass * 0.06).toFixed(3) + ')';
    glow.style.opacity = (0.25 + bass * 0.75).toFixed(3);
  }
  function player() {
    var s = window.irisSpotify ? irisSpotify.state() : null;
    return s && s.player && !s.player.idle ? s.player : null;
  }
  function frame(t) {
    if (!wanted()) {
      stop();
      return;
    }
    var p = player(),
      url = (p && p.art) || '';
    if (url !== art) {
      art = url;
      core.style.backgroundImage = url ? 'url("' + url.replace(/["\\]/g, '') + '")' : '';
    }
    measure(t, !!(p && p.playing));
    draw();
    raf = requestAnimationFrame(frame);
  }
  // ---------- Flying in and back ----------
  var FAST = 'cubic-bezier(0.25,0.7,0.25,1)'; // moves at once and settles softly
  var leaving = null; // timers of a running way back
  function still() {
    return !orb.animate || matchMedia('(prefers-reduced-motion: reduce)').matches;
  }
  // the sphere of the background (css/reactor.css), as a transform of the visualizer's sphere; null if there is none
  function background() {
    var bgOrb = document.querySelector('.rx-orb');
    if (!bgOrb) return null;
    var cs = getComputedStyle(bgOrb),
      size = parseFloat(cs.width) || 960,
      dx = 1920 - (parseFloat(cs.right) || 0) - size / 2 - (box.offsetLeft + SIZE / 2),
      dy = (parseFloat(cs.top) || 0) + size / 2 - (box.offsetTop + SIZE / 2);
    return 'translate(' + dx + 'px,' + dy + 'px) scale(' + size / SIZE + ')';
  }
  // Opening the page: the big sphere flies into the middle and shrinks; once it is there, the cover bursts out of its
  // center and the ring of bars grows out of the cover
  function enter() {
    var from = background();
    if (still() || !from) return;
    orb.animate([{ transform: from, opacity: 0.55 }, {}], { duration: 520, easing: FAST });
    core.animate(
      [
        { transform: 'scale(0)', filter: 'brightness(3.5)' },
        { transform: 'scale(1.1)', filter: 'brightness(1.5)', offset: 0.7 },
        { filter: 'brightness(1)' }
      ],
      { duration: 460, delay: 240, easing: 'cubic-bezier(0.3,0.7,0.3,1)', fill: 'backwards' }
    );
    // a flash of light in the sphere, just before the cover shows
    glow.animate([{ opacity: 0, transform: 'scale(0.1)' }, { opacity: 1, transform: 'scale(1.35)', offset: 0.45 }, {}], {
      duration: 600,
      delay: 180,
      easing: 'ease-out',
      fill: 'backwards'
    });
    cv.animate([{ opacity: 0, transform: 'scale(0.4)' }, {}], {
      duration: 340,
      delay: 460,
      easing: 'cubic-bezier(0.2,0.8,0.2,1)',
      fill: 'backwards'
    });
  }
  function hide() {
    cancelLeave();
    box.style.display = 'none';
    stage().classList.remove('spviz-on');
  }
  // Leaving the page: the same way back. The bars draw in, the cover sinks into the sphere, then the sphere flies
  // behind the new page and fades over into the sphere of the background.
  function leave() {
    var to = background(),
      s = stage(),
      sec = document.getElementById('steamv');
    if (still() || !to) {
      hide();
      return;
    }
    if (sec) s.insertBefore(box, sec);
    cv.animate([{}, { opacity: 0, transform: 'scale(0.4)' }], { duration: 250, easing: 'ease-in', fill: 'forwards' });
    core.animate(
      [{}, { transform: 'scale(1.1)', filter: 'brightness(1.5)', offset: 0.25 }, { transform: 'scale(0)', filter: 'brightness(3.5)' }],
      { duration: 450, delay: 100, easing: 'cubic-bezier(0.5,0,0.8,0.4)', fill: 'forwards' }
    );
    glow.animate([{}, { opacity: 1, transform: 'scale(1.2)', offset: 0.6 }, { opacity: 0, transform: 'scale(0.1)' }], {
      duration: 500,
      delay: 200,
      easing: 'ease-in',
      fill: 'forwards'
    });
    orb.animate([{ opacity: 1 }, { transform: to, opacity: 0.55, offset: 0.75 }, { transform: to, opacity: 0 }], {
      duration: 1100,
      delay: 450,
      easing: 'cubic-bezier(0.65,0,0.2,1)',
      fill: 'forwards'
    });
    leaving = [
      setTimeout(function () {
        s.classList.remove('spviz-on'); // the sphere of the background fades in while ours fades out
      }, 1200),
      setTimeout(hide, 1550)
    ];
  }
  function cancelLeave() {
    if (leaving) leaving.forEach(clearTimeout);
    leaving = null;
    [orb, cv, core, glow].forEach(function (el) {
      if (el.getAnimations)
        el.getAnimations().forEach(function (a) {
          if (!a.animationName) a.cancel(); // keep the CSS animations
        });
    });
  }
  function stop() {
    var running = !!raf;
    away = document.hidden || !document.hasFocus();
    cancelAnimationFrame(raf);
    clearInterval(watch);
    raf = watch = 0;
    release();
    if (!box || !running) return;
    if (away) hide();
    else leave();
  }
  function sync() {
    if (!wanted()) return;
    if (!box) build();
    var opening = !raf && !away;
    away = false;
    if (opening) {
      cancelLeave(); // opened again on the way back
      stage().insertBefore(box, stage().querySelector('.legend')); // under the menus, like the page itself
    }
    box.style.display = '';
    stage().classList.add('spviz-on'); // hides the sphere of the background
    if (N && !stream && !asked) {
      asked = true;
      // starting the capture can stall the window for a moment: only after the way in
      listenTimer = setTimeout(
        function () {
          N.invoke('audio_listen');
        },
        opening ? 900 : 0
      );
    }
    if (opening) enter();
    if (!raf) raf = requestAnimationFrame(frame);
    // frames pause while Iris is hidden (a game in front): check on a timer too, so the capture really ends
    if (!watch)
      watch = setInterval(function () {
        if (!wanted()) stop();
      }, 500);
  }
  // back in front: start again if the page is still open
  window.addEventListener('focus', function () {
    setTimeout(sync, 100);
  });

  window.irisSpotifyVisual = { sync: sync, capture: capture };
})();
