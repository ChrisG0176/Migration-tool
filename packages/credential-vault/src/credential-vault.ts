import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';
import { inspect } from 'util';
import { CredentialVaultError } from './errors';
import { MasterKeyRing, getMasterKey } from './key-ring';

export const CIPHER_ALGORITHM = 'AES-256-GCM' as const;
export const CIPHERTEXT_FORMAT_VERSION = 1 as const;
/** Prefix of the compact string form; the trailing digit is the format version. */
export const COMPACT_PREFIX = 'pwtcv1';

const NODE_CIPHER = 'aes-256-gcm';
const IV_BYTES = 12;
const TAG_BYTES = 16;
const DATA_KEY_BYTES = 32;
/** encryptedDataKey = wrapIv(12) || wrappedKey(32) || wrapTag(16) */
const ENCRYPTED_DATA_KEY_BYTES = IV_BYTES + DATA_KEY_BYTES + TAG_BYTES;
/** Upper bound for one secret (passwords, SSH private keys). */
export const MAX_PLAINTEXT_BYTES = 64 * 1024;

const KEY_ID_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]*$/;

/**
 * Serialisable envelope-encrypted secret. All binary fields are base64url.
 * Nothing in the record is secret; it is safe to store in a DB row as JSON or as
 * the compact string produced by {@link serializeEncryptedSecret}.
 */
export interface EncryptedSecret {
  v: typeof CIPHERTEXT_FORMAT_VERSION;
  alg: typeof CIPHER_ALGORITHM;
  /** Master key id that wrapped the data key. Persist it separately to find records needing rotation. */
  keyVersion: string;
  /** 12-byte GCM nonce for the payload. */
  iv: string;
  /** 16-byte GCM tag for the payload. */
  authTag: string;
  /** Per-secret data key wrapped with the master key (AES-256-GCM): wrapIv || wrappedKey || wrapTag. */
  encryptedDataKey: string;
  ciphertext: string;
}

/**
 * Additional authenticated data. It is not stored in the ciphertext; the caller must
 * supply the same context on decrypt. Bind at least the owning record id and kind so a
 * ciphertext copied to another row fails to decrypt.
 */
export type AadContext = Readonly<Record<string, string>>;

/** Standard AAD for `managed_credentials` rows (ADR-004). */
export function credentialAad(credentialId: string, kind: string): AadContext {
  return { credentialId, kind };
}

function canonicalAad(aad: AadContext): string {
  if (!aad || typeof aad !== 'object' || Array.isArray(aad)) {
    throw new CredentialVaultError('INVALID_AAD', 'AAD context must be a non-empty object of strings');
  }
  const entries = Object.entries(aad);
  if (entries.length === 0) {
    throw new CredentialVaultError('INVALID_AAD', 'AAD context must be a non-empty object of strings');
  }
  for (const [k, v] of entries) {
    if (typeof v !== 'string' || v.length === 0 || k.length === 0) {
      throw new CredentialVaultError('INVALID_AAD', 'AAD context keys and values must be non-empty strings');
    }
  }
  entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return JSON.stringify(entries);
}

function payloadAad(keyVersion: string, context: string): Buffer {
  return Buffer.from(
    `pwt-ms/credential-vault|v${CIPHERTEXT_FORMAT_VERSION}|${CIPHER_ALGORITHM}|${keyVersion}|${context}`,
    'utf8',
  );
}

function dataKeyAad(keyVersion: string, context: string): Buffer {
  return Buffer.from(`pwt-ms/credential-vault/dek|v${CIPHERTEXT_FORMAT_VERSION}|${keyVersion}|${context}`, 'utf8');
}

function malformed(detail: string): CredentialVaultError {
  return new CredentialVaultError('MALFORMED_CIPHERTEXT', `Encrypted secret is malformed: ${detail}`);
}

function decodeField(value: unknown, name: string, expectedBytes?: number): Buffer {
  if (typeof value !== 'string' || !BASE64URL_PATTERN.test(value)) {
    throw malformed(`field '${name}' is not base64url`);
  }
  const buf = Buffer.from(value, 'base64url');
  if (expectedBytes !== undefined && buf.length !== expectedBytes) {
    throw malformed(`field '${name}' has an invalid length`);
  }
  return buf;
}

function gcmEncrypt(key: Buffer, plaintext: Buffer, aad: Buffer): { iv: Buffer; tag: Buffer; ct: Buffer } {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(NODE_CIPHER, key, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(aad);
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return { iv, tag: cipher.getAuthTag(), ct };
}

function gcmDecrypt(key: Buffer, iv: Buffer, tag: Buffer, ct: Buffer, aad: Buffer): Buffer {
  try {
    const decipher = createDecipheriv(NODE_CIPHER, key, iv, { authTagLength: TAG_BYTES });
    decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]);
  } catch {
    // The underlying OpenSSL error is intentionally dropped.
    throw new CredentialVaultError(
      'DECRYPTION_FAILED',
      'Credential decryption failed (wrong key, tampered data or mismatched AAD context)',
    );
  }
}

/** Validates the shape of a stored record; never echoes field values. */
export function assertEncryptedSecret(value: unknown): asserts value is EncryptedSecret {
  if (!value || typeof value !== 'object') throw malformed('not an object');
  const r = value as Record<string, unknown>;
  if (r['v'] !== CIPHERTEXT_FORMAT_VERSION) {
    throw new CredentialVaultError('UNSUPPORTED_FORMAT', 'Encrypted secret has an unsupported format version');
  }
  if (r['alg'] !== CIPHER_ALGORITHM) {
    throw new CredentialVaultError('UNSUPPORTED_FORMAT', 'Encrypted secret has an unsupported algorithm');
  }
  if (typeof r['keyVersion'] !== 'string' || !KEY_ID_PATTERN.test(r['keyVersion'])) {
    throw malformed("field 'keyVersion' is invalid");
  }
  decodeField(r['iv'], 'iv', IV_BYTES);
  decodeField(r['authTag'], 'authTag', TAG_BYTES);
  decodeField(r['encryptedDataKey'], 'encryptedDataKey', ENCRYPTED_DATA_KEY_BYTES);
  const ct = decodeField(r['ciphertext'], 'ciphertext');
  if (ct.length === 0) throw malformed("field 'ciphertext' is empty");
}

/**
 * Compact string form, safe for a single text column:
 *
 *   pwtcv1.<keyVersion>.<encryptedDataKey>.<iv>.<authTag>.<ciphertext>
 *
 * Every binary segment is base64url (no padding). The algorithm is implied by the
 * `pwtcv1` prefix (AES-256-GCM envelope, format version 1).
 */
export function serializeEncryptedSecret(secret: EncryptedSecret): string {
  assertEncryptedSecret(secret);
  return [COMPACT_PREFIX, secret.keyVersion, secret.encryptedDataKey, secret.iv, secret.authTag, secret.ciphertext].join(
    '.',
  );
}

export function parseEncryptedSecret(value: string): EncryptedSecret {
  if (typeof value !== 'string') throw malformed('not a string');
  const parts = value.split('.');
  if (parts[0] !== COMPACT_PREFIX) {
    throw new CredentialVaultError('UNSUPPORTED_FORMAT', 'Encrypted secret has an unsupported format prefix');
  }
  if (parts.length !== 6) throw malformed('wrong number of segments');
  const [, keyVersion, encryptedDataKey, iv, authTag, ciphertext] = parts as [
    string, string, string, string, string, string,
  ];
  const record: EncryptedSecret = {
    v: CIPHERTEXT_FORMAT_VERSION,
    alg: CIPHER_ALGORITHM,
    keyVersion,
    encryptedDataKey,
    iv,
    authTag,
    ciphertext,
  };
  assertEncryptedSecret(record);
  return record;
}

/**
 * AES-256-GCM envelope encryption (ADR-004).
 *
 * encrypt: a random 32-byte data key encrypts the secret; the data key is wrapped with
 * the active master key. Both GCM operations authenticate the format version, algorithm,
 * key version and the caller's AAD context.
 */
export class CredentialVault {
  constructor(private readonly ring: MasterKeyRing) {}

  /** Builds a vault from `PWT_MS_CREDENTIAL_MASTER_KEY[_ID|S]`; throws at startup if misconfigured. */
  static fromEnv(env: NodeJS.ProcessEnv = process.env): CredentialVault {
    return new CredentialVault(MasterKeyRing.fromEnv(env));
  }

  get activeKeyVersion(): string {
    return this.ring.activeKeyId;
  }

  encrypt(plaintext: string | Buffer, aad: AadContext): EncryptedSecret {
    const context = canonicalAad(aad);
    const ownsBuffer = typeof plaintext === 'string';
    if (!ownsBuffer && !Buffer.isBuffer(plaintext)) {
      throw new CredentialVaultError('INVALID_PLAINTEXT', 'Secret must be a string or Buffer');
    }
    const data = ownsBuffer ? Buffer.from(plaintext as string, 'utf8') : (plaintext as Buffer);
    try {
      if (data.length === 0) {
        throw new CredentialVaultError('INVALID_PLAINTEXT', 'Secret must not be empty');
      }
      if (data.length > MAX_PLAINTEXT_BYTES) {
        throw new CredentialVaultError('INVALID_PLAINTEXT', `Secret exceeds ${MAX_PLAINTEXT_BYTES} bytes`);
      }
      const keyVersion = this.ring.activeKeyId;
      const masterKey = getMasterKey(this.ring, keyVersion);
      /* istanbul ignore if -- ring construction guarantees the active key exists */
      if (!masterKey) {
        throw new CredentialVaultError('UNKNOWN_KEY_VERSION', 'Active master key is missing from the key ring');
      }
      const dataKey = randomBytes(DATA_KEY_BYTES);
      try {
        const payload = gcmEncrypt(dataKey, data, payloadAad(keyVersion, context));
        const wrapped = gcmEncrypt(masterKey, dataKey, dataKeyAad(keyVersion, context));
        return {
          v: CIPHERTEXT_FORMAT_VERSION,
          alg: CIPHER_ALGORITHM,
          keyVersion,
          iv: payload.iv.toString('base64url'),
          authTag: payload.tag.toString('base64url'),
          encryptedDataKey: Buffer.concat([wrapped.iv, wrapped.ct, wrapped.tag]).toString('base64url'),
          ciphertext: payload.ct.toString('base64url'),
        };
      } finally {
        dataKey.fill(0);
      }
    } finally {
      if (ownsBuffer) data.fill(0);
    }
  }

  /**
   * Decrypts to a Buffer. Callers should `fill(0)` the buffer once the secret has been used.
   * Accepts the record or its compact string form.
   */
  decrypt(secret: EncryptedSecret | string, aad: AadContext): Buffer {
    const record = typeof secret === 'string' ? parseEncryptedSecret(secret) : secret;
    assertEncryptedSecret(record);
    const context = canonicalAad(aad);
    const masterKey = getMasterKey(this.ring, record.keyVersion);
    if (!masterKey) {
      throw new CredentialVaultError(
        'UNKNOWN_KEY_VERSION',
        `Encrypted secret uses master key version '${record.keyVersion}', which is not in the key ring`,
      );
    }
    const edk = Buffer.from(record.encryptedDataKey, 'base64url');
    const dataKey = gcmDecrypt(
      masterKey,
      edk.subarray(0, IV_BYTES),
      edk.subarray(IV_BYTES + DATA_KEY_BYTES),
      edk.subarray(IV_BYTES, IV_BYTES + DATA_KEY_BYTES),
      dataKeyAad(record.keyVersion, context),
    );
    try {
      return gcmDecrypt(
        dataKey,
        Buffer.from(record.iv, 'base64url'),
        Buffer.from(record.authTag, 'base64url'),
        Buffer.from(record.ciphertext, 'base64url'),
        payloadAad(record.keyVersion, context),
      );
    } finally {
      dataKey.fill(0);
    }
  }

  decryptToString(secret: EncryptedSecret | string, aad: AadContext): string {
    const buf = this.decrypt(secret, aad);
    try {
      return buf.toString('utf8');
    } finally {
      buf.fill(0);
    }
  }

  /** True when the record was written under a key other than the active one. */
  needsReEncryption(secret: EncryptedSecret | string): boolean {
    const record = typeof secret === 'string' ? parseEncryptedSecret(secret) : secret;
    return record.keyVersion !== this.ring.activeKeyId;
  }

  /** Rotation path: decrypt with whichever ring key wrote it, re-encrypt under the active key. */
  reEncrypt(secret: EncryptedSecret | string, aad: AadContext): EncryptedSecret {
    const plaintext = this.decrypt(secret, aad);
    try {
      return this.encrypt(plaintext, aad);
    } finally {
      plaintext.fill(0);
    }
  }

  toJSON(): { activeKeyVersion: string; keyVersions: string[] } {
    return { activeKeyVersion: this.ring.activeKeyId, keyVersions: this.ring.keyIds() };
  }

  [inspect.custom](): string {
    return `CredentialVault { activeKeyVersion: '${this.ring.activeKeyId}' }`;
  }
}
