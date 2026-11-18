import { randomBytes } from 'crypto';
import { inspect } from 'util';
import {
  CredentialVault,
  CredentialVaultError,
  MasterKeyRing,
  credentialAad,
  parseEncryptedSecret,
  serializeEncryptedSecret,
  type EncryptedSecret,
} from '../index';

const SECRET = 'P@ssw0rd-do-not-leak-7f3a9c';
const AAD = credentialAad('cred-123', 'winrm');

const k1 = randomBytes(32).toString('base64');
const k2 = randomBytes(32).toString('base64');

function vaultV1(): CredentialVault {
  return new CredentialVault(MasterKeyRing.fromKeys('v1', { v1: k1 }));
}

/** Flip one bit of a base64url field. */
function flip(field: string, byteIndex = 0): string {
  const buf = Buffer.from(field, 'base64url');
  buf[byteIndex] = buf[byteIndex]! ^ 0x01;
  return buf.toString('base64url');
}

function captureError(fn: () => unknown): CredentialVaultError {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(CredentialVaultError);
    return e as CredentialVaultError;
  }
  throw new Error('expected function to throw');
}

function assertNoLeak(err: CredentialVaultError, ...needles: string[]): void {
  const surfaces = [
    err.message,
    String(err),
    err.stack ?? '',
    JSON.stringify(err),
    inspect(err, { depth: 10, showHidden: true }),
  ];
  for (const needle of needles) {
    for (const surface of surfaces) expect(surface).not.toContain(needle);
  }
  expect((err as Error & { cause?: unknown }).cause).toBeUndefined();
}

describe('CredentialVault — round trip', () => {
  it('encrypts and decrypts a string secret', () => {
    const vault = vaultV1();
    const record = vault.encrypt(SECRET, AAD);
    expect(record).toMatchObject({ v: 1, alg: 'AES-256-GCM', keyVersion: 'v1' });
    expect(JSON.stringify(record)).not.toContain(SECRET);
    expect(vault.decryptToString(record, AAD)).toBe(SECRET);
  });

  it('round-trips binary secrets and multi-line SSH keys', () => {
    const vault = vaultV1();
    const bin = randomBytes(300);
    expect(vault.decrypt(vault.encrypt(bin, AAD), AAD).equals(bin)).toBe(true);
    const pem = '-----BEGIN OPENSSH PRIVATE KEY-----\nabc\ndef\n-----END OPENSSH PRIVATE KEY-----\n';
    expect(vault.decryptToString(vault.encrypt(pem, AAD), AAD)).toBe(pem);
  });

  it('uses a fresh IV and data key per encryption', () => {
    const vault = vaultV1();
    const a = vault.encrypt(SECRET, AAD);
    const b = vault.encrypt(SECRET, AAD);
    expect(a.iv).not.toBe(b.iv);
    expect(a.encryptedDataKey).not.toBe(b.encryptedDataKey);
    expect(a.ciphertext).not.toBe(b.ciphertext);
  });

  it('round-trips through the compact string form', () => {
    const vault = vaultV1();
    const compact = serializeEncryptedSecret(vault.encrypt(SECRET, AAD));
    expect(compact.startsWith('pwtcv1.v1.')).toBe(true);
    expect(compact.split('.')).toHaveLength(6);
    expect(vault.decryptToString(compact, AAD)).toBe(SECRET);
    expect(parseEncryptedSecret(compact).keyVersion).toBe('v1');
  });

  it('treats AAD key order as irrelevant (canonicalised)', () => {
    const vault = vaultV1();
    const rec = vault.encrypt(SECRET, { kind: 'winrm', credentialId: 'cred-123' });
    expect(vault.decryptToString(rec, { credentialId: 'cred-123', kind: 'winrm' })).toBe(SECRET);
  });

  it('rejects empty and oversized plaintext and invalid AAD', () => {
    const vault = vaultV1();
    expect(captureError(() => vault.encrypt('', AAD)).code).toBe('INVALID_PLAINTEXT');
    expect(captureError(() => vault.encrypt(Buffer.alloc(64 * 1024 + 1, 1), AAD)).code).toBe('INVALID_PLAINTEXT');
    expect(captureError(() => vault.encrypt(42 as unknown as string, AAD)).code).toBe('INVALID_PLAINTEXT');
    expect(captureError(() => vault.encrypt(SECRET, {})).code).toBe('INVALID_AAD');
    expect(captureError(() => vault.encrypt(SECRET, { credentialId: '' })).code).toBe('INVALID_AAD');
    expect(captureError(() => vault.encrypt(SECRET, null as unknown as Record<string, string>)).code).toBe(
      'INVALID_AAD',
    );
  });
});

describe('CredentialVault — tamper detection', () => {
  const vault = vaultV1();
  const record = vault.encrypt(SECRET, AAD);

  const cases: Array<[string, (r: EncryptedSecret) => EncryptedSecret]> = [
    ['ciphertext', (r) => ({ ...r, ciphertext: flip(r.ciphertext) })],
    ['iv', (r) => ({ ...r, iv: flip(r.iv) })],
    ['authTag', (r) => ({ ...r, authTag: flip(r.authTag, 15) })],
    ['encryptedDataKey (wrapped key)', (r) => ({ ...r, encryptedDataKey: flip(r.encryptedDataKey, 20) })],
    ['encryptedDataKey (wrap iv)', (r) => ({ ...r, encryptedDataKey: flip(r.encryptedDataKey, 0) })],
    ['encryptedDataKey (wrap tag)', (r) => ({ ...r, encryptedDataKey: flip(r.encryptedDataKey, 59) })],
  ];

  it.each(cases)('fails when %s is modified', (_name, mutate) => {
    const err = captureError(() => vault.decrypt(mutate(record), AAD));
    expect(err.code).toBe('DECRYPTION_FAILED');
    assertNoLeak(err, SECRET, k1);
  });

  it('fails when the AAD context differs (ciphertext swapped to another credential)', () => {
    expect(captureError(() => vault.decrypt(record, credentialAad('cred-999', 'winrm'))).code).toBe(
      'DECRYPTION_FAILED',
    );
    expect(captureError(() => vault.decrypt(record, credentialAad('cred-123', 'ssh-password'))).code).toBe(
      'DECRYPTION_FAILED',
    );
  });

  it('fails when the keyVersion label is swapped to another ring key', () => {
    const ring = MasterKeyRing.fromKeys('v1', { v1: k1, v2: k2 });
    const v = new CredentialVault(ring);
    const rec = v.encrypt(SECRET, AAD);
    expect(captureError(() => v.decrypt({ ...rec, keyVersion: 'v2' }, AAD)).code).toBe('DECRYPTION_FAILED');
  });

  it('rejects malformed records without echoing their content', () => {
    expect(captureError(() => vault.decrypt({ ...record, iv: 'AAAA' }, AAD)).code).toBe('MALFORMED_CIPHERTEXT');
    expect(captureError(() => vault.decrypt({ ...record, ciphertext: '' }, AAD)).code).toBe('MALFORMED_CIPHERTEXT');
    expect(captureError(() => vault.decrypt({ ...record, authTag: '!!' }, AAD)).code).toBe('MALFORMED_CIPHERTEXT');
    expect(captureError(() => vault.decrypt({ ...record, keyVersion: 'a.b' }, AAD)).code).toBe(
      'MALFORMED_CIPHERTEXT',
    );
    expect(captureError(() => vault.decrypt({ ...record, v: 2 } as unknown as EncryptedSecret, AAD)).code).toBe(
      'UNSUPPORTED_FORMAT',
    );
    expect(
      captureError(() => vault.decrypt({ ...record, alg: 'AES-128-CBC' } as unknown as EncryptedSecret, AAD)).code,
    ).toBe('UNSUPPORTED_FORMAT');
    expect(captureError(() => vault.decrypt(null as unknown as EncryptedSecret, AAD)).code).toBe(
      'MALFORMED_CIPHERTEXT',
    );
    expect(captureError(() => parseEncryptedSecret('pwtcv0.v1.a.b.c.d')).code).toBe('UNSUPPORTED_FORMAT');
    expect(captureError(() => parseEncryptedSecret('pwtcv1.v1.a.b')).code).toBe('MALFORMED_CIPHERTEXT');
    expect(captureError(() => parseEncryptedSecret(5 as unknown as string)).code).toBe('MALFORMED_CIPHERTEXT');
  });
});

describe('CredentialVault — wrong key', () => {
  it('fails to decrypt with a different master key under the same id', () => {
    const rec = vaultV1().encrypt(SECRET, AAD);
    const other = new CredentialVault(MasterKeyRing.fromKeys('v1', { v1: k2 }));
    const err = captureError(() => other.decrypt(rec, AAD));
    expect(err.code).toBe('DECRYPTION_FAILED');
    assertNoLeak(err, SECRET, k1, k2);
  });

  it('reports an unknown key version when the ring lacks the record key', () => {
    const rec = vaultV1().encrypt(SECRET, AAD);
    const other = new CredentialVault(MasterKeyRing.fromKeys('v2', { v2: k2 }));
    const err = captureError(() => other.decrypt(rec, AAD));
    expect(err.code).toBe('UNKNOWN_KEY_VERSION');
    assertNoLeak(err, SECRET, k1, k2);
  });
});

describe('CredentialVault — rotation', () => {
  it('encrypts with v1, decrypts with ring v1+v2, re-encrypts to v2', () => {
    const v1Vault = new CredentialVault(MasterKeyRing.fromEnv({ PWT_MS_CREDENTIAL_MASTER_KEY: k1 }));
    const old = v1Vault.encrypt(SECRET, AAD);
    expect(old.keyVersion).toBe('v1');

    const rotated = CredentialVault.fromEnv({
      PWT_MS_CREDENTIAL_MASTER_KEY: k2,
      PWT_MS_CREDENTIAL_MASTER_KEY_ID: 'v2',
      PWT_MS_CREDENTIAL_MASTER_KEYS: `v1:${k1}`,
    });
    expect(rotated.activeKeyVersion).toBe('v2');
    expect(rotated.needsReEncryption(old)).toBe(true);
    expect(rotated.decryptToString(old, AAD)).toBe(SECRET);

    const fresh = rotated.reEncrypt(serializeEncryptedSecret(old), AAD);
    expect(fresh.keyVersion).toBe('v2');
    expect(rotated.needsReEncryption(fresh)).toBe(false);
    expect(rotated.needsReEncryption(serializeEncryptedSecret(fresh))).toBe(false);
    expect(rotated.decryptToString(fresh, AAD)).toBe(SECRET);

    // Once v1 is retired from the ring, only re-encrypted records stay readable.
    const v2Only = CredentialVault.fromEnv({ PWT_MS_CREDENTIAL_MASTER_KEY: k2, PWT_MS_CREDENTIAL_MASTER_KEY_ID: 'v2' });
    expect(v2Only.decryptToString(fresh, AAD)).toBe(SECRET);
    expect(captureError(() => v2Only.decrypt(old, AAD)).code).toBe('UNKNOWN_KEY_VERSION');
  });

  it('accepts the active key repeated in the ring list but rejects conflicting duplicates', () => {
    expect(() =>
      MasterKeyRing.fromEnv({ PWT_MS_CREDENTIAL_MASTER_KEY: k1, PWT_MS_CREDENTIAL_MASTER_KEYS: `v1:${k1}, v0:${k2}` }),
    ).not.toThrow();
    const err = captureError(() =>
      MasterKeyRing.fromEnv({ PWT_MS_CREDENTIAL_MASTER_KEY: k1, PWT_MS_CREDENTIAL_MASTER_KEYS: `v1:${k2}` }),
    );
    expect(err.code).toBe('DUPLICATE_KEY_ID');
    assertNoLeak(err, k1, k2);
  });
});

describe('MasterKeyRing — configuration validation', () => {
  it('requires PWT_MS_CREDENTIAL_MASTER_KEY with a clear message', () => {
    const err = captureError(() => CredentialVault.fromEnv({}));
    expect(err.code).toBe('MISSING_MASTER_KEY');
    expect(err.message).toContain('PWT_MS_CREDENTIAL_MASTER_KEY');
    expect(err.message).toContain('openssl rand -base64 32');
    expect(captureError(() => CredentialVault.fromEnv({ PWT_MS_CREDENTIAL_MASTER_KEY: '  ' })).code).toBe(
      'MISSING_MASTER_KEY',
    );
  });

  it.each([
    ['16 bytes', randomBytes(16).toString('base64')],
    ['31 bytes', randomBytes(31).toString('base64')],
    ['33 bytes', randomBytes(33).toString('base64')],
    ['64 bytes', randomBytes(64).toString('base64')],
  ])('rejects a key of %s without echoing it', (_label, badKey) => {
    const err = captureError(() => CredentialVault.fromEnv({ PWT_MS_CREDENTIAL_MASTER_KEY: badKey }));
    expect(err.code).toBe('INVALID_MASTER_KEY');
    expect(err.message).toContain('exactly 32 bytes');
    assertNoLeak(err, badKey);
  });

  it('rejects non-base64 and degenerate keys', () => {
    const notB64 = 'this is not base64 at all!!';
    const err = captureError(() => CredentialVault.fromEnv({ PWT_MS_CREDENTIAL_MASTER_KEY: notB64 }));
    expect(err.code).toBe('INVALID_MASTER_KEY');
    assertNoLeak(err, notB64);
    expect(
      captureError(() => CredentialVault.fromEnv({ PWT_MS_CREDENTIAL_MASTER_KEY: Buffer.alloc(32).toString('base64') }))
        .code,
    ).toBe('INVALID_MASTER_KEY');
    expect(captureError(() => MasterKeyRing.fromKeys('v1', { v1: Buffer.alloc(16, 7) })).code).toBe(
      'INVALID_MASTER_KEY',
    );
    expect(captureError(() => MasterKeyRing.fromKeys('v1', { v1: '' })).code).toBe('MISSING_MASTER_KEY');
  });

  it('validates key ids and ring entries', () => {
    expect(
      captureError(() =>
        CredentialVault.fromEnv({ PWT_MS_CREDENTIAL_MASTER_KEY: k1, PWT_MS_CREDENTIAL_MASTER_KEY_ID: 'v1.0' }),
      ).code,
    ).toBe('INVALID_KEY_ID');
    const noSep = captureError(() =>
      CredentialVault.fromEnv({ PWT_MS_CREDENTIAL_MASTER_KEY: k1, PWT_MS_CREDENTIAL_MASTER_KEYS: k2 }),
    );
    expect(noSep.code).toBe('INVALID_KEY_ID');
    assertNoLeak(noSep, k2);
    expect(captureError(() => MasterKeyRing.fromKeys('v3', { v1: k1 })).code).toBe('UNKNOWN_KEY_VERSION');
    expect(captureError(() => MasterKeyRing.fromKeys('bad id', { v1: k1 })).code).toBe('INVALID_KEY_ID');
  });

  it('accepts a Buffer key and lists ids', () => {
    const ring = MasterKeyRing.fromKeys('a', { a: randomBytes(32), b: k2 });
    expect(ring.has('a')).toBe(true);
    expect(ring.has('zzz')).toBe(false);
    expect(ring.keyIds().sort()).toEqual(['a', 'b']);
  });
});

describe('No secret material in serialisation', () => {
  it('vault and ring never expose key material via JSON or inspect', () => {
    const ring = MasterKeyRing.fromKeys('v1', { v1: k1, v2: k2 });
    const vault = new CredentialVault(ring);
    const keyHex1 = Buffer.from(k1, 'base64').toString('hex');
    for (const surface of [
      JSON.stringify(vault),
      JSON.stringify(ring),
      inspect(vault, { depth: 10, showHidden: true }),
      inspect(ring, { depth: 10, showHidden: true }),
      String(vault),
      JSON.stringify(Object.assign({}, vault)),
    ]) {
      expect(surface).not.toContain(k1);
      expect(surface).not.toContain(k2);
      expect(surface).not.toContain(keyHex1);
    }
    expect(JSON.parse(JSON.stringify(vault))).toEqual({ activeKeyVersion: 'v1', keyVersions: ['v1', 'v2'] });
  });

  it('CredentialVaultError serialises only name, code and message', () => {
    const err = new CredentialVaultError('DECRYPTION_FAILED', 'x');
    expect(JSON.parse(JSON.stringify(err))).toEqual({ name: 'CredentialVaultError', code: 'DECRYPTION_FAILED', message: 'x' });
    expect(String(err)).toBe('CredentialVaultError [DECRYPTION_FAILED]: x');
  });
});
