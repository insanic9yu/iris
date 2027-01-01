// userdata.js: set the data folder "Iris" and safely take over the old folder "irius"
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pinUserData } = require('../main/userdata');

function run(setup, deps) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-pin-'));
  setup(root);
  const set = {};
  const app = {
    getPath: k => (k === 'appData' ? root : ''),
    setPath: (k, v) => {
      set[k] = v;
    }
  };
  pinUserData(app, deps);
  return { root, userData: set.userData && path.basename(set.userData), list: fs.readdirSync(root).sort() };
}
const write = (root, rel, text) => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), text);
};

test('only the old folder: data is copied, the original stays, the new folder is used', () => {
  const r = run(root => {
    write(root, 'irius/games.json', '{"custom":[1]}');
    write(root, 'irius/art/x/grid.png', 'png');
  });
  assert.strictEqual(r.userData, 'Iris');
  assert.deepStrictEqual(r.list, ['Iris', 'irius']); // no leftover folder "Iris.copy"
  assert.strictEqual(fs.readFileSync(path.join(r.root, 'Iris', 'games.json'), 'utf8'), '{"custom":[1]}');
  assert.ok(fs.existsSync(path.join(r.root, 'Iris', 'art', 'x', 'grid.png')));
  assert.ok(fs.existsSync(path.join(r.root, 'irius', 'games.json')));
});

test('both folders exist: nothing is overwritten', () => {
  const r = run(root => {
    write(root, 'irius/games.json', 'alt');
    write(root, 'Iris/games.json', 'new');
  });
  assert.strictEqual(r.userData, 'Iris');
  assert.strictEqual(fs.readFileSync(path.join(r.root, 'Iris', 'games.json'), 'utf8'), 'new');
});

test('new install: no old folder, nothing is created', () => {
  const r = run(() => {});
  assert.strictEqual(r.userData, 'Iris');
  assert.deepStrictEqual(r.list, []);
});

test('copying fails: Iris stays with the old folder, no half new folder lies around', () => {
  const r = run(root => write(root, 'irius/games.json', 'alt'), {
    fs: Object.assign({}, fs, {
      cpSync: () => {
        throw new Error('locked');
      }
    })
  });
  assert.strictEqual(r.userData, 'irius');
  assert.deepStrictEqual(r.list, ['irius']);
});

test('a second start after a successful takeover does not copy again', () => {
  const r = run(root => write(root, 'irius/games.json', 'alt'));
  fs.writeFileSync(path.join(r.root, 'Iris', 'games.json'), 'changed');
  pinUserData({ getPath: () => r.root, setPath: () => {} });
  assert.strictEqual(fs.readFileSync(path.join(r.root, 'Iris', 'games.json'), 'utf8'), 'changed');
});
