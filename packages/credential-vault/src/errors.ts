/**
 * Error type for every failure raised by the credential vault.
 *
 * Messages are fixed, human-readable strings. They never contain plaintext, key
 * material, ciphertext or AAD values, and no underlying crypto error is attached
 * as `cause`, so serialising or logging the error cannot leak secret material.
 */
export type CredentialVaultErrorCode =
  | 'MISSING_MASTER_KEY'
  | 'INVALID_MASTER_KEY'
  | 'INVALID_KEY_ID'
  | 'DUPLICATE_KEY_ID'
  | 'UNKNOWN_KEY_VERSION'
  | 'MALFORMED_CIPHERTEXT'
  | 'UNSUPPORTED_FORMAT'
  | 'DECRYPTION_FAILED'
  | 'INVALID_AAD'
  | 'INVALID_PLAINTEXT';

export class CredentialVaultError extends Error {
  readonly code: CredentialVaultErrorCode;

  constructor(code: CredentialVaultErrorCode, message: string) {
    super(message);
    this.name = 'CredentialVaultError';
    this.code = code;
    Object.setPrototypeOf(this, CredentialVaultError.prototype);
  }

  toJSON(): { name: string; code: CredentialVaultErrorCode; message: string } {
    return { name: this.name, code: this.code, message: this.message };
  }

  override toString(): string {
    return `${this.name} [${this.code}]: ${this.message}`;
  }
}
