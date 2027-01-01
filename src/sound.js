// Iris – sounds: startup sound and background music (the clicks of the menus are in ui-sounds.js).
// Reads the settings from S (app.js); "ac" (AudioContext) and "lstate" (game start state) are in app.js.
(function () {
  // for other files: Iris.sound.<name>
  Object.assign(Iris.sound, { playBoot });
  // the theme "Reactor" (setting Theme 1) has its own menu music
  function reactor() {
    return Iris.app.S.theme === 0;
  }
  var SFXV = function () {
      return [0.35, 0.6, 1][Iris.app.S.vol];
    },
    MUSV = function () {
      // Menu music: its own setting (Settings → Sound)
      return [0, 0.05, 0.12, 0.25, 0.45][Iris.app.S.music] || 0;
    };
  // Iris' own sounds, made by tools/make-sounds.js
  var sfxMove = new Audio('sounds/move.wav'),
    sfxBoot = new Audio(Iris.app.S.boot === 0 ? 'sounds/boot-reactor.wav' : 'sounds/boot.wav'),
    mus = new Audio(); // the file depends on the theme, see updateMusic
  Iris.sound.musOK = false;
  Iris.sound.sfxBoot = sfxBoot;
  sfxMove.preload = 'auto';
  sfxBoot.preload = 'auto';
  mus.loop = true;
  function playMove(k) {
    try {
      sfxMove.volume = SFXV() * (k || 1);
      sfxMove.currentTime = 0;
      var p = sfxMove.play();
      if (p && p.catch) p.catch(function () {});
    } catch (e) {}
  }
  function playBoot() {
    sfxBoot.volume = SFXV();
    sfxBoot.onended = sfxBoot.onerror = function () {
      Iris.sound.musOK = true;
    };
    var p = sfxBoot.play();
    if (p && p.catch)
      p.catch(function () {
        Iris.sound.musOK = true;
      });
  }
  function updateMusic() {
    var want = MUSV() > 0 && Iris.sound.musOK && !Iris.app.lstate && !window.irisBusy && !Iris.mods.any('musicBusy'); // a module plays music (e.g. Spotify): menu music silent
    // each theme has its own menu music; switching the theme switches it
    var file = reactor() ? 'sounds/menu-reactor.wav' : 'sounds/menu.wav';
    if (mus.getAttribute('src') !== file) mus.src = file;
    mus.volume = MUSV();
    if (want && mus.paused) {
      var p = mus.play();
      if (p && p.catch) p.catch(function () {});
    } else if (!want && !mus.paused) mus.pause();
  }
  setInterval(updateMusic, 500);
})();
