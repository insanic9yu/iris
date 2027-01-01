// Iris – IPC commands of the Iris browser (browser.js) and the clipboard (from main.js)
function register({ handle, browser, shell, clipboard, showFile }) {
  handle('browser_download_run', a => browser.run(a.id, shell));
  handle('browser_download_show', a => browser.show(a.id, { showItemInFolder: f => showFile(f) }));
  handle('browser_download_cancel', a => browser.cancel(a.id));
  handle('browser_adblock', a => browser.setAdblock(!!a.on)); // Settings → Browser → Ad blocker
  // Search suggestions for the address input (DuckDuckGo is also the browser's search); returns text only, at most 5
  handle('browser_suggest', async a => {
    const q = String((a && a.q) || '')
      .trim()
      .slice(0, 120);
    if (!q) return { list: [] };
    const r = await fetch('https://duckduckgo.com/ac/?type=list&q=' + encodeURIComponent(q), { signal: AbortSignal.timeout(2500) });
    if (!r.ok) return { list: [] };
    const j = await r.json();
    const list = Array.isArray(j) && Array.isArray(j[1]) ? j[1] : Array.isArray(j) ? j.map(x => x && x.phrase) : [];
    return { list: list.filter(t => typeof t === 'string' && t.length <= 200).slice(0, 5) };
  });
  handle('browser_input', a => require('./browser').input(require('electron').webContents.fromId(Number(a.id)), a)); // pointer and A in the browser
  handle('browser_state', () => browser.state());
  handle('browser_clear', () => browser.clearData());
  handle('clipboard_write', async a => {
    await clipboard.writeText(String((a && a.text) || '').slice(0, 4000));
    return {};
  }); // browser: copy the address
  handle('clipboard_text', async () => ({ text: String((await clipboard.readText()) || '').slice(0, 4000) })); // on-screen keyboard: paste (Electron 45: the clipboard is asynchronous)
}

module.exports = { register };
