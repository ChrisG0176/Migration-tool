/**
 * M1-01 / ADR-006: pure-TypeScript MD4 for the NTLM NT hash, verified against the RFC 1320
 * test suite and the [MS-NLMP] 4.2.2 / 4.2.4 known-answer values. No OpenSSL MD4 is used.
 */
import { md4 } from '../../src/winrm/md4';
import {
  buildType1Message,
  buildType3Message,
  computeNtlmV2Response,
  fileTimeNow,
  findAvTimestamp,
  ntHash,
  ntowfV2,
  parseType2Message,
  splitNtlmUser,
  NTLM_FLAGS_TYPE1,
} from '../../src/winrm/ntlm';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const cryptoModule = require('crypto') as typeof import('crypto');

const hex = (b: Buffer) => b.toString('hex');
const utf16 = (s: string) => Buffer.from(s, 'utf16le');

describe('MD4 (RFC 1320 appendix A.5 test suite)', () => {
  it.each([
    ['', '31d6cfe0d16ae931b73c59d7e0c089c0'],
    ['a', 'bde52cb31de33e46245e05fbdbd6fb24'],
    ['abc', 'a448017aaf21d8525fc10ae87aa6729d'],
    ['message digest', 'd9130a8164549fe818874806e1c7014b'],
    ['abcdefghijklmnopqrstuvwxyz', 'd79e1c308aa5bbcdeea8ed63df412da9'],
    ['ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789', '043f8582f241db351ce627e153e7f0e4'],
    ['12345678901234567890123456789012345678901234567890123456789012345678901234567890', 'e33b4ddc9c38f2199c3e7b164fcc0536'],
  ])('MD4(%j) = %s', (input, digest) => {
    expect(hex(md4(Buffer.from(input, 'ascii')))).toBe(digest);
  });

  it('handles every padding boundary around one 64-byte block without throwing and is deterministic', () => {
    for (let n = 50; n <= 130; n++) {
      const data = Buffer.alloc(n, 0x61);
      const d = md4(data);
      expect(d).toHaveLength(16);
      expect(md4(Buffer.from(data))).toEqual(d);
    }
  });

  it('accepts a Uint8Array view with a non-zero byteOffset', () => {
    const backing = Buffer.from('xxabcxx', 'ascii');
    const view = new Uint8Array(backing.buffer, backing.byteOffset + 2, 3);
    expect(hex(md4(view))).toBe('a448017aaf21d8525fc10ae87aa6729d');
  });

  it('matches OpenSSL MD4 on random inputs when the runtime still has it (cross-check; OpenSSL 3 usually does not)', () => {
    let openssl: ((b: Buffer) => string) | undefined;
    try {
      cryptoModule.createHash('md4');
      openssl = (b) => cryptoModule.createHash('md4').update(b).digest('hex');
    } catch (e) {
      expect(String((e as Error).message)).toMatch(/unsupported|not supported|digital envelope/i);
    }
    if (!openssl) return; // Node 17+/OpenSSL 3 without the legacy provider: nothing to compare against.
    for (let i = 0; i < 200; i++) {
      const b = cryptoModule.randomBytes(i * 7);
      expect(hex(md4(b))).toBe(openssl(b));
    }
  });
});

describe('NTLM NT hash and NTLMv2 ([MS-NLMP] 4.2.2 / 4.2.4 known answers)', () => {
  // [MS-NLMP] 4.2.1 common values
  const USER = 'User';
  const DOMAIN = 'Domain';
  const PASSWORD = 'Password';
  const SERVER_CHALLENGE = Buffer.from('0123456789abcdef', 'hex');
  const CLIENT_CHALLENGE = Buffer.from('aaaaaaaaaaaaaaaa', 'hex');
  const TIME = Buffer.alloc(8, 0);
  // AV pairs: MsvAvNbDomainName "Domain", MsvAvNbComputerName "Server", MsvAvEOL
  const TARGET_INFO = Buffer.concat([
    Buffer.from([0x02, 0x00, 0x0c, 0x00]), utf16('Domain'),
    Buffer.from([0x01, 0x00, 0x0c, 0x00]), utf16('Server'),
    Buffer.from([0x00, 0x00, 0x00, 0x00]),
  ]);

  it('NTOWFv1("Password") = a4f49c406510bdcab6824ee7c30fd852 (4.2.2.1.2)', () => {
    expect(hex(ntHash(PASSWORD))).toBe('a4f49c406510bdcab6824ee7c30fd852');
  });

  it('NTOWFv2("Password","User","Domain") = 0c868a403bfd7a93a3001ef22ef02e3f (4.2.4.1.1)', () => {
    expect(hex(ntowfV2(PASSWORD, USER, DOMAIN))).toBe('0c868a403bfd7a93a3001ef22ef02e3f');
  });

  it('NTLMv2 NTProofStr, session base key and LMv2 response match 4.2.4.2', () => {
    const r = computeNtlmV2Response({
      password: PASSWORD, user: USER, domain: DOMAIN,
      serverChallenge: SERVER_CHALLENGE, clientChallenge: CLIENT_CHALLENGE, timestamp: TIME, targetInfo: TARGET_INFO,
    });
    expect(hex(r.ntProofStr)).toBe('68cd0ab851e51c96aabc927bebef6a1c');
    expect(hex(r.sessionBaseKey)).toBe('8de40ccadbc14a82f15cb0ad0de95ca3');
    expect(hex(r.lmChallengeResponse)).toBe('86c35097ac9cec102554764a57cccc19aaaaaaaaaaaaaaaa');
    // temp = 0101 000000000000 | time | client challenge | 00000000 | target info | 00000000
    expect(hex(r.ntChallengeResponse.subarray(16))).toBe(
      '0101000000000000' + '0000000000000000' + 'aaaaaaaaaaaaaaaa' + '00000000' + hex(TARGET_INFO) + '00000000',
    );
  });

  function type2(targetInfo: Buffer, flags = 0x628a8215): string {
    const buf = Buffer.alloc(48 + targetInfo.length, 0);
    Buffer.from('4e544c4d53535000', 'hex').copy(buf, 0);
    buf.writeUInt32LE(2, 8);
    buf.writeUInt32LE(flags >>> 0, 20);
    SERVER_CHALLENGE.copy(buf, 24);
    buf.writeUInt16LE(targetInfo.length, 40);
    buf.writeUInt16LE(targetInfo.length, 42);
    buf.writeUInt32LE(48, 44);
    targetInfo.copy(buf, 48);
    return 'NTLM ' + buf.toString('base64');
  }

  function readField(msg: Buffer, off: number): Buffer {
    const len = msg.readUInt16LE(off);
    const at = msg.readUInt32LE(off + 4);
    return msg.subarray(at, at + len);
  }

  it('parses the Type 2 challenge including TargetInfo', () => {
    const t2 = parseType2Message(type2(TARGET_INFO));
    expect(t2.serverChallenge).toEqual(SERVER_CHALLENGE);
    expect(t2.targetInfo).toEqual(TARGET_INFO);
    expect(findAvTimestamp(t2.targetInfo)).toBeUndefined();
    expect(() => parseType2Message('NTLM ' + Buffer.from('garbage-garbage-garbage-garbage!').toString('base64'))).toThrow(/signature/);
  });

  it('builds a Type 3 message whose NT response verifies with the 4.2.4 values', () => {
    const t2 = parseType2Message(type2(TARGET_INFO));
    const msg = Buffer.from(
      buildType3Message(t2, USER, PASSWORD, DOMAIN, 'COMPUTER', { clientChallenge: CLIENT_CHALLENGE, timestamp: TIME }).slice(5),
      'base64',
    );
    expect(msg.subarray(0, 8).toString('latin1')).toBe('NTLMSSP\0');
    expect(msg.readUInt32LE(8)).toBe(3);
    expect(hex(readField(msg, 20).subarray(0, 16))).toBe('68cd0ab851e51c96aabc927bebef6a1c');
    expect(hex(readField(msg, 12))).toBe('86c35097ac9cec102554764a57cccc19aaaaaaaaaaaaaaaa');
    expect(readField(msg, 28).toString('utf16le')).toBe('Domain');
    expect(readField(msg, 36).toString('utf16le')).toBe('User');
    expect(readField(msg, 44).toString('utf16le')).toBe('COMPUTER');
    expect(readField(msg, 52)).toHaveLength(0); // no KEY_EXCH → empty EncryptedRandomSessionKey
    const flags = msg.readUInt32LE(60);
    expect(flags & 0x40000000).toBe(0); // KEY_EXCH cleared
    expect(flags & 0x00000020).toBe(0); // SEAL cleared
  });

  it('uses the server MsvAvTimestamp and sends a zero LM response when the challenge carries one', () => {
    const ts = fileTimeNow(Date.UTC(2026, 10, 18, 12, 0, 0));
    const ti = Buffer.concat([Buffer.from([0x07, 0x00, 0x08, 0x00]), ts, Buffer.from([0, 0, 0, 0])]);
    const t2 = parseType2Message(type2(ti));
    expect(findAvTimestamp(t2.targetInfo)).toEqual(ts);
    const msg = Buffer.from(buildType3Message(t2, USER, PASSWORD, DOMAIN, '', { clientChallenge: CLIENT_CHALLENGE }).slice(5), 'base64');
    expect(readField(msg, 12)).toEqual(Buffer.alloc(24, 0));
    const nt = readField(msg, 20);
    expect(nt.subarray(16 + 8, 16 + 16)).toEqual(ts); // blob time = server time
    const expected = computeNtlmV2Response({
      password: PASSWORD, user: USER, domain: DOMAIN, serverChallenge: SERVER_CHALLENGE,
      clientChallenge: CLIENT_CHALLENGE, timestamp: ts, targetInfo: ti,
    });
    expect(nt.subarray(0, 16)).toEqual(expected.ntProofStr);
  });

  it('FILETIME conversion: Unix epoch = 116444736000000000 ticks', () => {
    expect(fileTimeNow(0).readBigUInt64LE()).toBe(116444736000000000n);
  });

  it('never calls OpenSSL MD4 (createHash("md4"))', () => {
    const spy = jest.spyOn(cryptoModule, 'createHash');
    buildType3Message(parseType2Message(type2(TARGET_INFO)), USER, PASSWORD, DOMAIN, '');
    expect(spy.mock.calls.filter((c) => String(c[0]).toLowerCase() === 'md4')).toEqual([]);
    spy.mockRestore();
  });

  it('Type 1 requests NTLM + extended session security, without KEY_EXCH/SEAL', () => {
    const msg = Buffer.from(buildType1Message().slice(5), 'base64');
    expect(msg.readUInt32LE(12)).toBe(NTLM_FLAGS_TYPE1 >>> 0);
    expect(NTLM_FLAGS_TYPE1 & 0x40000000).toBe(0);
    expect(NTLM_FLAGS_TYPE1 & 0x00080000).toBe(0x00080000);
  });

  it.each([
    ['svc', 'LAB', { user: 'svc', domain: 'LAB' }],
    ['LAB\\svc', undefined, { user: 'svc', domain: 'LAB' }],
    ['LAB\\svc', 'OTHER', { user: 'svc', domain: 'OTHER' }],
    ['svc@lab.example', undefined, { user: 'svc@lab.example', domain: '' }],
    ['svc', undefined, { user: 'svc', domain: '' }],
  ])('splitNtlmUser(%j, %j)', (u, d, expected) => {
    expect(splitNtlmUser(u, d)).toEqual(expected);
  });
});
