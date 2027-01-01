// Installer: every file the main process loads (from main/main.js and main/preload.js) must be listed in package.json → build.files,
// otherwise it is missing from the finished app (npm start does not notice).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const files = require('../package.json').build.files;
const listed = f => files.includes(f) || files.some(p => p.endsWith('/**/*') && f.startsWith(p.slice(0, -4)));

test('all own main process files loaded by require are listed in build.files', () => {
  const seen = new Set(),
    missing = [];
  const visit = rel => {
    if (seen.has(rel)) return;
    seen.add(rel);
    if (!listed(rel)) missing.push(rel);
    const code = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    for (const m of code.matchAll(/require\('\.\/([\w\-./]+?)(\.js)?'\)/g)) {
      const next = path.posix.join(path.posix.dirname(rel), m[1] + '.js');
      if (fs.existsSync(path.join(ROOT, next))) visit(next);
    }
  };
  visit('main/main.js');
  visit('main/preload.js');
  assert.ok(seen.size > 20, 'dependencies found: ' + seen.size);
  assert.deepStrictEqual(missing, []);
});

// Paths that are only loaded on call (require in the middle of a function) must hit a file too: after
// moving repack.js, ipc-recomps.js still pointed to the old place, and only a real recomp install would have noticed.
test('every relative require in the main process hits an existing file', () => {
  const missing = [];
  const walk = dir => {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = path.posix.join(dir, e.name);
      if (e.isDirectory()) {
        if (!/^(node_modules|dist|src|test|tools|helper|\.git)$/.test(e.name) || dir !== '.') walk(rel);
        continue;
      }
      if (!/\.js$/.test(e.name)) continue;
      const code = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      for (const m of code.matchAll(/require\('(\.{1,2}\/[^']+)'\)/g)) {
        const t = path.join(ROOT, path.posix.dirname(rel), m[1]);
        if (![t, t + '.js', path.join(t, 'index.js')].some(f => fs.existsSync(f))) missing.push(rel + ' → ' + m[1]);
      }
    }
  };
  walk('.');
  assert.deepStrictEqual(missing, []);
});
