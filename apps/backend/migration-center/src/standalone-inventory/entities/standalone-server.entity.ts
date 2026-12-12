import {
  Entity, PrimaryGeneratedColumn, Column, Check, ManyToOne, JoinColumn,
  CreateDateColumn, UpdateDateColumn, Index,
} from 'typeorm';
import type {
  ServerOsType, ServerDisk, ServerNetworkInterface,
  InstalledSoftware, RunningService, ScheduledTask,
  ServerCertificate, LocalUser, LocalGroup, NetworkShare,
  PrinterInfo, IisConfig, SqlInstance,
  PhysicalOsFamily, PhysicalConnectionStatus, DiscoveryErrorType,
  PhysicalDiscoveryResultV1, AssessmentFindingV1, PhysicalBootMode, PhysicalPartitionStyle,
} from '@pwt-ms/types';
import { ManagedCredentialEntity } from '../../credentials/entities/managed-credential.entity';

export const PHYSICAL_OS_FAMILIES = ['windows', 'linux'] as const;

/**
 * Registered physical (standalone) server plus its last discovered inventory
 * (IMPLEMENTATION_PLAN §4b, ADR-012, migration 1794787200000).
 *
 * - Registration columns (`address`, `osFamily`, `credentialId`, `port`, `winrmScheme`,
 *   `verifyCert`, `useSudo`, `sshHostKeySha256`) are set by the user / TOFU pinning; discovered
 *   columns stay NULL until the first successful discovery. Values that could not be read are
 *   NULL, never invented defaults.
 * - Identity: unique on (`migrationProjectId`, lower(`address`)). That is an expression index
 *   (`UQ_standalone_servers_project_address`); TypeORM cannot model the `lower()`, so the
 *   decorator below documents it and is not synchronised.
 * - `credentialId` → managed_credentials ON DELETE RESTRICT.
 * - The legacy jsonb columns (`disks`, `networkInterfaces`, `runningServices`, ...) are kept for
 *   manually upserted servers; discovery writes `inventory` and the summary columns instead.
 * - Column names: quoted camelCase, no naming strategy (service convention).
 */
@Entity('standalone_servers')
@Index('UQ_standalone_servers_project_address', { synchronize: false })
@Check('CHK_standalone_servers_osFamily', `"osFamily" IN ('windows', 'linux')`)
export class StandaloneServerEntity {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'PK_standalone_servers' })
  id!: string;

  @Index('IDX_standalone_servers_migrationProjectId')
  @Column()
  migrationProjectId!: string;

  /** Null is retained for legacy inventory pending tenant assignment. */
  @Index('IDX_standalone_servers_tenantId')
  @Column({ type: 'varchar', length: 128, nullable: true })
  tenantId!: string | null;

  // ── Registration ──────────────────────────────────────────────────────────
  /** What the user registered and what WinRM/SSH connects to (FQDN, hostname or IP). */
  @Column({ type: 'varchar', length: 255 })
  address!: string;

  /** NULL only for legacy rows whose `osType` was not windows/linux; discovery refuses them (409). */
  @Column({ type: 'varchar', length: 16, nullable: true })
  osFamily!: PhysicalOsFamily | null;

  @Index('IDX_standalone_servers_credentialId')
  @Column({ type: 'uuid', nullable: true })
  credentialId!: string | null;

  @ManyToOne(() => ManagedCredentialEntity, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'credentialId', foreignKeyConstraintName: 'FK_standalone_servers_credential' })
  credential?: ManagedCredentialEntity | null;

  /** NULL = family default (5986 WinRM https / 5985 http / 22 SSH). */
  @Column({ type: 'int', nullable: true })
  port!: number | null;

  @Column({ type: 'varchar', length: 5, default: 'https' })
  winrmScheme!: 'https' | 'http';

  @Column({ type: 'boolean', default: true })
  verifyCert!: boolean;

  /** Linux: `sudo -n` for the allow-listed read-only commands only (§4b). */
  @Column({ type: 'boolean', default: false })
  useSudo!: boolean;

  /** Pinned SSH host key fingerprint (ADR-013, TOFU on first successful test-connection). */
  @Column({ type: 'varchar', length: 128, nullable: true })
  sshHostKeySha256!: string | null;

  // ── Status ────────────────────────────────────────────────────────────────
  @Column({ type: 'varchar', length: 32, default: 'unknown' })
  connectionStatus!: PhysicalConnectionStatus;

  @Column({ type: 'timestamptz', nullable: true })
  lastAttemptAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  lastSuccessAt!: Date | null;

  @Column({ type: 'varchar', length: 32, nullable: true })
  lastErrorType!: DiscoveryErrorType | null;

  /** Sanitised: never credentials, never full script text. */
  @Column({ type: 'text', nullable: true })
  lastErrorMessage!: string | null;

  /** Last discovery run (standalone_discovery_runs.id); no FK to avoid a server↔run cycle. */
  @Column({ type: 'uuid', nullable: true })
  lastRunId!: string | null;

  // ── Discovered inventory (§4b) ────────────────────────────────────────────
  /** Latest `PhysicalDiscoveryResultV1`; NULL until the first successful/partial discovery. */
  @Column({ type: 'jsonb', nullable: true })
  inventory!: PhysicalDiscoveryResultV1 | null;

  @Column({ type: 'varchar', length: 16, nullable: true })
  bootMode!: PhysicalBootMode | null;

  @Column({ type: 'boolean', nullable: true })
  secureBootEnabled!: boolean | null;

  @Column({ type: 'boolean', nullable: true })
  tpmPresent!: boolean | null;

  @Column({ type: 'varchar', length: 32, nullable: true })
  tpmVersion!: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  manufacturer!: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  model!: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  serialNumber!: string | null;

  @Column({ type: 'boolean', nullable: true })
  isVirtual!: boolean | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  virtualPlatform!: string | null;

  @Column({ type: 'varchar', length: 32, nullable: true })
  architecture!: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  kernelVersion!: string | null;

  @Column({ type: 'boolean', nullable: true })
  hasLvm!: boolean | null;

  @Column({ type: 'boolean', nullable: true })
  hasSoftwareRaid!: boolean | null;

  @Column({ type: 'boolean', nullable: true })
  hasDynamicDisks!: boolean | null;

  @Column({ type: 'varchar', length: 16, nullable: true })
  bootDiskPartitionStyle!: PhysicalPartitionStyle | null;

  // ── Discovery-time findings (M2-04) ───────────────────────────────────────
  @Column({ type: 'jsonb', default: '[]' })
  findings!: AssessmentFindingV1[];

  @Column({ type: 'text', nullable: true })
  findingsRulesVersion!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  findingsEvaluatedAt!: Date | null;

  @Column({ type: 'int', default: 0 })
  blockerCount!: number;

  // ── Legacy scalar columns (written by discovery sync and by the legacy upsert) ──
  @Index('IDX_standalone_servers_hostname')
  @Column({ type: 'varchar', nullable: true })
  hostname!: string | null;

  @Column({ nullable: true })
  fqdn?: string;

  @Column({ type: 'jsonb', default: '[]' })
  ipAddresses!: string[];

  @Column({ type: 'jsonb', default: '[]' })
  macAddresses!: string[];

  @Index('IDX_standalone_servers_osType')
  @Column({ default: 'windows' })
  osType!: ServerOsType;

  @Column({ type: 'varchar', nullable: true })
  osName!: string | null;

  @Column({ type: 'varchar', nullable: true })
  osVersion!: string | null;

  @Column({ nullable: true })
  osBuild?: string;

  @Column({ type: 'varchar', nullable: true })
  cpuModel!: string | null;

  @Column({ type: 'int', nullable: true })
  cpuCores!: number | null;

  @Column({ type: 'int', nullable: true })
  cpuLogicalProcessors!: number | null;

  @Column({ type: 'decimal', precision: 10, scale: 2, nullable: true })
  totalRamGb!: number | null;

  /** Sum of disk sizes; NULL if any size is unknown (§4b sync semantics). */
  @Column({ type: 'decimal', precision: 10, scale: 2, nullable: true })
  totalDiskGb!: number | null;

  // ── Legacy jsonb columns (manual upsert only; discovery does not write them) ──
  @Column({ type: 'jsonb', default: '[]' })
  disks!: ServerDisk[];

  @Column({ type: 'jsonb', default: '[]' })
  networkInterfaces!: ServerNetworkInterface[];

  @Column({ type: 'jsonb', default: '[]' })
  windowsRoles!: string[];

  @Column({ type: 'jsonb', default: '[]' })
  windowsFeatures!: string[];

  @Column({ type: 'jsonb', default: '[]' })
  installedSoftware!: InstalledSoftware[];

  @Column({ type: 'jsonb', default: '[]' })
  runningServices!: RunningService[];

  @Column({ type: 'jsonb', default: '[]' })
  scheduledTasks!: ScheduledTask[];

  @Column({ type: 'jsonb', default: '[]' })
  certificates!: ServerCertificate[];

  @Column({ type: 'jsonb', default: '[]' })
  localUsers!: LocalUser[];

  @Column({ type: 'jsonb', default: '[]' })
  localGroups!: LocalGroup[];

  @Column({ type: 'jsonb', default: '[]' })
  networkShares!: NetworkShare[];

  @Column({ type: 'jsonb', default: '[]' })
  printers!: PrinterInfo[];

  @Column({ type: 'jsonb', nullable: true })
  iisConfig?: IisConfig;

  @Column({ type: 'jsonb', default: '[]' })
  sqlInstances!: SqlInstance[];

  @Column({ nullable: true })
  domain?: string;

  /** NULL = not read / not yet discovered (no invented `false`). */
  @Column({ type: 'boolean', nullable: true })
  domainJoined!: boolean | null;

  /** Set only by a successful/partial discovery (or the legacy upsert); NULL for registered-only servers. */
  @Column({ type: 'timestamptz', nullable: true })
  discoveredAt!: Date | null;

  @Column({ type: 'jsonb', default: '{}' })
  metadata!: Record<string, unknown>;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
