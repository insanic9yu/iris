// Fallback cover in artwork.js (e.g. the itch.io cover): first, or only if SteamGridDB has nothing. The network is replaced.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const net = require('../main/net');
const calls = [];
let sgdb = { search: [], grids: [], heroes: [] };
net.fetchT = async url => {
  calls.push(url);
  const ok = body => ({
    ok: true,
    status: 200,
    json: async () => ({ success: true, data: body }),
    arrayBuffer: async () => Buffer.from('img')
  });
  if (/img\.itch\.zone|cdn2\.steamgriddb\.com/.test(url)) return ok(null);
  if (/autocomplete/.test(url)) return ok(sgdb.search);
  if (/\/grids\//.test(url)) return ok(sgdb.grids);
  if (/\/heroes\//.test(url)) return ok(sgdb.heroes);
  return { ok: false, status: 404, json: async () => ({}) };
};
const A = require('../main/artwork');
const ITCH = 'https://img.itch.zone/aW1nLzE=/315x250%23c/cover.png';
const until = async fn => {
  for (let i = 0; i < 200 && !fn(); i++) await new Promise(r => setTimeout(r, 10));
};

test('itch.io first: cover from itch.io, banner still from SteamGridDB', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-art-'));
  sgdb = {
    search: [{ id: 5, name: 'Game' }],
    grids: [{ url: 'https://cdn2.steamgriddb.com/grid/a.png', width: 600, height: 900 }],
    heroes: [{ url: 'https://cdn2.steamgriddb.com/hero/b.png' }]
  };
  A.setFallback(id => (id === 'custom:1' ? { url: ITCH, first: true } : null));
  const ready = [];
  A.fetchMissing(
    dir,
    'key',
    [{ id: 'custom:1', name: 'Game' }],
    (id, a) => ready.push(a),
    () => {}
  );
  await until(() => ready.length);
  assert.match(ready[0].grid, /grid\.png/);
  assert.ok(calls.includes(ITCH));
  assert.ok(!calls.includes('https://cdn2.steamgriddb.com/grid/a.png')); // SteamGridDB cover not fetched
  assert.ok(calls.includes('https://cdn2.steamgriddb.com/hero/b.png')); // banner was
});

test('SteamGridDB first: itch.io only as a fallback when SteamGridDB finds nothing', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-art-'));
  calls.length = 0;
  sgdb = { search: [], grids: [], heroes: [] }; // no match
  A.setFallback(() => ({ url: ITCH, first: false }));
  const ready = [];
  A.fetchMissing(
    dir,
    'key',
    [{ id: 'custom:2', name: 'Unknown Indie' }],
    (id, a) => ready.push(a),
    () => {}
  );
  await until(() => ready.length);
  assert.ok(ready[0].grid, 'fallback cover set');
  assert.ok(calls.indexOf(ITCH) > calls.findIndex(u => /autocomplete/.test(u))); // searched first, then fallback
});

test('without a SteamGridDB key: only fallback covers; foreign image addresses are not loaded', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-art-'));
  A.setFallback(id => ({ url: id === 'x' ? 'https://evil.example.com/a.png' : ITCH, first: true }));
  const ready = [];
  await A.fallbackOnly(dir, [{ id: 'x' }, { id: 'custom:3' }], id => ready.push(id));
  assert.deepStrictEqual(ready, ['custom:3']);
  assert.strictEqual(A.fallbackOf('x'), null);
});
