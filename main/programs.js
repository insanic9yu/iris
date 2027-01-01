// Searches installed programs for games Iris does not know yet.
//  Windows: Start menu shortcuts, the registry program list, typical game folders (all drives)
//  Linux:   .desktop entries (system, user, Flatpak)
// Result: candidates { key, name, exe, args, dir, source, likely, icon }.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const WIN = process.platform === 'win32';

// ---------- Helper functions ----------
const norm = s =>
  String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
const lc = p =>
  String(p || '')
    .replace(/\//g, path.sep)
    .toLowerCase();

// Split a command line into arguments (simple quote/backslash rules)
function splitArgs(s) {
  const out = [];
  let cur = '',
    q = null,
    has = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === q) q = null;
      else if (c === '\\' && !WIN && q === '"' && i + 1 < s.length) cur += s[++i];
      else cur += c;
    } else if (c === '"' || c === "'") {
      q = c;
      has = true;
    } else if (/\s/.test(c)) {
      if (cur || has) out.push(cur);
      cur = '';
      has = false;
    } else if (c === '\\' && !WIN && i + 1 < s.length) cur += s[++i];
    else cur += c;
  }
  if (cur || has) out.push(cur);
  return out;
}

const NOT_GAME_EXE =
  /(^|[^a-z])(unins\w*|uninstall\w*|setup|install(er)?|updater?|crash\w*|redist\w*|vc_?redist\w*|dxsetup|dotnet\w*|ndp\w*|helper|report\w*|bugreport|ue4prereq\w*|prereq\w*|cef\w*|support|repair|diagnos\w*|config(urator)?|settings|eac_?\w*|easyanticheat\w*|battleye\w*|beclient\w*|notification_helper|7z\w*|crashpad\w*|webhelper|launcherhelper)([^a-z]|$)/i;
const SKIP_PATH =
  /(\\windows\\|\\system32\\|\\syswow64\\|\\common files\\|\\windows kits\\|\\dotnet\\|\\microsoft visual studio|\\microsoft office|\\windows defender|\\windows nt\\|\\windowsapps\\|\\microsoft\.net\\|\\windows mail\\|\\internet explorer\\)/i;
const NOT_GAME_NAME =
  /(uninstall|deinstall|readme|read me|manual|handbuch|license|lizenz|website|homepage|documentation|dokumentation|release notes|support|help\b|hilfe|update\b|configur|einstellung|settings|visual c\+\+|redistributable|\.net |runtime|driver|treiber|directx)/i;
const LAUNCHERS =
  /^(steam|epic games launcher|gog galaxy|ubisoft connect|ea app|ea desktop|origin|battle\.net|xbox|riot client|rockstar games launcher|itch|heroic games launcher|lutris|bottles|playnite)$/i;
const GAME_PATH =
  /[\\/](games?|spiele|gog games|gog galaxy[\\/]games|epic games|xboxgames|origin games|ea games|electronic arts|ubisoft[\\/]ubisoft game launcher[\\/]games|rockstar games|riot games|steamapps|itch|heroic)[\\/]/i;
const GAME_MENU =
  /^(games?|spiele|gog\.com|gog galaxy|epic games|ubisoft|ea|electronic arts|origin|rockstar games|bandai namco|sega|square enix|capcom|konami|2k|bethesda|activision|blizzard|riot games|paradox interactive|devolver digital)$/i;
const GAME_PUBLISHER =
  /(ubisoft|electronic arts|activision|blizzard|bethesda|cd projekt|square enix|capcom|bandai namco|sega|konami|rockstar|2k games|take-two|paradox|devolver|team17|riot games|larian|fromsoftware|wargaming|gaijin|valve|gearbox|id software|zenimax|focus (home|entertainment)|thq|warner bros\. games|embracer|deep silver|koch media|nacon|remedy|croteam|supergiant|re-logic|mojang|innersloth|klei|tripwire|iron gate|coffee stain|kalypso|daedalic|curve games|annapurna)/i;

function isLauncherName(n) {
  return LAUNCHERS.test(String(n).trim());
}

// Find the best "main" .exe in a folder (depth ≤ 2). Prefers names similar to the folder, then size.
function bestExe(dir, folderName) {
  const want = norm(folderName || path.basename(dir));
  let best = null,
    bestScore = -1;
  const visit = (d, depth) => {
    let ents;
    try {
      ents = fs.readdirSync(d, { withFileTypes: true });
    } catch (e) {
      return;
    }
    for (const e of ents) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) {
        if (depth < 2 && !/^(_?redist|_commonredist|directx|vcredist|dotnet|__installer|engine|\.)/i.test(e.name)) visit(full, depth + 1);
        continue;
      }
      if (!/\.exe$/i.test(e.name) || NOT_GAME_EXE.test(e.name)) continue;
      let size = 0;
      try {
        size = fs.statSync(full).size;
      } catch (x) {
        continue;
      }
      const base = norm(path.basename(e.name, path.extname(e.name)));
      let score = Math.min(size / 1048576, 60) - depth * 15;
      if (want && base === want) score += 120;
      else if (want && base && (want.includes(base) || base.includes(want)) && base.length > 2) score += 60;
      if (/launcher/i.test(e.name)) score -= 5;
      if (score > bestScore) {
        bestScore = score;
        best = full;
      }
    }
  };
  visit(dir, 0);
  return best;
}

// ---------- Windows ----------
function walkLnk(dir, out, depth, trail) {
  let ents;
  try {
    ents = fs.readdirSync(dir, { withFileTypes: true });
  } catch (e) {
    return;
  }
  for (const e of ents) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (depth < 4) walkLnk(full, out, depth + 1, trail.concat(e.name));
    } else if (/\.lnk$/i.test(e.name)) out.push({ file: full, name: e.name.replace(/\.lnk$/i, ''), menu: trail[0] || '' });
  }
}

function startMenu(shell) {
  const roots = [
    path.join(process.env.ProgramData || 'C:\\ProgramData', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    path.join(os.homedir(), 'Desktop'),
    path.join(process.env.PUBLIC || 'C:\\Users\\Public', 'Desktop')
  ];
  const links = [];
  roots.forEach((r, i) => {
    if (r) walkLnk(r, links, i >= 2 ? 3 : 0, []);
  });
  const res = [];
  for (const l of links) {
    if (NOT_GAME_NAME.test(l.name)) continue;
    let sc;
    try {
      sc = shell.readShortcutLink(l.file);
    } catch (e) {
      continue;
    }
    const target = sc && sc.target;
    if (!target || !/\.exe$/i.test(target) || !fs.existsSync(target)) continue;
    if (SKIP_PATH.test(target) || NOT_GAME_EXE.test(path.basename(target))) continue;
    if (/^steam\.exe$/i.test(path.basename(target))) continue; // Steam shortcuts are covered by the Steam scan
    res.push({
      name: l.name,
      exe: target,
      args: splitArgs(sc.args || ''),
      dir: sc.cwd || path.dirname(target),
      source: l.menu ? 'Start menu · ' + l.menu : 'Shortcut',
      menu: l.menu
    });
  }
  return res;
}

function psJson(script) {
  return new Promise(resolve => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', '[Console]::OutputEncoding=[Text.Encoding]::UTF8;' + script],
      { windowsHide: true, maxBuffer: 64 * 1024 * 1024, encoding: 'utf8' },
      (e, out) => {
        if (e || !out.trim()) return resolve([]);
        try {
          const j = JSON.parse(out);
          resolve(Array.isArray(j) ? j : [j]);
        } catch (x) {
          resolve([]);
        }
      }
    );
  });
}

async function registryApps() {
  const keys = [
    "'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'",
    "'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'",
    "'HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'"
  ].join(',');
  const rows = await psJson(
    'Get-ItemProperty -Path ' +
      keys +
      ' -ErrorAction SilentlyContinue | ' +
      'Where-Object { $_.DisplayName -and -not $_.SystemComponent -and -not $_.ParentKeyName } | ' +
      'Select-Object DisplayName,DisplayIcon,InstallLocation,Publisher | ConvertTo-Json -Compress'
  );
  const res = [];
  for (const r of rows) {
    const name = String(r.DisplayName || '').trim();
    if (!name || NOT_GAME_NAME.test(name) || /^(KB\d+|Update for|Security Update|Microsoft Edge)/i.test(name)) continue;
    let exe = null;
    const icon = String(r.DisplayIcon || '')
      .replace(/^"([^"]+)".*$/, '$1')
      .replace(/,-?\d+$/, '')
      .replace(/^"|"$/g, '')
      .trim();
    if (/\.exe$/i.test(icon) && fs.existsSync(icon) && !NOT_GAME_EXE.test(path.basename(icon))) exe = icon;
    const loc = String(r.InstallLocation || '')
      .replace(/^"|"$/g, '')
      .replace(/[\\/]+$/, '');
    if (!exe && loc && fs.existsSync(loc)) exe = bestExe(loc, name);
    if (!exe || SKIP_PATH.test(exe)) continue;
    res.push({ name, exe, args: [], dir: loc || path.dirname(exe), source: 'Installed programs', publisher: String(r.Publisher || '') });
  }
  return res;
}

const exists = (p, ms) =>
  Promise.race([
    fs.promises.stat(p).then(
      () => true,
      () => false
    ),
    new Promise(r => setTimeout(() => r(false), ms || 1500))
  ]);

const GAME_ROOTS = [
  'Games',
  'Spiele',
  'GOG Games',
  'XboxGames',
  'Epic Games',
  'Program Files\\GOG Galaxy\\Games',
  'Program Files (x86)\\GOG Galaxy\\Games',
  'Program Files\\Ubisoft\\Ubisoft Game Launcher\\games',
  'Program Files (x86)\\Ubisoft\\Ubisoft Game Launcher\\games',
  'Program Files\\EA Games',
  'Program Files (x86)\\EA Games',
  'Program Files (x86)\\Origin Games',
  'Program Files\\Electronic Arts',
  'Program Files (x86)\\Electronic Arts',
  'Program Files\\Rockstar Games',
  'Program Files\\Riot Games',
  'Program Files (x86)\\Battle.net\\Games'
];

async function gameFolders() {
  const letters = 'CDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
  const drives = (await Promise.all(letters.map(async l => ((await exists(l + ':\\')) ? l + ':\\' : null)))).filter(Boolean);
  const res = [];
  for (const d of drives) {
    for (const r of GAME_ROOTS) {
      const root = path.join(d, r);
      let ents;
      try {
        ents = fs.readdirSync(root, { withFileTypes: true });
      } catch (e) {
        continue;
      }
      for (const e of ents) {
        if (!e.isDirectory() || /^(\.|_|launcher|redist|directx|__)/i.test(e.name)) continue;
        const dir = path.join(root, e.name);
        const exe = bestExe(dir, e.name);
        if (exe) res.push({ name: e.name, exe, args: [], dir, source: 'Game folder · ' + r.split('\\').pop(), forceLikely: true });
      }
    }
  }
  return res;
}

// ---------- Linux (.desktop) ----------
function desktopDirs() {
  const h = os.homedir();
  const data = (process.env.XDG_DATA_DIRS || '/usr/local/share:/usr/share').split(':').filter(Boolean);
  return [
    path.join(h, '.local/share/applications'),
    ...data.map(d => path.join(d, 'applications')),
    '/var/lib/flatpak/exports/share/applications',
    path.join(h, '.local/share/flatpak/exports/share/applications'),
    '/var/lib/snapd/desktop/applications'
  ];
}

function parseDesktop(txt) {
  const kv = {};
  let inEntry = false;
  for (const raw of txt.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line[0] === '#') continue;
    if (line[0] === '[') {
      if (inEntry) break;
      inEntry = line === '[Desktop Entry]';
      continue;
    }
    if (!inEntry) continue;
    const i = line.indexOf('=');
    if (i < 1) continue;
    const k = line.slice(0, i).trim();
    if (!(k in kv)) kv[k] = line.slice(i + 1).trim(); // the first version wins (unlocalized name)
  }
  return kv;
}

function which(cmd) {
  if (path.isAbsolute(cmd)) return fs.existsSync(cmd) ? cmd : null;
  for (const d of (process.env.PATH || '').split(':')) {
    const f = path.join(d, cmd);
    try {
      fs.accessSync(f, fs.constants.X_OK);
      if (fs.statSync(f).isFile()) return f;
    } catch (e) {}
  }
  return null;
}

function desktopEntries() {
  const res = [],
    seen = new Set();
  for (const d of desktopDirs()) {
    let files;
    try {
      files = fs.readdirSync(d).filter(f => f.endsWith('.desktop'));
    } catch (e) {
      continue;
    }
    for (const f of files) {
      if (seen.has(f)) continue; // earlier folder takes precedence (as in the desktop standard)
      seen.add(f);
      let kv;
      try {
        kv = parseDesktop(fs.readFileSync(path.join(d, f), 'utf8'));
      } catch (e) {
        continue;
      }
      if (
        kv.Type !== 'Application' ||
        /^true$/i.test(kv.NoDisplay || '') ||
        /^true$/i.test(kv.Hidden || '') ||
        /^true$/i.test(kv.Terminal || '')
      )
        continue;
      if (!kv.Name || !kv.Exec || /steam:\/\/|^steam(\s|$)/.test(kv.Exec)) continue; // Steam games are already known
      const argv = splitArgs(
        kv.Exec.replace(/%%/g, '\u0000')
          .replace(/%[a-zA-Z]/g, '')
          .replace(/\u0000/g, '%')
      );
      if (!argv.length) continue;
      let exe = argv[0],
        args = argv.slice(1);
      if (!which(exe)) continue;
      const cats = (kv.Categories || '').split(';');
      res.push({
        name: kv.Name,
        exe,
        args,
        dir: path.isAbsolute(exe) ? path.dirname(exe) : '',
        source: /flatpak/.test(d) ? 'Flatpak' : 'Desktop entry',
        likely: cats.includes('Game'),
        iconName: kv.Icon || ''
      });
    }
  }
  return res;
}

function iconDataUrl(name) {
  if (!name) return null;
  const h = os.homedir();
  const cands = [];
  if (path.isAbsolute(name)) cands.push(name);
  else {
    for (const base of [
      path.join(h, '.local/share/icons'),
      '/usr/share/icons',
      '/var/lib/flatpak/exports/share/icons',
      path.join(h, '.local/share/flatpak/exports/share/icons')
    ]) {
      for (const sz of ['256x256', '128x128', '96x96', '64x64', '48x48']) cands.push(path.join(base, 'hicolor', sz, 'apps', name + '.png'));
      cands.push(path.join(base, 'hicolor', 'scalable', 'apps', name + '.svg'));
    }
    for (const ext of ['png', 'svg']) cands.push(path.join('/usr/share/pixmaps', name + '.' + ext));
  }
  for (const c of cands) {
    try {
      const st = fs.statSync(c);
      if (!st.isFile() || st.size > 400000) continue;
      const mime = /\.svg$/i.test(c) ? 'image/svg+xml' : /\.png$/i.test(c) ? 'image/png' : null;
      if (mime) return 'data:' + mime + ';base64,' + fs.readFileSync(c).toString('base64');
    } catch (e) {}
  }
  return null;
}

// ---------- Merging ----------
function isLikely(c) {
  if (c.forceLikely || c.likely) return true;
  if (isLauncherName(c.name)) return false;
  if (GAME_PATH.test(c.exe) || (c.dir && GAME_PATH.test(c.dir + path.sep))) return true;
  if (c.menu && GAME_MENU.test(c.menu)) return true;
  if (c.publisher && GAME_PUBLISHER.test(c.publisher)) return true;
  return false;
}

// known: { exes:Set, dirs:string[] (lower case, with a separator at the end), names:Set }
function makeKnown(games) {
  const exes = new Set(),
    dirs = [],
    names = new Set();
  for (const g of games) {
    names.add(norm(g.name));
    if (g.origName) names.add(norm(g.origName));
    if (g.exe) exes.add(lc(g.exe));
    if (g.dir && !g.custom) dirs.push(lc(g.dir).replace(/[\\/]+$/, '') + path.sep);
  }
  return { exes, dirs, names };
}

function isKnown(c, k) {
  const e = lc(c.exe);
  if (k.exes.has(e)) return true;
  if (k.names.has(norm(c.name))) return true;
  return k.dirs.some(d => e.startsWith(d));
}

async function scan(knownGames, electron) {
  const k = makeKnown(knownGames);
  let raw = [];
  if (WIN) {
    const [a, b, c] = await Promise.all([
      Promise.resolve()
        .then(() => startMenu(electron.shell))
        .catch(() => []),
      registryApps().catch(() => []),
      gameFolders().catch(() => [])
    ]);
    raw = a.concat(c, b); // Start menu names are usually the nicest, then folders, then registry
  } else if (process.platform === 'linux') {
    raw = desktopEntries();
  }

  const seenExe = new Set(),
    seenName = new Set(),
    out = [];
  for (const c of raw) {
    if (!c.exe || !c.name) continue;
    const ek = lc(c.exe) + '\n' + (c.args || []).join(' ');
    const nk = norm(c.name);
    if (seenExe.has(ek) || seenName.has(nk) || isKnown(c, k)) continue;
    seenExe.add(ek);
    seenName.add(nk);
    out.push({
      key: ek,
      name: c.name,
      exe: c.exe,
      args: c.args || [],
      dir: c.dir || '',
      source: c.source,
      likely: isLikely(c),
      iconName: c.iconName
    });
  }

  // Icons (Windows: from the .exe, Linux: from the icon theme)
  const LIM = 6;
  let idx = 0;
  const worker = async () => {
    while (idx < out.length) {
      const c = out[idx++];
      try {
        if (WIN && electron.app) {
          const img = await electron.app.getFileIcon(c.exe, { size: 'normal' });
          c.icon = img.isEmpty() ? null : img.toDataURL();
        } else if (!WIN) c.icon = iconDataUrl(c.iconName);
      } catch (e) {
        c.icon = null;
      }
      delete c.iconName;
    }
  };
  await Promise.all(Array.from({ length: LIM }, worker));

  out.sort((a, b) => b.likely - a.likely || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  return out;
}

module.exports = { scan, splitArgs, bestExe, parseDesktop, isLikely, makeKnown, isKnown, desktopDirs };
