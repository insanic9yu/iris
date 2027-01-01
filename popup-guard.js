// Popup guard: when a game starts, Steam shows a small window ("Game starting…") that cannot be turned off
// in Steam. A guard that runs all the time (Windows only) hides small, visible windows of the Steam processes,
// but only in the 25 s after a Steam launch from Iris. It runs from program start so the
// window is not caught only after it flashed. Large windows (Steam itself, Big Picture) are only written to the log.
// Windows whose title contains the name of the launched game are NEVER hidden ("KEEP" in the log): those are dialogs the
// user must operate (e.g. administrator confirmation, launch options). arm() sends the names along.
// The guard runs in the Rust helper (iris-helper.exe, guide.js): "popup <names>" arms it for 25 s.
const guide = require('./guide');

// opts: { log: (...) => void }
function create(opts) {
  const log = opts.log;
  // call when a Steam game starts; names: names of the game (titles of its dialogs), which are never hidden
  function arm(names) {
    const list = (names || [])
      .map(n =>
        String(n || '')
          .replace(/[\r\n]+/g, ' ')
          .trim()
      )
      .filter(Boolean);
    if (!guide.helperPopup(list)) log('popup guard: helper not running');
  }
  let n = 0; // at most 200 log lines
  const logLine = l => {
    if (l.trim() && n++ < 200) log('steam window', l.trim());
  };
  function start() {
    if (process.platform === 'win32') guide.setPopupLog(logLine);
  }
  function stop() {
    guide.setPopupLog(null);
  }
  return { arm, start, stop };
}

module.exports = { create };
