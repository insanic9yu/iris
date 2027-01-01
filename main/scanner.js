// Finds installed games: Steam, Epic Games, GOG, Ubisoft Connect, Xbox app (Windows) and Steam (Linux).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const IGNORE =
  /^(Steamworks Common Redistributables|Steam Linux Runtime.*|Proton( \d.*| Experimental| Hotfix| EasyAntiCheat Runtime)?|Steam Controller Configs)$/i;

function reg(args) {
  return new Promise(res => execFile('reg', args, { windowsHide: true }, (e, out) => res(e ? '' : out)));
}

// ---------- Steam ----------
async function steamRoot() {
  const c = [];
  if (process.platform === 'win32') {
    const out = await reg(['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath']);
    const m = out.match(/SteamPath\s+REG_SZ\s+(.+)/);
    if (m) c.push(m[1].trim());
    c.push('C:\\Program Files (x86)\\Steam', 'C:\\Program Files\\Steam');
  } else {
    const h = os.homedir();
    c.push(
      path.join(h, '.local/share/Steam'),
      path.join(h, '.steam/steam'),
      path.join(h, '.var/app/com.valvesoftware.Steam/.local/share/Steam')
    );
  }
  return c.map(p => path.normalize(p)).find(p => fs.existsSync(path.join(p, 'steamapps')));
}

async function steamLibs() {
  const root = await steamRoot();
  if (!root) return new Set();
  const libs = new Set([root]);
  try {
    const txt = fs.readFileSync(path.join(root, 'steamapps', 'libraryfolders.vdf'), 'utf8');
    for (const m of txt.matchAll(/"path"\s+"([^"]+)"/g)) {
      libs.add(path.normalize(m[1].replace(/\\\\/g, '\\')));
    }
  } catch (e) {}
  return libs;
}

// State of a Steam install from the appmanifest: null = no manifest (yet).
// StateFlags: 4 = installed; 2 = update needed, 256/1024 = update running, 512 = paused,
// 1048576 = downloading, 2097152 = unpacking, 4194304 = writing.
async function steamInstallState(appid, libs) {
  // libs: only for tests (otherwise the Steam folders are searched)
  for (const lib of libs || (await steamLibs())) {
    let t;
    try {
      t = fs.readFileSync(path.join(lib, 'steamapps', 'appmanifest_' + appid + '.acf'), 'utf8');
    } catch (e) {
      continue;
    }
    const get = k => {
      const m = t.match(new RegExp('"' + k + '"\\s+"([^"]*)"', 'i'));
      return m ? m[1] : '';
    };
    const flags = parseInt(get('StateFlags') || '0', 10);
    const total = parseInt(get('BytesToDownload') || '0', 10),
      got = parseInt(get('BytesDownloaded') || '0', 10);
    const busy = !!(flags & (2 | 256 | 1024 | 1048576 | 2097152 | 4194304));
    return {
      installed: !!(flags & 4) && !busy,
      paused: !!(flags & 512),
      flags,
      pct: total > 0 ? Math.max(0, Math.min(100, Math.round((100 * got) / total))) : null
    };
  }
  return null;
}

async function scanSteam() {
  const libs = await steamLibs();
  if (!libs.size) return [];

  const games = [];
  for (const lib of libs) {
    const dir = path.join(lib, 'steamapps');
    let files = [];
    try {
      files = fs.readdirSync(dir).filter(f => /^appmanifest_\d+\.acf$/.test(f));
    } catch (e) {
      continue;
    }

    for (const f of files) {
      try {
        const t = fs.readFileSync(path.join(dir, f), 'utf8');
        const get = k => {
          const m = t.match(new RegExp('"' + k + '"\\s+"([^"]*)"', 'i'));
          return m ? m[1] : '';
        };
        const id = get('appid'),
          name = get('name'),
          inst = get('installdir');
        const flags = parseInt(get('StateFlags') || '0', 10);
        if (!id || !name || IGNORE.test(name)) continue;
        // 4 = fully installed. Without this bit, but with an install in progress (update needed, started,
        // paused, downloading, unpacking …) we already show the game, marked as "installing".
        const installed = !!(flags & 4);
        const installing = !installed && !!(flags & (2 | 256 | 512 | 1024 | 131072 | 262144 | 524288 | 1048576 | 2097152 | 4194304));
        if (!installed && !installing) continue;
        games.push({
          id: 'steam:' + id,
          name,
          store: 'Steam',
          uri: 'steam://rungameid/' + id,
          dir: path.join(dir, 'common', inst),
          lastPlayed: parseInt(get('LastPlayed') || '0', 10) * 1000,
          installing
        });
      } catch (e) {}
    }
  }
  return games;
}

// ---------- Epic Games ----------
function scanEpic() {
  if (process.platform !== 'win32') return [];
  const dir = path.join(process.env.ProgramData || 'C:\\ProgramData', 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests');
  let files = [];
  try {
    files = fs.readdirSync(dir).filter(f => f.endsWith('.item'));
  } catch (e) {
    return [];
  }

  const games = [];
  for (const f of files) {
    try {
      const j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      if (!j.DisplayName || !j.AppName || !j.InstallLocation || !j.LaunchExecutable) continue;
      if (!fs.existsSync(j.InstallLocation)) continue;
      const parts = [j.CatalogNamespace, j.CatalogItemId, j.AppName];
      const key = parts.every(Boolean) ? parts.map(encodeURIComponent).join('%3A') : encodeURIComponent(j.AppName);
      games.push({
        id: 'epic:' + j.AppName,
        name: j.DisplayName,
        store: 'Epic',
        uri: 'com.epicgames.launcher://apps/' + key + '?action=launch&silent=true',
        dir: path.normalize(j.InstallLocation),
        lastPlayed: 0
      });
    } catch (e) {}
  }
  return games;
}

// ---------- GOG ----------
async function scanGog() {
  if (process.platform !== 'win32') return [];
  const out = await reg(['query', 'HKLM\\SOFTWARE\\WOW6432Node\\GOG.com\\Games', '/s']);
  if (!out) return [];

  const games = [];
  let cur = null;
  const push = () => {
    if (cur && cur.gameName && cur.exe && fs.existsSync(cur.exe)) {
      games.push({
        id: 'gog:' + (cur.gameID || cur.gameName),
        name: cur.gameName,
        store: 'GOG',
        exe: cur.exe,
        dir: cur.path ? path.normalize(cur.path) : path.dirname(cur.exe),
        lastPlayed: 0
      });
    }
  };
  for (const line of out.split(/\r?\n/)) {
    if (/^HKEY_/.test(line)) {
      push();
      cur = {};
      continue;
    }
    const m = line.match(/^\s+(\w+)\s+REG_\w+\s+(.*)$/);
    if (m && cur) cur[m[1]] = m[2].trim();
  }
  push();
  return games;
}

// ---------- Ubisoft Connect ----------
// Installed games are in the registry (Installs\<game ID>\InstallDir); launched via uplay://launch/<ID>/0.
async function scanUbisoft() {
  if (process.platform !== 'win32') return [];
  const out = await reg(['query', 'HKLM\\SOFTWARE\\WOW6432Node\\Ubisoft\\Launcher\\Installs', '/s']);
  if (!out) return [];
  const games = [];
  let id = null;
  for (const line of out.split(/\r?\n/)) {
    const k = line.match(/^HKEY_.*\\Installs\\(\d+)\s*$/i);
    if (k) {
      id = k[1];
      continue;
    }
    const m = line.match(/^\s+InstallDir\s+REG_SZ\s+(.+)$/i);
    if (m && id) {
      const dir = path.normalize(m[1].trim());
      const name = path.basename(dir);
      // Steam installs go through the Steam entry (otherwise duplicate)
      if (name && fs.existsSync(dir) && !/\\steamapps\\/i.test(dir + '\\')) {
        games.push({ id: 'ubisoft:' + id, name, store: 'Ubisoft', uri: 'uplay://launch/' + id + '/0', dir, lastPlayed: 0 });
      }
      id = null;
    }
  }
  return games;
}

// ---------- Xbox app (Game Pass / Microsoft Store) ----------
// Games live in <drive>:\XboxGames\<title>\Content; MicrosoftGame.config names the .exe and the title.
function scanXbox() {
  if (process.platform !== 'win32') return [];
  const games = [];
  for (let c = 65; c <= 90; c++) {
    const root = String.fromCharCode(c) + ':\\XboxGames';
    let dirs = [];
    try {
      dirs = fs
        .readdirSync(root, { withFileTypes: true })
        .filter(d => d.isDirectory())
        .map(d => d.name);
    } catch (e) {
      continue;
    }
    for (const d of dirs) {
      try {
        const content = path.join(root, d, 'Content');
        const cfgFile = path.join(content, 'MicrosoftGame.config');
        if (!fs.existsSync(cfgFile)) continue;
        const cfg = fs.readFileSync(cfgFile, 'utf8');
        const ident = (cfg.match(/<Identity[^>]*\bName="([^"]+)"/i) || [])[1];
        if (!ident) continue;
        let exe = '';
        for (const m of cfg.matchAll(/<Executable\b[^>]*>/gi)) {
          const t = m[0];
          const n = (t.match(/\bName="([^"]+)"/i) || [])[1];
          const dev = (t.match(/\bTargetDevice="([^"]+)"/i) || [])[1];
          if (n && (!dev || /pc/i.test(dev)) && fs.existsSync(path.join(content, n))) {
            exe = path.join(content, n);
            break;
          }
        }
        if (!exe) continue;
        let name = (cfg.match(/DefaultDisplayName="([^"]+)"/i) || [])[1] || '';
        if (!name || /^ms-resource:/i.test(name)) name = d;
        name = name
          .replace(/&amp;/g, '&')
          .replace(/&apos;/g, "'")
          .replace(/&quot;/g, '"');
        games.push({ id: 'xbox:' + ident, name, store: 'Xbox', exe, dir: content, lastPlayed: 0 });
      } catch (e) {}
    }
  }
  return games;
}

// The scanners as library providers (providers.js); the order decides for duplicate IDs
const providers = [
  { id: 'steam', api: 1, kinds: ['library'], scan: scanSteam },
  { id: 'epic', api: 1, kinds: ['library'], scan: scanEpic },
  { id: 'gog', api: 1, kinds: ['library'], scan: scanGog },
  { id: 'ubisoft', api: 1, kinds: ['library'], scan: scanUbisoft },
  { id: 'xbox', api: 1, kinds: ['library'], scan: scanXbox }
];

module.exports = { providers, steamInstallState, steamLibs };
