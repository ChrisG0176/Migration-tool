/**
 * NTLMv2 authentication messages ([MS-NLMP]) for the WinRM client.
 *
 * - The NT hash uses the pure-TypeScript MD4 in ./md4 (OpenSSL 3 has no MD4, ADR-006).
 * - HMAC-MD5 still comes from node:crypto (MD5 is available in OpenSSL 3's default provider).
 * - Only NTLMv2 is produced. Key exchange, signing and sealing are not negotiated: this client is
 *   meant for WinRM over HTTPS, where TLS protects the payload. Plain-HTTP WinRM with
 *   `AllowUnencrypted=false` (the Windows default) would need NTLM sealing, which is not implemented.
 */
import { createHmac, randomBytes } from 'crypto';
import { md4 } from './md4';

const NTLM_SIG = Buffer.from('4e544c4d53535000', 'hex'); // 'NTLMSSP\0'

export const NTLMSSP_NEGOTIATE_UNICODE = 0x00000001;
export const NTLMSSP_REQUEST_TARGET = 0x00000004;
export const NTLMSSP_NEGOTIATE_NTLM = 0x00000200;
export const NTLMSSP_NEGOTIATE_ALWAYS_SIGN = 0x00008000;
export const NTLMSSP_NEGOTIATE_EXTENDED_SESSIONSECURITY = 0x00080000;
export const NTLMSSP_NEGOTIATE_TARGET_INFO = 0x00800000;
export const NTLMSSP_NEGOTIATE_128 = 0x20000000;

/** Flags sent in the Type 1 message (no KEY_EXCH / SIGN / SEAL, see the module comment). */
export const NTLM_FLAGS_TYPE1 =
  NTLMSSP_NEGOTIATE_UNICODE |
  NTLMSSP_REQUEST_TARGET |
  NTLMSSP_NEGOTIATE_NTLM |
  NTLMSSP_NEGOTIATE_ALWAYS_SIGN |
  NTLMSSP_NEGOTIATE_EXTENDED_SESSIONSECURITY |
  NTLMSSP_NEGOTIATE_128;

/** AV pair id of MsvAvTimestamp in the Type 2 TargetInfo ([MS-NLMP] 2.2.2.1). */
const MSV_AV_EOL = 0x0000;
const MSV_AV_TIMESTAMP = 0x0007;

export function buildType1Message(domain = '', workstation = ''): string {
  const domainBuf = Buffer.from(domain.toUpperCase(), 'ascii');
  const wsBuf = Buffer.from(workstation.toUpperCase(), 'ascii');
  const buf = Buffer.alloc(32 + domainBuf.length + wsBuf.length, 0);

  NTLM_SIG.copy(buf, 0);
  buf.writeUInt32LE(1, 8);
  buf.writeUInt32LE(NTLM_FLAGS_TYPE1 >>> 0, 12);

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
  /** Raw TargetInfo AV pairs (empty when the server sent none). Echoed in the NTLMv2 blob. */
  targetInfo: Buffer;
}

export function parseType2Message(header: string): Type2Challenge {
  // Windows WinRM answers in the SPNEGO scheme ('Negotiate <raw NTLMSSP>'); accept both prefixes.
  const buf = Buffer.from(header.replace(/^(NTLM|Negotiate)\s+/i, ''), 'base64');

  if (buf.length < 32 || !buf.subarray(0, 8).equals(NTLM_SIG)) {
    throw new Error('Invalid NTLM Type 2 signature');
  }
  if (buf.readUInt32LE(8) !== 2) {
    throw new Error('Expected NTLM Type 2 message');
  }

  let targetInfo: Buffer = Buffer.alloc(0);
  if (buf.length >= 48) {
    const len = buf.readUInt16LE(40);
    const off = buf.readUInt32LE(44);
    if (len > 0 && off + len <= buf.length) targetInfo = Buffer.from(buf.subarray(off, off + len));
  }

  return {
    flags: buf.readUInt32LE(20),
    serverChallenge: Buffer.from(buf.subarray(24, 32)),
    targetInfo,
  };
}

/** Returns the MsvAvTimestamp value (8 bytes, FILETIME LE) from TargetInfo, if present. */
export function findAvTimestamp(targetInfo: Buffer): Buffer | undefined {
  let off = 0;
  while (off + 4 <= targetInfo.length) {
    const id = targetInfo.readUInt16LE(off);
    const len = targetInfo.readUInt16LE(off + 2);
    if (id === MSV_AV_EOL) return undefined;
    if (id === MSV_AV_TIMESTAMP && len === 8 && off + 12 <= targetInfo.length) {
      return Buffer.from(targetInfo.subarray(off + 4, off + 12));
    }
    off += 4 + len;
  }
  return undefined;
}

/** Current time as a Windows FILETIME (100 ns ticks since 1601-01-01), little-endian. */
export function fileTimeNow(nowMs: number = Date.now()): Buffer {
  const ticks = (BigInt(nowMs) + 11644473600000n) * 10000n;
  const out = Buffer.alloc(8);
  out.writeBigUInt64LE(ticks);
  return out;
}

function hmacMd5(key: Buffer, data: Buffer): Buffer {
  return createHmac('md5', key).update(data).digest();
}

/** NTOWFv1 = MD4(UNICODE(password)) — the NT hash ([MS-NLMP] 3.3.1). */
export function ntHash(password: string): Buffer {
  return md4(Buffer.from(password, 'utf16le'));
}

/** NTOWFv2 = HMAC_MD5(NTOWFv1, UNICODE(Uppercase(user) + domain)) ([MS-NLMP] 3.3.2). */
export function ntowfV2(password: string, user: string, domain: string): Buffer {
  return hmacMd5(ntHash(password), Buffer.from(user.toUpperCase() + domain, 'utf16le'));
}

export interface NtlmV2ResponseInput {
  password: string;
  user: string;
  domain: string;
  serverChallenge: Buffer;
  clientChallenge: Buffer;
  /** 8-byte FILETIME. */
  timestamp: Buffer;
  /** Server TargetInfo AV pairs (including MsvAvEOL). */
  targetInfo: Buffer;
}

export interface NtlmV2Response {
  ntProofStr: Buffer;
  /** NTProofStr + temp blob: the NtChallengeResponse field of the Type 3 message. */
  ntChallengeResponse: Buffer;
  lmChallengeResponse: Buffer;
  sessionBaseKey: Buffer;
}

/** ComputeResponse for NTLMv2 ([MS-NLMP] 3.3.2). */
export function computeNtlmV2Response(input: NtlmV2ResponseInput): NtlmV2Response {
  const key = ntowfV2(input.password, input.user, input.domain);
  const temp = Buffer.concat([
    Buffer.from([0x01, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]), // RespType, HiRespType, Reserved1/2
    input.timestamp,
    input.clientChallenge,
    Buffer.alloc(4, 0),
    input.targetInfo,
    Buffer.alloc(4, 0),
  ]);
  const ntProofStr = hmacMd5(key, Buffer.concat([input.serverChallenge, temp]));
  const lmProof = hmacMd5(key, Buffer.concat([input.serverChallenge, input.clientChallenge]));
  return {
    ntProofStr,
    ntChallengeResponse: Buffer.concat([ntProofStr, temp]),
    lmChallengeResponse: Buffer.concat([lmProof, input.clientChallenge]),
    sessionBaseKey: hmacMd5(key, ntProofStr),
  };
}

export interface Type3Options {
  /** Override for tests (default: 8 random bytes). */
  clientChallenge?: Buffer;
  /** Override for tests (default: server MsvAvTimestamp, else the current time). */
  timestamp?: Buffer;
}

export function buildType3Message(
  type2: Type2Challenge,
  username: string,
  password: string,
  domain: string,
  workstation: string,
  opts: Type3Options = {},
): string {
  const userBuf = Buffer.from(username, 'utf16le');
  const domainBuf = Buffer.from(domain, 'utf16le');
  const wsBuf = Buffer.from(workstation, 'utf16le');

  const serverTimestamp = findAvTimestamp(type2.targetInfo);
  const response = computeNtlmV2Response({
    password,
    user: username,
    domain,
    serverChallenge: type2.serverChallenge,
    clientChallenge: opts.clientChallenge ?? randomBytes(8),
    timestamp: opts.timestamp ?? serverTimestamp ?? fileTimeNow(),
    targetInfo: type2.targetInfo,
  });

  // When the server sends MsvAvTimestamp the client must not send an LMv2 response ([MS-NLMP] 3.1.5.1.2).
  const lmResponse = serverTimestamp ? Buffer.alloc(24, 0) : response.lmChallengeResponse;
  const sessionKey = Buffer.alloc(0); // no NTLMSSP_NEGOTIATE_KEY_EXCH

  // Echo the negotiated flags minus anything we do not implement.
  const flags = (type2.flags & ~(0x40000000 /* KEY_EXCH */ | 0x00000010 /* SIGN */ | 0x00000020 /* SEAL */)) >>> 0;

  const payloads = [lmResponse, response.ntChallengeResponse, domainBuf, userBuf, wsBuf, sessionKey];
  const headerLen = 72; // 64-byte fixed header + 8-byte Version (zero), no MIC
  const totalLen = headerLen + payloads.reduce((sum, p) => sum + p.length, 0);
  const msg = Buffer.alloc(totalLen, 0);

  NTLM_SIG.copy(msg, 0);
  msg.writeUInt32LE(3, 8);

  const secBufOffsets = [12, 20, 28, 36, 44, 52];
  let dataOffset = headerLen;
  for (let i = 0; i < payloads.length; i++) {
    const p = payloads[i];
    msg.writeUInt16LE(p.length, secBufOffsets[i]);
    msg.writeUInt16LE(p.length, secBufOffsets[i] + 2);
    msg.writeUInt32LE(dataOffset, secBufOffsets[i] + 4);
    p.copy(msg, dataOffset);
    dataOffset += p.length;
  }
  msg.writeUInt32LE(flags, 60);

  return 'NTLM ' + msg.toString('base64');
}

/**
 * Splits `DOMAIN\user` when no explicit domain is given. A UPN (`user@domain.tld`) is passed
 * through unchanged with an empty domain, which is how Windows clients send it.
 */
export function splitNtlmUser(username: string, domain: string | undefined): { user: string; domain: string } {
  if (domain) return { user: username.replace(/^.*\\/, ''), domain };
  const bs = username.indexOf('\\');
  if (bs > 0) return { domain: username.slice(0, bs), user: username.slice(bs + 1) };
  return { user: username, domain: '' };
}
