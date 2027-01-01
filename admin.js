// Turn "Run as administrator" on/off for a game (Windows compatibility entry RUNASADMIN).
// The entry lives under ...\AppCompatFlags\Layers: value name = path of the .exe, data e.g. "~ RUNASADMIN HIGHDPIAWARE".
//  - Iris changes HKCU (this user only) without admin rights. An entry in HKLM (all users, e.g. from a setup)
//    can only be removed by a program with admin rights: this needs a UAC prompt (deps.setLayers).
//  - If the .exe itself requires admin rights (manifest "requireAdministrator"), this cannot be turned off.
// Repack installs remove the entry right after installing (modules/altstore/repack.js, helper with admin rights);
// here it can be set again for a game that does not run without admin rights.
const fs = require('fs');
const { execFile } = require('child_process');

const KEY = 'Software\\Microsoft\\Windows NT\\CurrentVersion\\AppCompatFlags\\Layers';
const FLAG = 'RUNASADMIN';

// Output of "reg query <key> /v <name>" → data of the value (or null)
function parseQuery(out, name) {
  for (const line of String(out || '').split(/\r?\n/)) {
    const m = line.match(/^\s+(.+?)\s{4}REG_(?:SZ|EXPAND_SZ)\s{4}(.*)$/);
    if (m && m[1].toLowerCase() === String(name).toLowerCase()) return m[2].trim();
  }
  return null;
}
const hasFlag = d => !!d && d.split(/\s+/).some(t => t.toUpperCase() === FLAG);
// Add / remove RUNASADMIN; other entries (e.g. HIGHDPIAWARE) stay. null = delete the value
function withFlag(d) {
  if (hasFlag(d)) return d;
  return d && d.trim() ? d.trim() + ' ' + FLAG : '~ ' + FLAG;
}
function withoutFlag(d) {
  if (!d) return null;
  const rest = d.split(/\s+/).filter(t => t && t.toUpperCase() !== FLAG);
  return rest.length === 0 || (rest.length === 1 && rest[0] === '~') ? null : rest.join(' ');
}

// Does the manifest of the .exe say it needs admin rights? (very large files are not read)
function manifestNeedsAdmin(exe) {
  try {
    if (fs.statSync(exe).size > 512 * 1024 * 1024) return false;
    const b = fs.readFileSync(exe);
    return b.includes('requireAdministrator') || b.includes('highestAvailable');
  } catch (e) {
    return false;
  }
}

// deps: { log, exec(file, args) → Promise<{ code, out }>, setLayers(exe, data) → Promise<{ code }> (HKLM with admin rights,
//         elevate.adminLayers: iris-elevate.exe; empty data = delete the value), manifest(exe) }
function create(deps) {
  deps = deps || {};
  const log = deps.log || (() => {});
  const exec =
    deps.exec ||
    ((file, args) =>
      new Promise(resolve => {
        execFile(file, args, { windowsHide: true, encoding: 'utf8' }, (e, out) =>
          resolve({ code: e ? (typeof e.code === 'number' ? e.code : 1) : 0, out: String(out || '') })
        );
      }));
  const manifest = deps.manifest || manifestNeedsAdmin;
  const hive = h => h + '\\' + KEY;

  async function read(h, exe) {
    const r = await exec('reg.exe', ['query', hive(h), '/v', exe]);
    return r.code === 0 ? parseQuery(r.out, exe) : null;
  }

  async function state(exe) {
    if (process.platform !== 'win32' && !deps.exec) return { supported: false };
    const [hkcu, hklm] = await Promise.all([read('HKCU', exe), read('HKLM', exe)]);
    const built = manifest(exe);
    return { supported: true, on: built || hasFlag(hkcu) || hasFlag(hklm), builtIn: built, hkcu: hasFlag(hkcu), hklm: hasFlag(hklm) };
  }

  async function set(exe, on) {
    const st = await state(exe);
    if (!st.supported) throw new Error('Only available on Windows');
    if (!on && st.builtIn) throw new Error('This game always asks for admin rights (built into the game)');
    if (on) {
      if (!st.on) {
        const cur = await read('HKCU', exe);
        const r = await exec('reg.exe', ['add', hive('HKCU'), '/v', exe, '/t', 'REG_SZ', '/d', withFlag(cur), '/f']);
        if (r.code !== 0) throw new Error('Could not change the setting');
      }
    } else {
      if (st.hkcu) {
        const next = withoutFlag(await read('HKCU', exe));
        const r = next
          ? await exec('reg.exe', ['add', hive('HKCU'), '/v', exe, '/t', 'REG_SZ', '/d', next, '/f'])
          : await exec('reg.exe', ['delete', hive('HKCU'), '/v', exe, '/f']);
        if (r.code !== 0) throw new Error('Could not change the setting');
      }
      if (st.hklm) {
        // set for all users (e.g. by the setup): can only be changed with admin rights → UAC prompt
        if (!deps.setLayers) throw new Error('Admin rights are needed to change this');
        const r = await deps.setLayers(exe, withoutFlag(await read('HKLM', exe)) || '');
        if (r.code === 1223) throw new Error('Admin rights were declined');
        if (r.code !== 0) throw new Error('Could not change the setting (' + r.code + ')');
      }
    }
    log('admin setting', exe, on ? 'on' : 'off');
    return state(exe);
  }

  return { state, set };
}

module.exports = { create, parseQuery, withFlag, withoutFlag, hasFlag, manifestNeedsAdmin };
