// Launch parameters from shortcuts (shortcuts.js)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const S = require('../main/shortcuts');

test('parameters of the shortcut to exactly this .exe; quotes stay together; other targets do not count', () => {
  assert.deepStrictEqual(S.splitArgs(' -savetouserdir  -lang "de DE" '), ['-savetouserdir', '-lang', 'de DE']);
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-lnk-'));
  const sub = path.join(base, 'Silent Hill');
  fs.mkdirSync(sub);
  for (const n of ['a.lnk', 'b.lnk']) fs.writeFileSync(path.join(sub, n), '');
  const exe = 'C:\\Games\\SHf\\SHf.exe';
  const read = l =>
    l.endsWith('a.lnk') ? { target: 'C:\\Games\\SHf\\other.exe', args: '-no' } : { target: exe.toUpperCase(), args: ' -savetouserdir' };
  assert.deepStrictEqual(S.argsFor(exe, [path.join(base, 'missing'), base], read), ['-savetouserdir']);
  assert.deepStrictEqual(S.argsFor('C:\\x.exe', [base], read), []);
});
