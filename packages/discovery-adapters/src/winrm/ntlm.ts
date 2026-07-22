import { createHash, createHmac, randomBytes } from 'crypto';

const NTLM_SIG = Buffer.from('4e544c4d53535000', 'hex'); // 'NTLMSSP\0'
const NTLM_FLAGS_TYPE1 = 0x60088215;

export function buildType1Message(domain = '', workstation = ''): string {
  const domainBuf = Buffer.from(domain.toUpperCase(), 'ascii');
  const wsBuf = Buffer.from(workstation.toUpperCase(), 'ascii');
  const buf = Buffer.alloc(32 + domainBuf.length + wsBuf.length, 0);

  NTLM_SIG.copy(buf, 0);
  buf.writeUInt32LE(1, 8);
  buf.writeUInt32LE(NTLM_FLAGS_TYPE1, 12);

  buf.writeUInt16LE(domainBuf.length, 16);
  buf.writeUInt16LE(domainBuf.length, 18);
  buf.writeUInt32LE(32, 20);

  buf.writeUInt16LE(wsBuf.length, 24);
  buf.writeUInt16LE(wsBuf.length, 26);
  buf.writeUInt32LE(32 + domainBuf.length, 28);

  domainBuf.copy(buf, 32);
  wsBuf.copy(buf, 32 + domainBuf.length);

  return 'NTLM ' + buf.toString('base64');
}

export interface Type2Challenge {
  flags: number;
  serverChallenge: Buffer;
}

export function parseType2Message(header: string): Type2Challenge {
  const buf = Buffer.from(header.replace(/^NTLM\s+/i, ''), 'base64');

  if (!buf.subarray(0, 8).equals(NTLM_SIG)) {
    throw new Error('Invalid NTLM Type 2 signature');
  }
  if (buf.readUInt32LE(8) !== 2) {
    throw new Error('Expected NTLM Type 2 message');
  }

  return {
    flags: buf.readUInt32LE(20),
    serverChallenge: buf.subarray(24, 32),
  };
}

function hmacMd5(key: Buffer, data: Buffer): Buffer {
  return createHmac('md5', key).update(data).digest();
}

export function buildType3Message(
  type2: Type2Challenge,
  username: string,
  password: string,
  domain: string,
  workstation: string,
): string {
  const userBuf = Buffer.from(username, 'utf-16le');
  const domainBuf = Buffer.from(domain, 'utf-16le');
  const wsBuf = Buffer.from(workstation, 'utf-16le');

  const ntH = createHash('md4').update(Buffer.from(password, 'utf-16le')).digest();
  const ntlmV2Key = hmacMd5(ntH, Buffer.from(username.toUpperCase() + domain.toUpperCase(), 'utf-16le'));

  const clientChallenge = randomBytes(8);
  const blob = Buffer.concat([
    Buffer.from([0x01, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]),
    Buffer.alloc(8, 0), // timestamp (zero)
    clientChallenge,
    Buffer.alloc(4, 0),
    Buffer.alloc(4, 0),
  ]);

  const ntProofStr = hmacMd5(ntlmV2Key, Buffer.concat([type2.serverChallenge, blob]));
  const ntResponse = Buffer.concat([ntProofStr, blob]);
  const lmResponse = Buffer.alloc(24, 0);
  const sessionKey = hmacMd5(hmacMd5(ntlmV2Key, ntProofStr), Buffer.alloc(0));

  const payloads = [lmResponse, ntResponse, domainBuf, userBuf, wsBuf, sessionKey];
  const totalLen = 72 + payloads.reduce((sum, p) => sum + p.length, 0);
  const msg = Buffer.alloc(totalLen, 0);

  NTLM_SIG.copy(msg, 0);
  msg.writeUInt32LE(3, 8);
  msg.writeUInt32LE(type2.flags, 60);

  const secBufOffsets = [12, 20, 28, 36, 44, 52];
  let dataOffset = 72;
  for (let i = 0; i < payloads.length; i++) {
    const p = payloads[i];
    msg.writeUInt16LE(p.length, secBufOffsets[i]);
    msg.writeUInt16LE(p.length, secBufOffsets[i] + 2);
    msg.writeUInt32LE(dataOffset, secBufOffsets[i] + 4);
    p.copy(msg, dataOffset);
    dataOffset += p.length;
  }

  return 'NTLM ' + msg.toString('base64');
}
