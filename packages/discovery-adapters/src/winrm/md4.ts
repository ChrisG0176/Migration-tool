/**
 * MD4 message digest (RFC 1320), pure TypeScript.
 *
 * Used ONLY to compute the NTLM NT hash (NTOWFv1 = MD4(UTF-16LE(password))), see ADR-006.
 * OpenSSL 3 (Node 17+, including the node:22-alpine images) no longer provides MD4 through
 * `crypto.createHash('md4')` unless the legacy provider is enabled for the whole process, which
 * ADR-006 rejects. MD4 is cryptographically broken; do not use this for anything else.
 */

const S1 = [3, 7, 11, 19];
const S2 = [3, 5, 9, 13];
const S3 = [3, 9, 11, 15];
const K2 = [0, 4, 8, 12, 1, 5, 9, 13, 2, 6, 10, 14, 3, 7, 11, 15];
const K3 = [0, 8, 4, 12, 2, 10, 6, 14, 1, 9, 5, 13, 3, 11, 7, 15];

function rotl(x: number, n: number): number {
  return ((x << n) | (x >>> (32 - n))) >>> 0;
}

/** Returns the 16-byte MD4 digest of `input`. */
export function md4(input: Uint8Array): Buffer {
  const len = input.length;
  // Message + 0x80 + zero padding to 56 mod 64 + 64-bit little-endian bit length.
  const total = ((len + 9 + 63) >>> 6) << 6;
  const msg = Buffer.alloc(total, 0);
  Buffer.from(input.buffer, input.byteOffset, input.byteLength).copy(msg, 0);
  msg[len] = 0x80;
  msg.writeUInt32LE((len * 8) >>> 0, total - 8);
  msg.writeUInt32LE(Math.floor(len / 0x20000000) >>> 0, total - 4);

  let a = 0x67452301;
  let b = 0xefcdab89;
  let c = 0x98badcfe;
  let d = 0x10325476;
  const x = new Array<number>(16);

  for (let off = 0; off < total; off += 64) {
    for (let i = 0; i < 16; i++) x[i] = msg.readUInt32LE(off + i * 4);
    const aa = a;
    const bb = b;
    const cc = c;
    const dd = d;

    // Round 1: F(x,y,z) = (x & y) | (~x & z)
    for (let i = 0; i < 16; i++) {
      const f = (b & c) | (~b & d);
      const t = rotl((a + f + x[i]) >>> 0, S1[i % 4]);
      a = d; d = c; c = b; b = t;
    }
    // Round 2: G(x,y,z) = (x & y) | (x & z) | (y & z)
    for (let i = 0; i < 16; i++) {
      const g = (b & c) | (b & d) | (c & d);
      const t = rotl((a + g + x[K2[i]] + 0x5a827999) >>> 0, S2[i % 4]);
      a = d; d = c; c = b; b = t;
    }
    // Round 3: H(x,y,z) = x ^ y ^ z
    for (let i = 0; i < 16; i++) {
      const h = b ^ c ^ d;
      const t = rotl((a + h + x[K3[i]] + 0x6ed9eba1) >>> 0, S3[i % 4]);
      a = d; d = c; c = b; b = t;
    }

    a = (a + aa) >>> 0;
    b = (b + bb) >>> 0;
    c = (c + cc) >>> 0;
    d = (d + dd) >>> 0;
  }

  const out = Buffer.alloc(16);
  out.writeUInt32LE(a, 0);
  out.writeUInt32LE(b, 4);
  out.writeUInt32LE(c, 8);
  out.writeUInt32LE(d, 12);
  return out;
}
