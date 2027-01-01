// altart.js: clean titles, only take similar Steam matches, remember the result (failure too).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const art = require('../main/modules/altstore/altart');

test('altart: clean titles, only take similar matches, remember the result (failure too)', async () => {
  assert.strictEqual(art.clean('Cyberpunk 2077 v2.1 [FitGirl Repack] + DLC'), 'Cyberpunk 2077');
  assert.strictEqual(art.clean('ELDEN.RING.Deluxe.Edition-GOG'), 'ELDEN RING');
  assert.ok(art.similarity('Baldurs Gate 3', "Baldur's Gate 3") >= art.MIN_SIM);
  assert.ok(art.similarity('Portable Toolkit', 'Toolkit Simulator') < art.MIN_SIM);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-art-'));
  const calls = [];
  const a = art.create({
    dir,
    log() {},
    search: async t => {
      calls.push(t);
      return {
        items:
          t === 'Hades'
            ? [
                { id: 1, name: 'Hades II', cover: 'c0', header: 'h0' },
                { id: 2, name: 'Hades', cover: 'c1', header: 'h1', hero: 'e1' }
              ]
            : [{ id: 3, name: 'Something Else', cover: 'c3' }]
      };
    }
  });
  assert.strictEqual(a.peek('Hades'), undefined);
  const r = await a.fetchMany(['Hades [Repack]', 'Unrelated Title']);
  assert.deepStrictEqual(r['Hades [Repack]'], { cover: 'c1', header: 'h1', hero: 'e1' }); // best match, not the first
  assert.strictEqual(r['Unrelated Title'], null);
  const n = calls.length;
  await a.fetchMany(['Hades', 'Unrelated Title']);
  assert.strictEqual(calls.length, n); // from the cache, no new search
  assert.strictEqual(a.peek('Unrelated Title'), null);
  const res = a.decorate({ sections: [{ items: [{ title: 'Hades' }, { title: 'Unrelated Title' }, { title: 'New' }] }] });
  assert.strictEqual(res.sections[0].items[0].cover, 'c1');
  assert.strictEqual(res.sections[0].items[1].noart, true);
  assert.strictEqual(res.sections[0].items[2].cover, undefined);
});
