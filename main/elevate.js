// Iris – jobs with admin rights through iris-elevate.exe (formerly in repack.js). Used by the repack install
// (modules/altstore/repack.js: setup, uninstall), by the launcher (kill) and by "Run as administrator" (admin.js: layers).
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

function run(cmd, args, env) {
  return new Promise((resolve, reject) => {
    let err = '';
    const ch = spawn(cmd, args, { windowsHide: true, env: Object.assign({}, process.env, env || {}) });
    ch.stderr.on('data', d => {
      err = (err + d).slice(-2000);
    });
    ch.on('error', reject);
    ch.on('close', code => resolve({ code, err: err.trim() }));
  });
}

// ---------- Admin rights ----------
// iris-elevate.exe (helper/src/bin/iris-elevate.rs, sits next to iris-helper.exe). Iris starts it without rights,
// it gets admin rights via UAC and does exactly one job. The PowerShell scripts for setup and uninstall
// are built into the exe; nothing from the data folder is run with admin rights. Arguments hex-encoded (UTF-8),
// "-" = empty. The exe checks the job itself (exit code 9997 = rejected).
function elevateExe() {
  if (process.platform !== 'win32') return '';
  const list = [];
  if (process.resourcesPath) list.push(path.join(process.resourcesPath, 'iris-elevate.exe'));
  list.push(path.join(__dirname, '..', 'helper', 'target', 'release', 'iris-elevate.exe'));
  return (
    list.find(f => {
      try {
        return fs.statSync(f).isFile();
      } catch (e) {
        return false;
      }
    }) || ''
  );
}
const hexArg = s => (s === undefined || s === null || s === '' ? '-' : Buffer.from(String(s), 'utf8').toString('hex'));
function runElevated(op, args) {
  const exe = elevateExe();
  if (!exe) throw new Error('iris-elevate.exe is missing: rebuild Iris with build.bat (needs Rust)');
  return run(exe, [op].concat(args.map(hexArg)));
}

// End processes with admin rights (game runs as administrator); 1223 = UAC declined
async function adminKill(pids) {
  pids = (pids || []).map(Number).filter(p => p > 4);
  if (!pids.length) return { code: 0 };
  return runElevated('kill', [pids.join(',')]);
}

// Set the compatibility entry of a program for all users (HKLM ...\AppCompatFlags\Layers); empty data = delete
async function adminLayers(exe, data) {
  return runElevated('layers', [exe, data || '']);
}

module.exports = { run, elevateExe, hexArg, runElevated, adminKill, adminLayers };
