// Spotify playback state helpers (window.irisSpotifyCard), also in the overlay over the game: is Spotify set up, where
// is the track now (ms + elapsed time between two queries of the main process), progress bar of the player bar.
(function () {
  function fmt(ms) {
    var s = Math.max(0, Math.floor(ms / 1000));
    return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2);
  }
  function pos(p) {
    return !p ? 0 : Math.min(p.dur || Infinity, p.ms + (p.playing ? Date.now() - p.at : 0));
  }
  // Should the card appear? (set up and signed in)
  function shown(st) {
    return !!(st && st.configured && /^(ready|connecting|error)$/.test(st.status));
  }

  // Update the progress in an element (called by the Spotify tab every half second)
  function tick(root, st) {
    var p = st && st.player;
    if (!root || !p || !p.playing) return;
    var at = pos(p),
      bar = root.querySelector('[data-sp-bar]'),
      t = root.querySelector('[data-sp-t]');
    if (bar && p.dur) bar.style.width = Math.min(100, (at / p.dur) * 100).toFixed(1) + '%';
    if (t) t.textContent = fmt(at);
  }
  window.irisSpotifyCard = { tick: tick, shown: shown, fmt: fmt, pos: pos };
})();
