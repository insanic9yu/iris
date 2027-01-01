// "Pause the game while in Iris" (optional): the game stays frozen after switching from the game to Iris, until the
// player goes back, quits it or Iris loses the focus. Without this the minimized game keeps reading the controller.
// Freezing itself is done by main.js (setGamePaused); this only decides when.
const LIM = require('./limits');

// deps: { wanted() setting is on, ready() Iris is in front and no overlay, away() Iris was left for something else,
//         freeze() → true if processes were frozen, thaw() resume them }
function create(deps) {
  let waiting = null,
    leaving = null,
    beat = null,
    held = false;

  // Forget everything without resuming (the processes were resumed elsewhere)
  function clear() {
    clearTimeout(waiting);
    clearTimeout(leaving);
    clearInterval(beat);
    waiting = leaving = beat = null;
    held = false;
  }
  // The player switched to Iris. Waits a moment: the game first has to be minimized, a frozen one can not be.
  function hold() {
    clear();
    if (!deps.wanted()) return;
    waiting = setTimeout(() => {
      waiting = null;
      if (!deps.wanted() || !deps.ready() || !deps.freeze()) return;
      held = true;
      // the helper resumes a game after 10 minutes as a safety net: freeze again before that, as long as Iris is alive
      beat = setInterval(() => deps.freeze(), LIM.HOLD_RENEW_MS);
    }, LIM.HOLD_DELAY_MS);
  }
  // Resume the game now (back into it, or it is about to be closed)
  function drop() {
    const was = held;
    clear();
    if (was) deps.thaw();
  }
  // Iris lost the focus or was minimized, e.g. Alt+Tab to the game: it must be able to come to the front
  function left() {
    if (!held) return;
    clearTimeout(leaving);
    leaving = setTimeout(() => {
      if (held && deps.away()) drop();
    }, LIM.HOLD_LEAVE_MS);
  }
  return { hold, drop, left, clear, held: () => held };
}
module.exports = { create };
