// Iris – boot animation (style "Reactor" or "Legacy", transition into the menu) and the first build of the menu.
// Runs after app.js and sound.js (uses $, stage, S, sfxBoot, playBoot, musOK, build).
(function () {
  // from other files of the UI (namespace Iris, see util.js)
  var { $, stage } = Iris.app;
  var { build } = Iris.home;
  var { playBoot, sfxBoot } = Iris.sound;
  // for other files: Iris.boot.<name>
  Object.assign(Iris.boot, { skipBoot });
  Iris.boot.boot = $('boot');
  $('bootart').innerHTML =
    Iris.logo.inner() +
    // bright outline ("neon tube"), only shown by the style "Legacy"
    '<g class="bcore" fill="none" stroke="#fff" stroke-width="0.9" stroke-linejoin="round">' +
    Iris.logo.outline() +
    '</g>';
  // Effects of the boot animation (css/boot.css). Settings → Startup animation: 0 = "Reactor", 1 = "Legacy" (the saucer; CSS class "ufo"), 2 = off.
  // Everything hangs on --T (duration) and --cy (vertical center of the logo, measured below).
  // "Legacy" (ufo), timed to the boot sound: night sky with nebula, a saucer rim with six lights that light up one per bell,
  // a wave, a beam of light rising to the logo and a flash when the chord sets in, the logo built up line by line.
  function ufoEffects() {
    var h = '<div class="bneb"><i></i><i></i><i></i></div><div class="bstars">';
    // stars at fixed, spread-out places (the same on every start), a few bright ones with a cross of light
    for (var j = 0; j < 110; j++) {
      var g = j % 19 === 7;
      h +=
        '<i class="bstar' +
        (g ? ' g' : '') +
        '" style="--x:' +
        Math.round((((j * 0.618034) % 1) * 1920 + Math.sin(j * 7.1) * 30 + 1920) % 1920) +
        'px;--y:' +
        Math.round((Math.abs(Math.sin(j * 12.9898) * 43758.5453) % 1) * 1080) +
        'px;--sz:' +
        (g ? 4 : 1 + Math.pow(Math.abs(Math.sin(j * 2.3)), 3) * 2.6).toFixed(1) +
        'px;--o:' +
        (g ? 1 : 0.3 + Math.abs(Math.cos(j * 1.9)) * 0.6).toFixed(2) +
        ';--dl:' +
        ((j % 10) * 0.012).toFixed(3) +
        ';--tw:' +
        (1.4 + Math.abs(Math.sin(j * 4.7)) * 2.2).toFixed(1) +
        's' +
        (j % 5 === 2 ? ';--c:#a58bff' : '') +
        '"></i>';
    }
    h += '</div><div class="bglow"></div><div class="bbeam"><i></i></div><div class="bpool"></div><div class="bparts">';
    // specks that the beam carries up from the saucer rim to the logo
    for (var p = 0; p < 26; p++) {
      var x = Math.sin(p * 9.7) * 290;
      h +=
        '<i class="bp" style="--x:' +
        Math.round(x) +
        'px;--x2:' +
        Math.round(x * 0.25) +
        'px;--sz:' +
        (2 + Math.abs(Math.cos(p * 3.3)) * 3).toFixed(1) +
        'px;--d:' +
        (1.3 + Math.abs(Math.sin(p * 5.1)) * 1.2).toFixed(2) +
        's;--dl:' +
        ((p * 0.137) % 1.6).toFixed(2) +
        's"></i>';
    }
    h += '</div>';
    // saucer rim with its ring of lights: one light per bell (0.35 s + 0.2 s each, as a share of --T ≈ 7.9 s),
    // colors rising like the notes; --p is the start position on the ellipse (in % of its length)
    var cols = ['#5ee7ff', '#55d2ff', '#5fb6ff', '#7d9dff', '#a58bff', '#ffffff'],
      ring = '<div class="bhalo"><i></i></div><div class="borbit">';
    cols.forEach(function (c, i) {
      ring +=
        '<i class="borb" style="--p:' +
        ((i * 100) / 6 + 75).toFixed(2) +
        ';--c:' +
        c +
        ';--at:' +
        (0.044 + i * 0.0253).toFixed(4) +
        '"></i>';
    });
    ring += '</div>';
    // the rim lies under the logo, which hovers above it
    h += '<div class="bdepth">' + ring + '</div>';
    // waves and streaks of light when the chord sets in and when it peaks, a flash on the shimmer
    h += '<i class="bring" style="--at:0.19;--k:1"></i><i class="bring" style="--at:0.3;--k:0.6;--w:var(--cyan)"></i>';
    h += '<i class="bstreak" style="--at:0.2;--k:1"></i><i class="bstreak" style="--at:0.3;--k:0.5"></i>';
    h += '<div class="bflash"></div><div class="bvig"></div><div class="bgrain"></div>';
    return h;
  }
  // "Reactor": the wireframe sphere of the theme draws itself line by line around the logo, then two waves run out
  function reactorEffects() {
    var orb = document.querySelector('.rx-orb');
    return (
      '<div class="bglow"></div><svg class="bsph" viewBox="-480 -480 960 960">' +
      orb.innerHTML.replace(/<path/g, '<path pathLength="1"') +
      '</svg><i class="bring" style="--at:0.19;--k:1"></i><i class="bring" style="--at:0.28;--k:0.6"></i>'
    );
  }
  (function () {
    if (!Iris.boot.boot) return;
    var style = Iris.app.S.boot === 0 ? 'reactor' : 'ufo';
    var effects = { reactor: reactorEffects, ufo: ufoEffects };
    Iris.boot.boot.classList.add(style);
    Iris.boot.boot.insertAdjacentHTML('afterbegin', effects[style]());
    var art = $('bootart');
    if (art) {
      // SVG has no offsetTop: measure on screen and take out the scale of the 1920×1080 stage
      var br = Iris.boot.boot.getBoundingClientRect(),
        ar = art.getBoundingClientRect(),
        cy = br.height ? (ar.top + ar.height / 2 - br.top) * (1080 / br.height) : 0;
      if (cy > 0) Iris.boot.boot.style.setProperty('--cy', Math.round(cy) + 'px');
    }
  })();
  var bootTimer,
    exitTimer,
    exiting = false;
  function endBoot() {
    clearTimeout(bootTimer);
    clearTimeout(exitTimer);
    if (Iris.boot.boot) {
      Iris.boot.boot.remove();
      Iris.boot.boot = null;
    }
  }
  // The menu comes in animated: header slides down, title glides in, cards rise one after another.
  // Via the Web Animations API instead of a CSS class: classes would override the existing CSS animations (titleIn, vIn, focPop …)
  // and restart them on removal – that was the flicker after the transition.
  // Two keyframes (with only one keyframe Chrome does not apply the hiding before the start); the offset
  // is laid "additive" on the normal state, so e.g. the enlarged selected card does not jump.
  function enterMenu() {
    if (!document.body.animate) return;
    var ease = 'cubic-bezier(0.2,0.8,0.2,1)';
    function E(sel, from, dur, delay, easing) {
      Array.prototype.forEach.call(document.querySelectorAll(sel), function (el, i) {
        var o = {
          duration: dur,
          delay: typeof delay === 'function' ? delay(i) : delay,
          easing: easing || ease,
          fill: 'backwards'
        };
        el.animate([{ opacity: 0 }, { opacity: getComputedStyle(el).opacity }], o);
        el.animate([{ transform: from.transform }, { transform: 'none' }], Object.assign({ composite: 'add' }, o));
      });
    }
    var down = { opacity: 0, transform: 'translateY(-36px)' },
      rise = { opacity: 0, transform: 'translateY(46px)' };
    E('header .sp-pill', down, 650, 250);
    // The navigation is glass: it comes in from above the screen without fading, otherwise its blur only appears at the end
    Array.prototype.forEach.call(document.querySelectorAll('header .navwrap'), function (el) {
      el.animate([{ transform: 'translateY(-160px)' }, { transform: 'translateY(0)' }], {
        duration: 650,
        delay: 300,
        easing: ease,
        fill: 'backwards',
        composite: 'add'
      });
    });
    E('header .right', down, 650, 400);
    E('#title', { opacity: 0, transform: 'translateX(-80px)' }, 750, 350);
    E('.meta', rise, 600, 500);
    E('.vmu', rise, 600, 600);
    E('.filters .pills, .filters .count', rise, 600, 650);
    if (stage.classList.contains('has-hero')) E('#herobg', { opacity: 0, transform: 'scale(1.1)' }, 1000, 250);
    E(
      '#track .card',
      { opacity: 0, transform: 'translateY(110px) scale(0.82)' },
      700,
      function (i) {
        return 700 + Math.min(i, 6) * 70;
      },
      'cubic-bezier(0.2,0.9,0.3,1.1)'
    );
  }
  // Transition boot animation → menu: effects fade out, the logo fades away, the background fades out and the menu
  // builds up behind it
  function exitBoot() {
    if (!Iris.boot.boot || exiting) return;
    exiting = true;
    Iris.boot.boot.classList.add('exit');
    // every effect of either style fades out, only the logo stays
    Array.prototype.forEach.call(Iris.boot.boot.children, function (e) {
      if (e.id !== 'bootart' && e.animate)
        e.animate([{ opacity: getComputedStyle(e).opacity }, { opacity: 0 }], { duration: 350, fill: 'forwards' });
    });
    var core = Iris.boot.boot.querySelector('.bcore');
    if (core && core.animate)
      core.animate([{ opacity: getComputedStyle(core).opacity }, { opacity: 0 }], { duration: 500, fill: 'forwards' });
    var svg = $('bootart');
    if (svg && svg.animate) {
      // The styles move the logo themselves (e.g. hovering): it goes on from where it is now, grows a little and fades
      var from = { transform: getComputedStyle(svg).transform, filter: getComputedStyle(svg).filter, opacity: 1 };
      svg.style.animation = 'none';
      svg.animate([from, { transform: 'scale(1.25)', filter: 'drop-shadow(0 0 0 transparent)', opacity: 0 }], {
        duration: 720,
        delay: 80,
        easing: 'cubic-bezier(0.65,0,0.2,1)',
        fill: 'forwards'
      });
    }
    enterMenu();
  }
  function goBoot(T) {
    if (!Iris.boot.boot || Iris.boot.boot.classList.contains('go')) return;
    T = Math.max(3.5, Math.min(10, T));
    Iris.boot.boot.style.setProperty('--T', T);
    Iris.boot.boot.classList.add('go');
    bootTimer = setTimeout(endBoot, T * 1000);
    // the transition takes 800 ms; started a little earlier, so it is done before the boot screen is removed
    exitTimer = setTimeout(exitBoot, Math.max(0, T * 1000 - 920));
  }
  function startBoot() {
    if (Iris.app.S.sound !== 0) {
      goBoot(3.5);
      Iris.sound.musOK = true;
      return;
    }
    // The animation starts when the sound really plays, not when it is asked to: loading it and waking the audio
    // device takes a moment, and the sound would lag behind the picture by that much
    function go() {
      var d = sfxBoot.duration;
      goBoot(isFinite(d) ? d + 0.4 : 3.5); // does nothing the second time
    }
    sfxBoot.addEventListener('playing', go, { once: true });
    setTimeout(go, 1500); // no sound at all (no audio device): start anyway
    playBoot();
  }
  function skipBoot() {
    sfxBoot.pause();
    Iris.sound.musOK = true;
    var fresh = Iris.boot.boot && !exiting;
    endBoot();
    if (fresh) enterMenu(); // skipped: fade the menu in animated anyway
  }
  Iris.boot.boot.addEventListener('click', skipBoot);
  var reduceMotion = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (Iris.app.S.boot === 2 || reduceMotion) {
    // with "reduce motion" the boot animation is hidden by CSS – do not swallow keys invisibly
    Iris.sound.musOK = true;
    endBoot();
  } else startBoot();
  document.addEventListener(
    'keydown',
    function (e) {
      if (Iris.boot.boot) {
        e.stopImmediatePropagation();
        skipBoot();
      }
    },
    true
  );
  build();
})();
