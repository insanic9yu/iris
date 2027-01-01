// pb.js: protobuf kit for the Steam remote control (ClientComm)
const test = require('node:test');
const assert = require('node:assert');
const { pbVarint, pbParse } = require('../main/modules/steam-online/pb');

test('pbVarint encodes field number and value (known bytes)', () => {
  assert.strictEqual(pbVarint(1, 730).toString('hex'), '08da05'); // field 1, 730 = 0xDA 0x05
  assert.strictEqual(pbVarint(2, 0).toString('hex'), '1000'); // value 0 is written explicitly
  assert.strictEqual(pbVarint(3, 1).toString('hex'), '1801');
});

test('pbVarint handles 64-bit values (client_instanceid)', () => {
  const big = 18446744073709551615n; // 2^64 − 1
  const buf = pbVarint(2, big);
  assert.strictEqual(buf.length, 11); // 1 byte key + 10 bytes value
  assert.strictEqual(pbParse(buf)[0].v, big);
});

test('pbParse reads several fields and stays exact on a round trip', () => {
  const msg = Buffer.concat([pbVarint(1, 730), pbVarint(2, 12345678901234n), pbVarint(3, 0)]);
  assert.deepStrictEqual(
    pbParse(msg).map(x => [x.f, x.v]),
    [
      [1, 730n],
      [2, 12345678901234n],
      [3, 0n]
    ]
  );
});

test('pbParse reads text fields (length-delimited) and nested messages', () => {
  const inner = Buffer.concat([pbVarint(1, 42), Buffer.from([0x1a, 3, 0x61, 0x62, 0x63])]); // field 1 = 42, field 3 = "abc"
  const outer = Buffer.concat([Buffer.from([0x0a, inner.length]), inner]); // field 1 = nested
  const top = pbParse(outer);
  assert.strictEqual(top.length, 1);
  const fields = pbParse(top[0].b);
  assert.strictEqual(fields.find(x => x.f === 1).v, 42n);
  assert.strictEqual(fields.find(x => x.f === 3).b.toString('utf8'), 'abc');
});

test('pbParse does not abort on garbage: truncated and unknown data give what was readable', () => {
  assert.deepStrictEqual(pbParse(Buffer.alloc(0)), []);
  const cut = Buffer.concat([pbVarint(1, 5), Buffer.from([0x12, 50, 1, 2])]); // length 50, but only 2 bytes there
  assert.doesNotThrow(() => pbParse(cut));
  assert.strictEqual(pbParse(cut)[0].v, 5n);
  assert.doesNotThrow(() => pbParse(Buffer.from([0x0b, 1, 2, 3]))); // unknown type (3) -> end
});
