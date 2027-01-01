// Minimal protobuf kit for the Steam messages steam-user does not know (ClientComm, see steam.js).
// Encodes number fields (varint) and reads any message into a flat field list.
// A number field: field number + value (also 64 bit, hence BigInt).
const pbVarint = (field, v) => {
  const out = [];
  let n = (BigInt(field) << 3n) | 0n;
  const w = x => {
    while (x > 0x7fn) {
      out.push(Number(x & 0x7fn) | 0x80);
      x >>= 7n;
    }
    out.push(Number(x));
  };
  w(n);
  w(BigInt(v));
  return Buffer.from(out);
};
function pbParse(buf) {
  const out = [];
  let i = 0;
  const rv = () => {
    let r = 0n,
      s = 0n;
    while (i < buf.length) {
      const b = buf[i++];
      r |= BigInt(b & 0x7f) << s;
      if (!(b & 0x80)) break;
      s += 7n;
    }
    return r;
  };
  try {
    while (i < buf.length) {
      const key = Number(rv()),
        f = key >> 3,
        w = key & 7;
      if (w === 0) out.push({ f, v: rv() });
      else if (w === 2) {
        const l = Number(rv());
        out.push({ f, b: buf.subarray(i, i + l) });
        i += l;
      } else if (w === 1) {
        out.push({ f, v: buf.readBigUInt64LE(i) });
        i += 8;
      } else if (w === 5) {
        out.push({ f, v: BigInt(buf.readUInt32LE(i)) });
        i += 4;
      } else break;
    }
  } catch (e) {}
  return out;
}

module.exports = { pbVarint, pbParse };
