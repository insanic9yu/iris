// Network requests with a time limit. Without a limit the UI hangs at "Loading…" when an answer never comes
// (Steam store, Steam Web API, SteamGridDB).
// fetch with a time limit (ms). When exceeded a readable error comes instead of a silent hang.
async function fetchT(url, opts, ms) {
  try {
    return await fetch(url, Object.assign({}, opts, { signal: AbortSignal.timeout(ms || 15000) }));
  } catch (e) {
    if (e && (e.name === 'TimeoutError' || e.name === 'AbortError')) throw new Error('No answer from the server (timeout)');
    throw e;
  }
}

module.exports = { fetchT };
