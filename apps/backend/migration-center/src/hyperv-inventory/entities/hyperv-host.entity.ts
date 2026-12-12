import {
  Entity, PrimaryGeneratedColumn, Column, Check, ManyToOne, JoinColumn,
  CreateDateColumn, UpdateDateColumn, Index,
} from 'typeorm';
import type {
  HyperVHostRole, HyperVConnectionStatus, DiscoveryErrorType,
  HyperVHostCapabilities, HyperVHostStorageLocation,
} from '@pwt-ms/types';
import { ManagedCredentialEntity } from '../../credentials/entities/managed-credential.entity';

export const HYPERV_HOST_ROLES = ['source', 'target', 'both'] as const;

/**
 * Registered Hyper-V host plus its last discovered inventory (IMPLEMENTATION_PLAN §4a, ADR-012).
 *
 * - Registration columns (`address`, `role`, `credentialId`, `winrm*`, `verifyCert`) are set by
 *   the user; discovered columns stay NULL until the first successful discovery. Values that
 *   could not be read are NULL, never invented defaults.
 * - Identity: unique on (`migrationProjectId`, lower(`address`)). That is an expression index
 *   (`UQ_hyperv_hosts_project_address`, migration 1794528000000); TypeORM cannot model the
 *   `lower()`, so the decorator below documents it and is not synchronised.
 * - `credentialId` → managed_credentials ON DELETE RESTRICT.
 * - Column names: quoted camelCase, no naming strategy (service convention).
 */
@Entity('hyperv_hosts')
@Index('UQ_hyperv_hosts_project_address', { synchronize: false })
@Check('CHK_hyperv_hosts_role', `"role" IN ('source', 'target', 'both')`)
export class HyperVHostEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Index('IDX_hyperv_hosts_migrationProjectId')
  @Column()
  migrationProjectId!: string;

  /** Null is retained for legacy inventory pending tenant assignment. */
  @Index('IDX_hyperv_hosts_tenantId')
  @Column({ type: 'varchar', length: 128, nullable: true })
  tenantId!: string | null;

  // ── Registration ──────────────────────────────────────────────────────────
  /** What the user registered and what WinRM connects to (FQDN, hostname or IP). */
  @Column({ type: 'varchar', length: 255 })
  address!: string;

  @Column({ type: 'varchar', length: 16, default: 'source' })
  role!: HyperVHostRole;

  @Index('IDX_hyperv_hosts_credentialId')
  @Column({ type: 'uuid', nullable: true })
  credentialId!: string | null;

  @ManyToOne(() => ManagedCredentialEntity, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'credentialId', foreignKeyConstraintName: 'FK_hyperv_hosts_credential' })
  credential?: ManagedCredentialEntity | null;

  @Column({ type: 'varchar', length: 5, default: 'https' })
  winrmScheme!: 'https' | 'http';

  @Column({ type: 'int', default: 5986 })
  winrmPort!: number;

  @Column({ type: 'boolean', default: true })
  verifyCert!: boolean;

  // ── Status ────────────────────────────────────────────────────────────────
  @Column({ type: 'varchar', length: 32, default: 'unknown' })
  connectionStatus!: HyperVConnectionStatus;

  @Column({ type: 'timestamptz', nullable: true })
  lastAttemptAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  lastSuccessAt!: Date | null;

  @Column({ type: 'varchar', length: 32, nullable: true })
  lastErrorType!: DiscoveryErrorType | null;

  /** Sanitised: never credentials, never full script text. */
  @Column({ type: 'text', nullable: true })
  lastErrorMessage!: string | null;

  /** Last discovery run (hyperv_discovery_runs.id); no FK to avoid a host↔run cycle. */
  @Column({ type: 'uuid', nullable: true })
  lastRunId!: string | null;

  /** `{}` until the first successful discovery, then a full `HyperVHostCapabilities`. */
  @Column({ type: 'jsonb', default: '{}' })
  capabilities!: Partial<HyperVHostCapabilities>;

  // ── Discovered inventory (NULL until discovered) ──────────────────────────
  @Index('IDX_hyperv_hosts_hostname')
  @Column({ type: 'varchar', nullable: true })
  hostname!: string | null;

  @Column({ type: 'varchar', nullable: true })
  ipAddress!: string | null;

  @Column({ type: 'varchar', nullable: true })
  fqdn!: string | null;

  @Column({ type: 'varchar', nullable: true })
  osVersion!: string | null;

  @Column({ type: 'varchar', nullable: true })
  osBuild!: string | null;

  @Column({ type: 'int', nullable: true })
  cpuSockets!: number | null;

  @Column({ type: 'int', nullable: true })
  cpuCoresPerSocket!: number | null;

  @Column({ type: 'int', nullable: true })
  cpuLogicalProcessors!: number | null;

  @Column({ type: 'varchar', nullable: true })
  cpuModel!: string | null;

  @Column({ type: 'decimal', precision: 10, scale: 2, nullable: true })
  totalRamGb!: number | null;

  @Column({ type: 'decimal', precision: 10, scale: 2, nullable: true })
  freeRamGb!: number | null;

  @Column({ type: 'varchar', nullable: true })
  hypervVersion!: string | null;

  @Column({ nullable: true })
  clusterId?: string;

  @Column({ nullable: true })
  clusterName?: string;

  @Column({ default: false })
  scvmmManaged!: boolean;

  @Column({ type: 'int', nullable: true })
  numaNodes!: number | null;

  /** Name kept for compatibility; holds `HyperVHostStorageLocation[]` (§4a). */
  @Column({ type: 'jsonb', default: '[]' })
  storagePools!: HyperVHostStorageLocation[];

  @Column({ default: 0 })
  totalVMs!: number;

  @Column({ default: 0 })
  runningVMs!: number;

  /** Set only by a successful discovery; NULL for registered-only hosts (migration 1794614400000). */
  @Column({ type: 'timestamptz', nullable: true })
  discoveredAt!: Date | null;

  @Column({ type: 'jsonb', default: '{}' })
  metadata!: Record<string, unknown>;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
