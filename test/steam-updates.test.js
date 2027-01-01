const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const updates = require('../main/modules/steam-online/steam-updates');

function lib(apps) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-upd-'));
  fs.mkdirSync(path.join(root, 'steamapps'));
  for (const a of apps) {
    const body = Object.entries(a)
      .map(([k, v]) => '\t"' + k + '"\t\t"' + v + '"')
      .join('\n');
    fs.writeFileSync(path.join(root, 'steamapps', 'appmanifest_' + a.appid + '.acf'), '"AppState"\n{\n' + body + '\n}\n');
  }
  return root;
}

test('pending: only installed games with a pending update', t => {
  const root = lib([
    { appid: 1, name: 'Done', StateFlags: 4, buildid: 5, TargetBuildID: 5 },
    {
      appid: 2,
      name: 'Waiting',
      StateFlags: 6,
      buildid: 5,
      TargetBuildID: 6,
      BytesToDownload: 100,
      BytesDownloaded: 25,
      ScheduledAutoUpdate: 1000
    },
    { appid: 3, name: 'Reinstall', StateFlags: 1026 },
    { appid: 228980, name: 'Steamworks Common Redistributables', StateFlags: 6 }
  ]);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const r = updates.pending([root]);
  assert.deepStrictEqual(
    r.map(x => x.appid),
    [2]
  );
  assert.strictEqual(r[0].got, 25);
  assert.strictEqual(r[0].scheduled, 1000000);
  assert.strictEqual(r[0].running, false);
});

test('list: live values replace the manifest, no control on errors', async t => {
  const root = lib([{ appid: 2, name: 'Waiting', StateFlags: 6, BytesToDownload: 100, BytesDownloaded: 0 }]);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const live = await updates.list([root], async () => ({ found: true, got: 50, total: 200, rate: 10, paused: false, raw: {} }));
  assert.strictEqual(live.control, true);
  assert.strictEqual(live.items[0].running, true);
  assert.strictEqual(live.items[0].eta, 15);
  const off = await updates.list([root], async () => {
    throw new Error('Steam is not running');
  });
  assert.strictEqual(off.control, false);
  assert.strictEqual(off.items[0].total, 100);
});
