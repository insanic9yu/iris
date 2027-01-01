// "Run as administrator" per game (admin.js). reg.exe and the UAC prompt are replaced.
const test = require('node:test');
const assert = require('node:assert');
const A = require('../main/admin');

const EXE = 'C:\\Games\\Moonlighter 2 - The Endless Vault\\Moonlighter 2 The Endless Vault.exe';

// Small in-memory registry that imitates reg.exe
function fakeReg(init) {
  const reg = { HKCU: Object.assign({}, init && init.HKCU), HKLM: Object.assign({}, init && init.HKLM) };
  const calls = [];
  const hiveOf = k => k.split('\\')[0];
  const exec = async (file, args) => {
    calls.push(args);
    const [op, key, , name] = args;
    const h = hiveOf(key);
    if (op === 'query') {
      if (!(name in reg[h])) return { code: 1, out: '' };
      return { code: 0, out: '\r\n' + key + '\r\n    ' + name + '    REG_SZ    ' + reg[h][name] + '\r\n\r\n' };
    }
    if (op === 'add') {
      if (h === 'HKLM') return { code: 1, out: '' };
      reg[h][name] = args[args.indexOf('/d') + 1];
      return { code: 0, out: '' };
    }
    if (op === 'delete') {
      if (h === 'HKLM') return { code: 1, out: '' };
      delete reg[h][name];
      return { code: 0, out: '' };
    }
    return { code: 1, out: '' };
  };
  return { reg, calls, exec };
}

test('data: RUNASADMIN added/removed, other entries stay', () => {
  assert.strictEqual(A.withFlag(null), '~ RUNASADMIN');
  assert.strictEqual(A.withFlag('~ HIGHDPIAWARE'), '~ HIGHDPIAWARE RUNASADMIN');
  assert.strictEqual(A.withFlag('~ RUNASADMIN'), '~ RUNASADMIN');
  assert.strictEqual(A.withoutFlag('~ RUNASADMIN'), null);
  assert.strictEqual(A.withoutFlag('~ RUNASADMIN HIGHDPIAWARE'), '~ HIGHDPIAWARE');
  assert.strictEqual(A.parseQuery('\r\nHKEY\r\n    ' + EXE + '    REG_SZ    ~ RUNASADMIN\r\n', EXE), '~ RUNASADMIN');
});

test('turning on writes to HKCU (without UAC), turning off only removes RUNASADMIN', async () => {
  const f = fakeReg({ HKCU: { [EXE]: '~ HIGHDPIAWARE' } });
  const ad = A.create({ exec: f.exec, manifest: () => false });
  assert.strictEqual((await ad.state(EXE)).on, false);
  assert.strictEqual((await ad.set(EXE, true)).on, true);
  assert.strictEqual(f.reg.HKCU[EXE], '~ HIGHDPIAWARE RUNASADMIN');
  assert.strictEqual((await ad.set(EXE, false)).on, false);
  assert.strictEqual(f.reg.HKCU[EXE], '~ HIGHDPIAWARE');
});

test('entry in HKLM (from the setup) needs the UAC prompt; declining gives a clear message', async () => {
  const f = fakeReg({ HKLM: { [EXE]: '~ RUNASADMIN' } });
  const elevated = [];
  const ad = A.create({
    exec: f.exec,
    manifest: () => false,
    setLayers: async (exe, data) => {
      elevated.push([exe, data]);
      delete f.reg.HKLM[EXE];
      return { code: 0 };
    }
  });
  assert.strictEqual((await ad.state(EXE)).hklm, true);
  assert.strictEqual((await ad.set(EXE, false)).on, false);
  assert.deepStrictEqual(elevated[0], [EXE, ''], 'only RUNASADMIN inside: delete the value');

  const h = fakeReg({ HKLM: { [EXE]: '~ RUNASADMIN HIGHDPIAWARE' } });
  const keep = [];
  await A.create({
    exec: h.exec,
    manifest: () => false,
    setLayers: async (exe, data) => {
      keep.push(data);
      h.reg.HKLM[EXE] = data;
      return { code: 0 };
    }
  }).set(EXE, false);
  assert.deepStrictEqual(keep, ['~ HIGHDPIAWARE'], 'other entries stay');

  const g = fakeReg({ HKLM: { [EXE]: '~ RUNASADMIN' } });
  const no = A.create({ exec: g.exec, manifest: () => false, setLayers: async () => ({ code: 1223 }) });
  await assert.rejects(no.set(EXE, false), /declined/);
});

test('if the .exe itself requires admin rights, it cannot be turned off', async () => {
  const f = fakeReg();
  const ad = A.create({ exec: f.exec, manifest: () => true });
  const st = await ad.state(EXE);
  assert.strictEqual(st.on, true);
  assert.strictEqual(st.builtIn, true);
  await assert.rejects(ad.set(EXE, false), /built into the game/);
});
