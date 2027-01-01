// Iris – time limits and thresholds of the main process in one place (milliseconds unless stated otherwise).
// Small technical waits (a few hundred ms between two steps) stay right in the code.
module.exports = {
  // Watching games (launcher.js)
  GAME_POLL_MS: 3000, // interval of watching via the game folder (watchGame) and of the process tree (tracked)
  GAME_POLL_SHARE_MS: 2500, // process lists this old may be shared between watching and the process tree
  GAME_EXIT_MISSES: 2, // nothing found this many times in a row = game ended
  GAME_NEVER_STARTED_MS: 90000, // nothing in the game folder this long after start = start failed ("game-failed")
  PLAYTIME_MIN_MINUTES: 0.5, // shorter sessions do not count as play time

  // Quitting a game (launcher.js, closeGame)
  CLOSE_GENTLE_MS: 8000, // wait this long for the polite close (WM_CLOSE), then end hard
  CLOSE_LEFTOVERS_MS: 10000, // after a clean end: wait this long in the background whether crash handlers & co. end by themselves

  // Rust helper (guide.js)
  HELPER_REQUEST_MS: 5000, // answer to a request (ps, steam, window)
  HELPER_READY_WAIT_MS: 3000, // a request waits this long while the helper restarts
  HELPER_RESTART_MS: 1000, // pause before a restart after a crash
  HELPER_MAX_RESTARTS: 5, // at most this many restarts …
  HELPER_RESTART_WINDOW_MS: 600000, // … within this time, then Iris gives up
  HELPER_QUIT_MS: 2000, // on quit: wait this long for its own end, then end it hard

  // Guide button (guide.js)
  // "Pause the game while in Iris" (game-hold.js)
  HOLD_DELAY_MS: 700, // time for the game to be minimized before it is frozen
  HOLD_LEAVE_MS: 800, // Iris without the focus for this long: resume
  HOLD_RENEW_MS: 5 * 60 * 1000, // freeze again (the helper resumes after 10 minutes)
  GUIDE_LONG_MS: 500, // from this hold time on: long press (power menu)
  GUIDE_DEBOUNCE_MS: 300, // short press: debounce
  GUIDE_LONG_DEBOUNCE_MS: 1500, // long press: debounce

  // Miscellaneous (main.js)
  LOG_MAX_BYTES: 200000 // launch.log starts over from this size on
};
