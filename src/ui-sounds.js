// Iris – the clicks of the menus (Web Audio): select, back, move, shoulder buttons. Used by the Iris window and by the
// overlay over the game. Reads Iris.app.S (theme, sound, vol); "ac" is the shared AudioContext (Iris.app.ac).
(function () {
  // for other files: Iris.sound.snd
  Object.assign(Iris.sound, { snd });
  // the theme "Reactor" (setting Theme 1) has its own, deeper menu sounds
  function reactor() {
    return Iris.app.S.theme === 0;
  }
  function snd(a) {
    if (Iris.app.S.sound !== 0) return;
    if (a === 'lb' || a === 'rb' || a === 'lt' || a === 'rt') {
      playBump(a === 'rb' || a === 'rt');
      return;
    }
    if (a === 'up' || a === 'down' || a === 'left' || a === 'right') {
      playTick();
      return;
    }
    try {
      Iris.app.ac = Iris.app.ac || new (window.AudioContext || window.webkitAudioContext)();
      if (Iris.app.ac.state === 'suspended') Iris.app.ac.resume();
      var g = [0.03, 0.08, 0.16][Iris.app.S.vol],
        f = a === 'a' || a === 'x' || a === 'y' ? [660, 880] : a === 'b' ? [440, 330] : [520];
      if (reactor()) f = a === 'a' || a === 'x' || a === 'y' ? [220, 330] : a === 'b' ? [247, 165] : [196];
      f.forEach(function (hz, i) {
        var o = Iris.app.ac.createOscillator(),
          n = Iris.app.ac.createGain(),
          t = Iris.app.ac.currentTime + i * 0.07;
        o.type = reactor() ? 'triangle' : 'sine';
        o.frequency.value = hz;
        n.gain.setValueAtTime(g, t);
        n.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
        o.connect(n);
        n.connect(Iris.app.ac.destination);
        o.start(t);
        o.stop(t + 0.15);
      });
    } catch (e) {}
  }
  var nbuf = null;
  function playBump(up) {
    try {
      Iris.app.ac = Iris.app.ac || new (window.AudioContext || window.webkitAudioContext)();
      if (Iris.app.ac.state === 'suspended') Iris.app.ac.resume();
      var v = [0.5, 1, 1.8][Iris.app.S.vol] || 1,
        t = Iris.app.ac.currentTime;
      if (!nbuf) {
        nbuf = Iris.app.ac.createBuffer(1, Math.floor(Iris.app.ac.sampleRate * 0.2), Iris.app.ac.sampleRate);
        var d = nbuf.getChannelData(0);
        for (var i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      }
      var ns = Iris.app.ac.createBufferSource();
      ns.buffer = nbuf;
      var bp = Iris.app.ac.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 2.2;
      bp.frequency.setValueAtTime(up ? 900 : 2600, t);
      bp.frequency.exponentialRampToValueAtTime(up ? 2600 : 900, t + 0.12);
      var ng = Iris.app.ac.createGain();
      ng.gain.setValueAtTime(0.0001, t);
      ng.gain.exponentialRampToValueAtTime(0.05 * v, t + 0.02);
      ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
      ns.connect(bp);
      bp.connect(ng);
      ng.connect(Iris.app.ac.destination);
      ns.start(t);
      ns.stop(t + 0.16);
      var o = Iris.app.ac.createOscillator(),
        og = Iris.app.ac.createGain();
      o.type = 'sine';
      o.frequency.setValueAtTime(up ? 523 : 659, t);
      o.frequency.exponentialRampToValueAtTime(up ? 784 : 440, t + 0.1);
      og.gain.setValueAtTime(0.0001, t);
      og.gain.exponentialRampToValueAtTime(0.045 * v, t + 0.015);
      og.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
      o.connect(og);
      og.connect(Iris.app.ac.destination);
      o.start(t);
      o.stop(t + 0.18);
    } catch (e) {}
  }
  var lastTick = 0;
  function playTick() {
    try {
      var t0 = performance.now();
      if (t0 - lastTick < 35) return;
      lastTick = t0;
      Iris.app.ac = Iris.app.ac || new (window.AudioContext || window.webkitAudioContext)();
      if (Iris.app.ac.state === 'suspended') Iris.app.ac.resume();
      var g = [0.025, 0.06, 0.12][Iris.app.S.vol] || 0.06,
        o = Iris.app.ac.createOscillator(),
        n = Iris.app.ac.createGain(),
        t = Iris.app.ac.currentTime;
      o.type = 'triangle';
      o.frequency.setValueAtTime(reactor() ? 300 : 760, t);
      o.frequency.exponentialRampToValueAtTime(reactor() ? 140 : 520, t + 0.05);
      n.gain.setValueAtTime(g, t);
      n.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
      o.connect(n);
      n.connect(Iris.app.ac.destination);
      o.start(t);
      o.stop(t + 0.07);
    } catch (e) {}
  }
})();
