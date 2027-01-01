// scanner.js: state of a Steam install from the appmanifest
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { steamInstallState } = require('../main/scanner');

function lib(manifests) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-steam-'));
  fs.mkdirSync(path.join(dir, 'steamapps'));
  for (const [id, fields] of Object.entries(manifests)) {
    const body = Object.entries(fields)
      .map(([k, v]) => `\t"${k}"\t\t"${v}"`)
      .join('\n');
    fs.writeFileSync(path.join(dir, 'steamapps', `appmanifest_${id}.acf`), `"AppState"\n{\n${body}\n}\n`);
  }
  return dir;
}

test('fully installed (bit 4)', async () => {
  const d = lib({ 100: { appid: 100, StateFlags: 4 } });
  const st = await steamInstallState(100, [d]);
  assert.strictEqual(st.installed, true);
  assert.strictEqual(st.paused, false);
});

test('downloading: not installed, percent from the bytes', async () => {
  const d = lib({ 101: { appid: 101, StateFlags: 1026, BytesToDownload: 2000, BytesDownloaded: 500 } });
  const st = await steamInstallState(101, [d]);
  assert.strictEqual(st.installed, false);
  assert.strictEqual(st.pct, 25);
});

test('update running on an installed game (bit 4 + bit 1024): not "done"', async () => {
  const d = lib({ 102: { appid: 102, StateFlags: 4 | 1024 } });
  assert.strictEqual((await steamInstallState(102, [d])).installed, false);
});

test('paused (bit 512) is detected, percent must never exceed 100', async () => {
  const d = lib({ 103: { appid: 103, StateFlags: 512 | 2, BytesToDownload: 100, BytesDownloaded: 250 } });
  const st = await steamInstallState(103, [d]);
  assert.strictEqual(st.paused, true);
  assert.strictEqual(st.pct, 100);
});

test('without bytes there is no percentage; without a manifest null; several libraries are searched', async () => {
  const a = lib({}),
    b = lib({ 104: { appid: 104, StateFlags: 2 } });
  assert.strictEqual((await steamInstallState(104, [a, b])).pct, null);
  assert.strictEqual(await steamInstallState(999, [a, b]), null);
});
