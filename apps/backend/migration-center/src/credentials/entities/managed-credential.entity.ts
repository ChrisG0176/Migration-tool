import {
  Entity, PrimaryColumn, Column, Index, Check, Unique,
  CreateDateColumn, UpdateDateColumn,
} from 'typeorm';

export const MANAGED_CREDENTIAL_KINDS = ['winrm', 'ssh-password', 'ssh-key'] as const;
export type ManagedCredentialKind = (typeof MANAGED_CREDENTIAL_KINDS)[number];

/**
 * Encrypted credential record (ADR-004).
 *
 * - `id` has NO database default: the application generates it before encrypting,
 *   because the id is bound into the vault AAD.
 * - `ciphertext` holds the compact vault string (`pwtcv1.<keyVersion>....`); plaintext
 *   is never stored. `keyVersion` is indexed for master-key rotation lookups.
 * - Column names follow the service convention (quoted camelCase, no naming strategy),
 *   see migration 1794441600000-AddManagedCredentialsAndAuditEvents.
 */
@Entity('managed_credentials')
@Unique('UQ_managed_credentials_name', ['name'])
@Check('CHK_managed_credentials_kind', `"kind" IN ('winrm', 'ssh-password', 'ssh-key')`)
export class ManagedCredentialEntity {
  @PrimaryColumn('uuid', { primaryKeyConstraintName: 'PK_managed_credentials' })
  id!: string;

  /** Scope only (NULL = not bound to a project). */
  @Index('IDX_managed_credentials_migrationProjectId')
  @Column({ type: 'uuid', nullable: true })
  migrationProjectId!: string | null;

  /** Null is retained for legacy records pending tenant assignment. */
  @Index('IDX_managed_credentials_tenantId')
  @Column({ type: 'varchar', length: 128, nullable: true })
  tenantId!: string | null;

  @Column({ type: 'varchar', length: 200 })
  name!: string;

  @Column({ type: 'varchar', length: 32 })
  kind!: ManagedCredentialKind;

  @Column({ type: 'varchar', length: 256 })
  username!: string;

  @Column({ type: 'varchar', length: 256, nullable: true })
  domain!: string | null;

  @Column({ type: 'text' })
  ciphertext!: string;

  @Index('IDX_managed_credentials_keyVersion')
  @Column({ type: 'varchar', length: 32 })
  keyVersion!: string;

  @Column({ type: 'varchar', length: 256 })
  createdBy!: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;

  @Column({ type: 'timestamptz', nullable: true })
  lastUsedAt!: Date | null;
}
