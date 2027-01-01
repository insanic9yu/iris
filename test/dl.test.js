// dl.js: resume, retry, disk space (without network: fetch and name resolution are replaced).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const D = require('../main/dl');

const lookup = async () => ['93.184.216.34'];
// Answer with bytes; cut: after this many bytes the connection drops
function bytes(buf, o = {}) {
  const chunks = o.cut ? [buf.subarray(0, o.cut)] : [buf];
  let i = 0;
  const hdr = Object.assign({ 'content-length': String(o.len != null ? o.len : buf.length) }, o.headers || {});
  return {
    ok: (o.status || 200) < 400,
    status: o.status || 200,
    url: '',
    headers: { get: k => hdr[k.toLowerCase()] || null },
    body: {
      cancel: async () => {},
      getReader: () => ({
        read: async () => {
          if (i < chunks.length) return { done: false, value: new Uint8Array(chunks[i++]) };
          if (o.cut) throw new TypeError('terminated');
          return { done: true };
        },
        cancel: async () => {}
      })
    }
  };
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'iris-dl-'));

test('connection drops: a new attempt with a fresh address resumes via Range, the file is complete', async () => {
  const data = Buffer.from('0123456789abcdefghij');
  const part = path.join(tmp(), 'f.part');
  const seen = [],
    urls = [],
    retries = [];
  const r = await D.download({
    lookup,
    part,
    delay: () => 0,
    getUrl: async n => {
      urls.push(n);
      return 'https://cdn.example.com/f?n=' + n;
    },
    onRetry: x => retries.push(x.attempt),
    fetch: async (u, init) => {
      const range = init.headers.Range;
      seen.push(range || '');
      if (!range) return bytes(data, { cut: 8 });
      const from = Number(/bytes=(\d+)-/.exec(range)[1]);
      return bytes(data.subarray(from), { status: 206, headers: { 'content-range': 'bytes ' + from + '-19/20' } });
    }
  });
  assert.strictEqual(fs.readFileSync(part, 'utf8'), data.toString());
  assert.deepStrictEqual([r.got, r.total], [20, 20]);
  assert.deepStrictEqual(seen, ['', 'bytes=8-']);
  assert.deepStrictEqual(urls, [0, 1]);
  assert.deepStrictEqual(retries, [1]);
});

test('server cannot resume (200 instead of 206): from the start, nothing doubled', async () => {
  const data = Buffer.from('hello world');
  const part = path.join(tmp(), 'f.part');
  fs.writeFileSync(part, 'hello');
  await D.download({ lookup, part, delay: () => 0, getUrl: async () => 'https://cdn.example.com/f', fetch: async () => bytes(data) });
  assert.strictEqual(fs.readFileSync(part, 'utf8'), 'hello world');
});

test('no new attempt on 404 or a local address; on 503 only up to the limit', async () => {
  const part = path.join(tmp(), 'f.part');
  let n = 0;
  await assert.rejects(
    D.download({
      lookup,
      part,
      delay: () => 0,
      getUrl: async () => 'https://cdn.example.com/f',
      fetch: async () => {
        n++;
        return bytes(Buffer.alloc(0), { status: 404 });
      }
    }),
    /answered 404/
  );
  assert.strictEqual(n, 1);
  await assert.rejects(
    D.download({
      lookup: async () => ['192.168.1.5'],
      part,
      delay: () => 0,
      getUrl: async () => 'https://nas.example.com/f',
      fetch: async () => {
        n++;
        return bytes(Buffer.alloc(0));
      }
    }),
    /Local addresses/
  );
  assert.strictEqual(n, 1);
  n = 0;
  await assert.rejects(
    D.download({
      lookup,
      part,
      retries: 2,
      delay: () => 0,
      getUrl: async () => 'https://cdn.example.com/f',
      fetch: async () => {
        n++;
        return bytes(Buffer.alloc(0), { status: 503 });
      }
    }),
    /answered 503/
  );
  assert.strictEqual(n, 3);
});

test('cancel during the wait before the next attempt', async () => {
  const ac = new AbortController();
  const p = D.download({
    lookup,
    part: path.join(tmp(), 'f.part'),
    signal: ac.signal,
    delay: () => 60000,
    getUrl: async () => 'https://cdn.example.com/f',
    onRetry: () => setTimeout(() => ac.abort(), 5),
    fetch: async () => bytes(Buffer.alloc(0), { status: 503 })
  });
  await assert.rejects(p, e => e.name === 'AbortError');
});

test('disk space: the same drive is added up, the message names need and free space', () => {
  const free = () => 3 * 1073741824;
  D.ensureSpace(
    [
      { dir: 'C:\\Downloads', bytes: 1073741824 },
      { dir: 'D:\\Games', bytes: 2 * 1073741824 }
    ],
    free
  );
  assert.throws(
    () =>
      D.ensureSpace(
        [
          { dir: 'C:\\Downloads', bytes: 2 * 1073741824 },
          { dir: 'C:\\Games', bytes: 2 * 1073741824 }
        ],
        free
      ),
    /Not enough space on c: – needs 4\.0 GB, 3\.0 GB free/i
  );
});
