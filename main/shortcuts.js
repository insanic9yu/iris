// Take launch parameters from Windows shortcuts: installers (e.g. repacks) often create a shortcut that starts the game with
// parameters (Silent Hill f: "SHf.exe -savetouserdir"). Iris starts the .exe directly and takes the parameters from there.
const fs = require('fs');
const path = require('path');

// "…" stays one argument; spaces separate
function splitArgs(s) {
  const out = [];
  const re = /"((?:\\"|[^"])*)"|(\S+)/g;
  let m;
  while ((m = re.exec(String(s || '')))) out.push(m[1] !== undefined ? m[1].replace(/\\"/g, '"') : m[2]);
  return out.slice(0, 30);
}
function links(dir, depth, out) {
  let ents = [];
  try {
    ents = fs.readdirSync(dir, { withFileTypes: true });
  } catch (e) {
    return out;
  }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (depth > 0) links(p, depth - 1, out);
    } else if (/\.lnk$/i.test(e.name)) out.push(p);
  }
  return out;
}
// folders: desktop and Start menu folders · read(lnk) → { target, args } (Electron shell.readShortcutLink)
// Returns the arguments of the first shortcut to exactly this .exe that has any; otherwise []
function argsFor(exe, folders, read) {
  const want = path.resolve(String(exe || '')).toLowerCase();
  for (const f of folders) {
    for (const lnk of links(f, 2, [])) {
      let s;
      try {
        s = read(lnk);
      } catch (e) {
        continue;
      }
      if (!s || !s.target || path.resolve(s.target).toLowerCase() !== want) continue;
      const a = splitArgs(s.args);
      if (a.length) return a;
    }
  }
  return [];
}
module.exports = { argsFor, splitArgs };
