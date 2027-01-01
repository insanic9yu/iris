// Comparison of the IPC channels: starts Iris briefly with a throwaway data folder, collects all registered channels
// (ipcMain.handle/on) and compares them with the reference tools/channels.txt. Also checks whether every command the
// UI (src/) uses via invoke/send has a handler.
//   node tools/channels.js            compare (exit code 1 on a difference or a missing handler)
//   node tools/channels.js --update   rewrite the reference (only after an intended change to the channels)
// Runs only on Windows (starts the real app). Needs nothing but node_modules.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const REF = path.join(__dirname, 'channels.txt');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-chan-'));
const out = path.join(tmp, 'channels.txt');
const appData = path.join(tmp, 'appdata');
fs.mkdirSync(path.join(appData, 'Iris'), { recursive: true });

const electron = require(path.join(ROOT, 'node_modules', 'electron'));
spawnSync(electron, ['.'], {
  cwd: ROOT,
  stdio: 'ignore',
  timeout: 60000,
  env: Object.assign({}, process.env, {
    NODE_OPTIONS: '--require ' + path.join(__dirname, 'channels-hook.js').replace(/\\/g, '/'),
    IRIS_CHAN_OUT: out,
    IRIS_CHAN_APPDATA: appData
  })
});
let now;
try {
  now = fs.readFileSync(out, 'utf8').trim().split('\n').filter(Boolean);
} catch (e) {
  console.error('Iris wrote no channel list (start failed?)');
  process.exit(1);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

let fail = false;
console.log(now.length + ' channels registered');

// Commands of the UI without a handler
const have = new Set(now.map(l => l.split(' ')[1]));
const used = new Set();
for (const f of fs
  .readdirSync(path.join(ROOT, 'src'), { recursive: true })
  .map(String)
  .filter(f => f.endsWith('.js'))) {
  // with subfolders (src/modules)
  const code = fs.readFileSync(path.join(ROOT, 'src', f), 'utf8');
  for (const m of code.matchAll(/(?:invoke|irisNative\.send)\(\s*'([a-z_]+)'/g)) used.add(m[1]);
}
const missing = [...used].filter(c => !have.has(c));
console.log(used.size + ' used by the UI; without a handler: ' + (missing.length ? missing.join(', ') : 'none'));
if (missing.length) fail = true;

if (process.argv.includes('--update')) {
  fs.writeFileSync(REF, now.join('\n') + '\n');
  console.log('Reference written: tools/channels.txt');
} else if (!fs.existsSync(REF)) {
  console.log('No reference: create it first with --update');
  fail = true;
} else {
  const ref = fs.readFileSync(REF, 'utf8').trim().split(/\r?\n/).filter(Boolean);
  const gone = ref.filter(c => !now.includes(c));
  const added = now.filter(c => !ref.includes(c));
  if (gone.length) console.log('Missing compared to the reference: ' + gone.join(', '));
  if (added.length) console.log('New compared to the reference: ' + added.join(', '));
  if (gone.length || added.length) fail = true;
  else console.log('Same as the reference');
}
process.exit(fail ? 1 : 0);
