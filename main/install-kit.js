// Iris – shared helpers for games Iris installs from downloads (formerly in repack.js): unpack an archive (tar.exe),
// clean names, guess the game .exe in the target folder, path check. Used by the modules Altstore (modules/altstore/repack.js)
// and itch.io (modules/itch/itch.js).
const fs = require('fs');
const path = require('path');
const { run } = require('./elevate');

const SKIP_DIRS = /^(_?redist|_commonredist|redistributables?|directx|dotnet|vcredist|support|md5|__installer|_installer|crashreport\w*)$/i;
const SKIP_EXE =
  /^(unins\d*|uninstall\w*|setup\w*|unitycrashhandler\w*|crash\w*|dxwebsetup|dxsetup|vc_?redist\w*|vcredist\w*|quicksfv|ue4prereqsetup\w*|ueprereqsetup\w*|dotnet\w*|oalinst|physx\w*|7z\w*|notification_helper|cefprocess|zfgamebrowser|easyanticheat_setup)\.exe$/i;

// "Moonlighter 2 - The Endless Vault [FitGirl Repack]" → "Moonlighter 2 - The Endless Vault"
// tags: markers of a source that are removed as well (RegExp with g; Altstore: from the install recipes, e.g. FitGirl)
function cleanName(n, tags) {
  let s = String(n || '').replace(/\.zip$/i, '');
  for (const t of tags || []) s = s.replace(t, ' ');
  return s
    .replace(/\s*[[(][^[\]()]*\b(v\.?\d|build\s*\d|dlcs?\w*|multi\d*|repack|bonus\w*|selective)[^[\]()]*[\])]/gi, ' ') // version/DLCs/languages
    .replace(/[\u0000-\u001f<>:"/\\|?*]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.]+|[\s.]+$/g, '')
    .slice(0, 100);
}

// Guess the game's .exe in the install folder: shallow, similar to the name, no helper programs
function findGameExe(dir, name) {
  const words = String(name || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(w => w.length > 1);
  const found = [];
  const walk = (d, depth) => {
    let ents = [];
    try {
      ents = fs.readdirSync(d, { withFileTypes: true });
    } catch (e) {
      return;
    }
    for (const e of ents) {
      const p = path.join(d, e.name);
      if (e.isFile() && /\.exe$/i.test(e.name) && !SKIP_EXE.test(e.name)) {
        let size = 0;
        try {
          size = fs.statSync(p).size;
        } catch (e2) {}
        const base = e.name.toLowerCase().replace(/\.exe$/, '');
        const hits = words.filter(w => base.includes(w)).length;
        found.push({ p, score: hits * 10 - depth * 6 + (/shipping|win64|x64/.test(base) ? 2 : 0) + Math.min(5, size / 20e6) });
      } else if (e.isDirectory() && depth < 3 && !SKIP_DIRS.test(e.name)) walk(p, depth + 1);
    }
  };
  walk(dir, 0);
  found.sort((a, b) => b.score - a.score);
  return found.length ? found[0].p : null;
}

// ---------- Windows: tar.exe ----------
async function extractWin(zip, dest) {
  if (process.platform !== 'win32') throw new Error('Unpacking is only built for Windows');
  const tar = path.join(process.env.SystemRoot || 'C:\Windows', 'System32', 'tar.exe');
  const untar = async (file, dir) => {
    const r = await run(tar, ['-xf', file, '-C', dir]);
    if (r.code !== 0) throw new Error('Unpacking failed' + (r.err ? ': ' + r.err.split(/\r?\n/).pop() : ''));
  };
  fs.mkdirSync(dest, { recursive: true });
  if (isAscii(zip) && isAscii(dest)) return untar(zip, dest);
  // tar.exe does not understand paths with e.g. Japanese characters ("could not chdir to ...?????"): unpack into a temp folder with
  // a simple name (on the same drive) and move from there with Node (Node handles Unicode)
  let base = path.dirname(path.resolve(dest));
  while (!isAscii(base) && path.dirname(base) !== base) base = path.dirname(base);
  const work = fs.mkdtempSync(path.join(base, '.iris-x-'));
  try {
    let file = zip;
    if (!isAscii(zip)) {
      file = path.join(work, 'archive' + (isAscii(path.extname(zip)) ? path.extname(zip) : '.zip'));
      try {
        fs.linkSync(zip, file);
      } catch (e) {
        fs.copyFileSync(zip, file);
      }
    }
    const out = path.join(work, 'out');
    fs.mkdirSync(out);
    await untar(file, out);
    moveInto(out, dest);
  } finally {
    try {
      fs.rmSync(work, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 });
    } catch (e) {}
  }
}
const isAscii = p => /^[\x20-\x7e]*$/.test(String(p));
// Move the content of src to dst, merging existing folders
function moveInto(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, e.name),
      to = path.join(dst, e.name);
    if (e.isDirectory() && fs.existsSync(to)) moveInto(from, to);
    else {
      try {
        fs.renameSync(from, to);
      } catch (err) {
        fs.cpSync(from, to, { recursive: true, force: true });
      }
    }
  }
}

// Is p inside (not equal to) root?
function inside(root, p) {
  const rel = path.relative(path.resolve(root), path.resolve(p));
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}

module.exports = { cleanName, findGameExe, extractArchive: extractWin, inside };
