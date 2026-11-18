export {
  CredentialVault,
  credentialAad,
  serializeEncryptedSecret,
  parseEncryptedSecret,
  assertEncryptedSecret,
  CIPHER_ALGORITHM,
  CIPHERTEXT_FORMAT_VERSION,
  COMPACT_PREFIX,
  MAX_PLAINTEXT_BYTES,
  type EncryptedSecret,
  type AadContext,
} from './credential-vault';
export {
  MasterKeyRing,
  MASTER_KEY_ENV,
  MASTER_KEY_ID_ENV,
  MASTER_KEYS_ENV,
  DEFAULT_MASTER_KEY_ID,
  MASTER_KEY_BYTES,
} from './key-ring';
export { CredentialVaultError, type CredentialVaultErrorCode } from './errors';
