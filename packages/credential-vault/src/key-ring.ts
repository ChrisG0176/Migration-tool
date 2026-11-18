import { inspect } from 'util';
import { CredentialVaultError } from './errors';

export const MASTER_KEY_ENV = 'PWT_MS_CREDENTIAL_MASTER_KEY';
export const MASTER_KEY_ID_ENV = 'PWT_MS_CREDENTIAL_MASTER_KEY_ID';
export const MASTER_KEYS_ENV = 'PWT_MS_CREDENTIAL_MASTER_KEYS';
export const DEFAULT_MASTER_KEY_ID = 'v1';
export const MASTER_KEY_BYTES = 32;

/** Key ids are embedded in the compact ciphertext string, so they must not contain `.`, `:` or `,`. */
const KEY_ID_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;

/**
 * Key material lives in a module-private WeakMap, never on the instance, so it
 * cannot surface through JSON.stringify, util.inspect, spread or Object.keys.
 */
const KEY_STORE = new WeakMap<MasterKeyRing, Map<string, Buffer>>();

function assertKeyId(id: string, source: string): void {
  if (typeof id !== 'string' || !KEY_ID_PATTERN.test(id)) {
    throw new CredentialVaultError(
      'INVALID_KEY_ID',
      `${source}: master key id must match ${KEY_ID_PATTERN.source}`,
    );
  }
}

/** Decodes and validates a base64 master key. The error never contains the input value. */
export function decodeMasterKey(value: string | Buffer, source: string): Buffer {
  let key: Buffer;
  if (Buffer.isBuffer(value)) {
    key = Buffer.from(value);
  } else {
    const trimmed = typeof value === 'string' ? value.trim() : '';
    if (trimmed.length === 0) {
      throw new CredentialVaultError(
        'MISSING_MASTER_KEY',
        `${source} is empty. Generate a key with: openssl rand -base64 32`,
      );
    }
    if (!BASE64_PATTERN.test(trimmed)) {
      throw new CredentialVaultError(
        'INVALID_MASTER_KEY',
        `${source} is not valid base64. Generate a key with: openssl rand -base64 32`,
      );
    }
    key = Buffer.from(trimmed, 'base64');
  }
  if (key.length !== MASTER_KEY_BYTES) {
    const length = key.length;
    key.fill(0);
    throw new CredentialVaultError(
      'INVALID_MASTER_KEY',
      `${source} must decode to exactly ${MASTER_KEY_BYTES} bytes (decoded length: ${length}). ` +
        'Generate a key with: openssl rand -base64 32',
    );
  }
  if (key.every((b) => b === key[0])) {
    key.fill(0);
    throw new CredentialVaultError(
      'INVALID_MASTER_KEY',
      `${source} is a degenerate key (all bytes identical). Generate a key with: openssl rand -base64 32`,
    );
  }
  return key;
}

/**
 * Versioned set of AES-256 master keys (key-encryption keys).
 *
 * - The active key encrypts new data keys.
 * - Every key in the ring can decrypt, so ciphertext written under a retired key
 *   stays readable until it is re-encrypted (rotation path, ADR-004 / M8-05).
 */
export class MasterKeyRing {
  readonly activeKeyId: string;

  private constructor(activeKeyId: string, keys: Map<string, Buffer>) {
    this.activeKeyId = activeKeyId;
    KEY_STORE.set(this, keys);
  }

  /**
   * Builds a ring from explicit keys (base64 strings or 32-byte buffers).
   * `activeKeyId` must be one of the supplied ids.
   */
  static fromKeys(activeKeyId: string, keys: Record<string, string | Buffer>): MasterKeyRing {
    assertKeyId(activeKeyId, 'activeKeyId');
    const map = new Map<string, Buffer>();
    for (const [id, value] of Object.entries(keys)) {
      assertKeyId(id, `key '${id.slice(0, 32)}'`);
      map.set(id, decodeMasterKey(value, `master key '${id}'`));
    }
    if (!map.has(activeKeyId)) {
      throw new CredentialVaultError(
        'UNKNOWN_KEY_VERSION',
        `Active master key id '${activeKeyId}' is not present in the key ring`,
      );
    }
    return new MasterKeyRing(activeKeyId, map);
  }

  /**
   * Reads the ring from the environment:
   * - `PWT_MS_CREDENTIAL_MASTER_KEY` (required): active key, base64 of exactly 32 bytes.
   * - `PWT_MS_CREDENTIAL_MASTER_KEY_ID` (optional, default `v1`): id recorded as `keyVersion`.
   * - `PWT_MS_CREDENTIAL_MASTER_KEYS` (optional): comma-separated `id:base64` list of
   *   retired keys kept for decryption only, e.g. `v1:AAAA...=,v2:BBBB...=`.
   *
   * Throws a CredentialVaultError with a clear message on any misconfiguration so that
   * a service fails at startup rather than on first use.
   */
  static fromEnv(env: NodeJS.ProcessEnv = process.env): MasterKeyRing {
    const activeRaw = env[MASTER_KEY_ENV];
    if (activeRaw === undefined || activeRaw.trim() === '') {
      throw new CredentialVaultError(
        'MISSING_MASTER_KEY',
        `${MASTER_KEY_ENV} is not set. Generate a key with: openssl rand -base64 32`,
      );
    }
    const activeId = (env[MASTER_KEY_ID_ENV] ?? '').trim() || DEFAULT_MASTER_KEY_ID;
    assertKeyId(activeId, MASTER_KEY_ID_ENV);

    const map = new Map<string, Buffer>();
    map.set(activeId, decodeMasterKey(activeRaw, MASTER_KEY_ENV));

    const extra = (env[MASTER_KEYS_ENV] ?? '').trim();
    if (extra) {
      const entries = extra.split(',').map((e) => e.trim()).filter(Boolean);
      entries.forEach((entry, index) => {
        const sep = entry.indexOf(':');
        const where = `${MASTER_KEYS_ENV} entry #${index + 1}`;
        if (sep <= 0) {
          throw new CredentialVaultError('INVALID_KEY_ID', `${where} must have the form <keyId>:<base64 key>`);
        }
        const id = entry.slice(0, sep).trim();
        assertKeyId(id, where);
        const key = decodeMasterKey(entry.slice(sep + 1), `${where} ('${id}')`);
        const existing = map.get(id);
        if (existing) {
          const same = existing.equals(key);
          key.fill(0);
          if (!same) {
            throw new CredentialVaultError(
              'DUPLICATE_KEY_ID',
              `${where}: key id '${id}' is defined twice with different key material`,
            );
          }
          return;
        }
        map.set(id, key);
      });
    }
    return new MasterKeyRing(activeId, map);
  }

  has(keyId: string): boolean {
    return KEY_STORE.get(this)?.has(keyId) ?? false;
  }

  keyIds(): string[] {
    return Array.from(KEY_STORE.get(this)?.keys() ?? []);
  }

  toJSON(): { activeKeyId: string; keyIds: string[] } {
    return { activeKeyId: this.activeKeyId, keyIds: this.keyIds() };
  }

  [inspect.custom](): string {
    return `MasterKeyRing { activeKeyId: '${this.activeKeyId}', keyIds: [${this.keyIds().join(', ')}] }`;
  }
}

/** Package-internal accessor; deliberately not exported from the package index. */
export function getMasterKey(ring: MasterKeyRing, keyId: string): Buffer | undefined {
  return KEY_STORE.get(ring)?.get(keyId);
}
