import type { ManagedCredentialKind } from './entities/managed-credential.entity';

/** DI token for the CredentialVault instance (built from env at module init). */
export const CREDENTIAL_VAULT = Symbol('PWT_MS_CREDENTIAL_VAULT');

/**
 * DI token for reference checkers consulted before a credential is deleted.
 *
 * Hook point (M0-04): nothing references `managed_credentials` yet. When hosts (M1-06),
 * physical servers (M2) or plans (M4/M5) store a `credentialId`, the owning module
 * registers a checker under this token (multi-provider via a factory returning an array,
 * or by extending CredentialsModule's provider) and `DELETE /credentials/:id` answers 409
 * while any checker reports a reference.
 */
export const CREDENTIAL_REFERENCE_CHECKERS = Symbol('PWT_MS_CREDENTIAL_REFERENCE_CHECKERS');

export interface CredentialReferenceChecker {
  /** Short label for the 409 message, e.g. `hyperv-host`. Must not contain secrets. */
  readonly kind: string;
  /** Number of records that still reference the credential. */
  countReferences(credentialId: string): Promise<number>;
}

/**
 * Everything a public API may return about a credential. There is deliberately no
 * secret, passphrase or ciphertext field; keyVersion is not secret.
 */
export interface CredentialMetadata {
  id: string;
  name: string;
  kind: ManagedCredentialKind;
  username: string;
  domain: string | null;
  migrationProjectId: string | null;
  keyVersion: string;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
  lastUsedAt: Date | null;
}

/** Non-secret result of an administrator-triggered master-key rotation. */
export interface CredentialRotationResult {
  activeKeyVersion: string;
  inspected: number;
  rotated: number;
}

/** Decrypted credential, only for the internal resolve route and in-process workers. */
export interface ResolvedCredential {
  id: string;
  kind: ManagedCredentialKind;
  username: string;
  domain: string | null;
  secret: string;
  passphrase?: string;
}

export interface ResolveContext {
  /** Audit actor id, e.g. `system:hyperv-migration`. */
  actorId: string;
  /** Free-form purpose label (no secrets), e.g. `hyperv-discovery`. */
  purpose?: string;
  correlationId?: string;
  /** Tenant boundary supplied by a trusted caller when resolving a scoped credential. */
  tenantId?: string;
}

/**
 * Raised when a stored credential cannot be decrypted or parsed. The message is generic;
 * the vault error code is logged by the service, never put in a response.
 */
export class CredentialResolutionError extends Error {
  constructor() {
    super('Credential could not be resolved');
    this.name = 'CredentialResolutionError';
    Object.setPrototypeOf(this, CredentialResolutionError.prototype);
  }
}
