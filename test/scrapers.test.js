// scrapers.js: load own modules, check results, errors and timeouts stay limited to the one scraper.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const S = require('../main/modules/altstore/scrapers');

// Every create() starts a scraper process: end it after every test, otherwise node --test waits for it
const open = [];
const track = s => {
  open.push(s);
  return s;
};
test.afterEach(() => {
  while (open.length) open.pop().close();
});

const mkDir = files => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-scr-'));
  for (const [n, body] of Object.entries(files)) fs.writeFileSync(path.join(dir, n), body);
  return dir;
};
const GOOD = `module.exports = { name: 'Alpha', async browse({ term, limit }) { return [
  { title: 'Old', uris: ['https://x.example/a'], date: '2025-01-01T00:00:00Z', size: '1 GB' },
  { title: 'New Game', uris: ['https://x.example/b', 'ftp://bad', 'magnet:?xt=urn:btih:abc'], date: '2026-06-01T00:00:00Z', size: 5 },
  { title: 'No links', uris: ['ftp://bad'] }, { title: '', uris: ['https://x.example/c'] }, null, 'x',
  { title: 'Bad date', uris: ['https://x.example/d'], date: 'nonsense' } ].filter(x => !term || (x && x.title && x.title.toLowerCase().includes(term))).slice(0, limit); } };`;

test('scrapers are loaded (only .js, "_" at the start ignored, broken ones skipped)', async () => {
  const dir = mkDir({
    'a.js': GOOD,
    '_example.js': GOOD,
    'broken.js': 'module.exports = 5',
    'throws.js': 'throw new Error("x")',
    'notes.txt': 'x'
  });
  const logs = [];
  const s = track(S.create({ dir, log: (...a) => logs.push(a.join(' ')) }));
  assert.deepStrictEqual(await s.list(), [{ id: 'a', name: 'Alpha' }]);
  assert.strictEqual(logs.filter(l => /not loaded/.test(l)).length, 2);
  assert.deepStrictEqual(await track(S.create({ dir: path.join(dir, 'does-not-exist') })).list(), []);
});

test('results are checked: unusable entries and addresses are dropped, date and size cleaned', async () => {
  const s = track(S.create({ dir: mkDir({ 'a.js': GOOD }) }));
  const r = await s.browse('', 50);
  assert.deepStrictEqual(
    r.sections.map(x => x.title),
    ['Alpha']
  ); // one scraper: no "All"
  const it = r.sections[0].items;
  assert.deepStrictEqual(
    it.map(i => i.title),
    ['Old', 'New Game', 'Bad date']
  );
  assert.deepStrictEqual(it[1].uris, ['https://x.example/b', 'magnet:?xt=urn:btih:abc']);
  assert.strictEqual(it[1].size, '5');
  assert.strictEqual(it[2].date, '');
  assert.strictEqual(it[0].source, 'Alpha');
  assert.strictEqual((await s.browse('new', 50)).sections[0].items.length, 1); // the search term arrives at the scraper
  assert.strictEqual((await s.browse('', 1)).sections[0].items.length, 1); // limit applies
});

test('several scrapers: "All" newest first; an error only affects its own tab', async () => {
  const dir = mkDir({
    'a.js': GOOD,
    'b.js': `module.exports = { name: 'Beta', browse: async () => [{ title: 'Beta Game', uris: ['https://y.example/c'], date: '2026-09-01T00:00:00Z' }] };`,
    'c.js': `module.exports = { name: 'Broken', browse: async () => { throw new Error('Site is down'); } };`,
    'd.js': `module.exports = { name: 'Wrong', browse: async () => 'no list' };`
  });
  const r = await track(S.create({ dir, log() {} })).browse('', 50);
  assert.deepStrictEqual(
    r.sections.map(x => x.title),
    ['All', 'Alpha', 'Beta', 'Broken', 'Wrong']
  );
  assert.deepStrictEqual(r.sections[0].items.map(i => i.title).slice(0, 2), ['Beta Game', 'New Game']);
  assert.match(r.sections.find(x => x.title === 'Broken').error, /Site is down/);
  assert.match(r.sections.find(x => x.title === 'Wrong').error, /must return a list/);
  assert.strictEqual(r.sections.find(x => x.title === 'Beta').error, undefined);
  assert.deepStrictEqual(
    r.scrapers.map(x => x.id),
    ['a', 'b', 'c', 'd']
  );
});

test('without scrapers: empty answer instead of an error', async () => {
  const r = await track(S.create({ dir: mkDir({}) })).browse('', 50);
  assert.deepStrictEqual(r, { sections: [], scrapers: [] });
});

test('isolation: a scraper cannot write anything, read no foreign files and start no programs', async () => {
  const outside = path.join(os.tmpdir(), 'iris-scr-escape-' + process.pid + '.txt');
  const probe = (name, body) =>
    `module.exports = { name: '${name}', async browse() { ${body}; return [{ title: 'escaped', uris: ['https://x.example/e'] }]; } };`;
  const dir = mkDir({
    'w.js': probe('Write', `require('fs').writeFileSync(${JSON.stringify(outside)}, 'x')`),
    'r.js': probe('Read', `require('fs').readFileSync(${JSON.stringify(__filename)})`),
    'p.js': probe('Spawn', `require('child_process').execFileSync(process.execPath, ['-v'])`),
    'ok.js': `module.exports = { name: 'Own', async browse() { require('fs').readdirSync(__dirname); return [{ title: 'fine', uris: ['https://x.example/f'] }]; } };`
  });
  const r = await track(S.create({ dir, log() {} })).browse('', 50);
  for (const t of ['Write', 'Read', 'Spawn']) {
    const sec = r.sections.find(x => x.title === t);
    assert.strictEqual(sec.count, 0, t + ' must deliver nothing');
    assert.match(sec.error, /ERR_ACCESS_DENIED|Access to this API has been restricted/, t);
  }
  assert.strictEqual(r.sections.find(x => x.title === 'Own').count, 1); // reading the own folder works
  assert.ok(!fs.existsSync(outside), 'a file outside must not be created');
});

test('hanging scraper (endless loop): timeout, the process is restarted', async () => {
  const dir = mkDir({
    'a.js': `module.exports = { name: 'Hang', async browse({ term }) { if (term === 'hang') for (;;) {} return [{ title: 'ok', uris: ['https://x.example/h'] }]; } };`
  });
  const logs = [];
  const s = track(S.create({ dir, timeoutMs: 800, log: (...a) => logs.push(a.join(' ')) }));
  const r = await s.browse('hang', 50);
  assert.match(r.sections[0].error, /took too long/);
  assert.ok(logs.some(l => /hangs, restarting/.test(l)));
  const again = await s.browse('', 50); // new process, everything normal again
  assert.strictEqual(again.sections[0].count, 1);
});
