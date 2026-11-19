import { api } from '@/lib/api-client';

/**
 * Credentials API (`/migration-center/credentials`, IMPLEMENTATION_PLAN §4, ADR-004).
 *
 * The credential contract is not (yet) in `@pwt-ms/types`, so the shapes are
 * mirrored here from §4. Secrets are write-only: no response type contains one,
 * and nothing in this module logs or caches request bodies.
 */

export const CREDENTIAL_KINDS = ['winrm', 'ssh-password', 'ssh-key'] as const;
export type CredentialKind = (typeof CREDENTIAL_KINDS)[number];

/** Credential metadata as returned by `GET /` and `POST /`. Never contains a secret. */
export interface CredentialMetadata {
  id: string;
  name: string;
  kind: CredentialKind;
  username: string;
  domain: string | null;
  migrationProjectId?: string | null;
  createdBy?: string;
  createdAt: string;
  updatedAt?: string;
  lastUsedAt?: string | null;
}

export interface CreateCredentialRequest {
  name: string;
  kind: CredentialKind;
  username: string;
  domain?: string;
  /** Password or SSH private key. Write-only. */
  secret: string;
  /** SSH key passphrase (ssh-key only). Write-only. */
  passphrase?: string;
  migrationProjectId?: string;
}

const BASE = '/migration-center/credentials';

export function credentialsPath(migrationProjectId?: string | null): string {
  if (!migrationProjectId) return BASE;
  return `${BASE}?${new URLSearchParams({ migrationProjectId }).toString()}`;
}

export function listCredentials(migrationProjectId?: string | null): Promise<CredentialMetadata[]> {
  return api.get<CredentialMetadata[]>(credentialsPath(migrationProjectId));
}

/**
 * Builds the POST body. Optional fields that are empty are omitted (the backend
 * DTO rejects empty strings for `domain`, and `passphrase` only applies to ssh-key).
 */
export function buildCreateCredentialBody(input: CreateCredentialRequest): CreateCredentialRequest {
  const body: CreateCredentialRequest = {
    name: input.name.trim(),
    kind: input.kind,
    username: input.username.trim(),
    secret: input.secret,
  };
  const domain = input.domain?.trim();
  if (domain && input.kind === 'winrm') body.domain = domain;
  if (input.kind === 'ssh-key' && input.passphrase) body.passphrase = input.passphrase;
  if (input.migrationProjectId) body.migrationProjectId = input.migrationProjectId;
  return body;
}

export function createCredential(input: CreateCredentialRequest): Promise<CredentialMetadata> {
  return api.post<CredentialMetadata>(BASE, buildCreateCredentialBody(input));
}

/** 409 when a host (or later a server/plan) still references the credential. */
export function deleteCredential(id: string): Promise<void> {
  return api.delete<void>(`${BASE}/${encodeURIComponent(id)}`);
}
