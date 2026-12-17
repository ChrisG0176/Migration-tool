import {
  Entity, PrimaryGeneratedColumn, Column, Index, Check, ManyToOne, JoinColumn,
} from 'typeorm';
import type {
  DiscoveryRunTrigger, DiscoveryRunStatus, DiscoveryErrorType, HyperVDiscoveryResultV1,
} from '@pwt-ms/types';
import { HyperVHostEntity } from './hyperv-host.entity';

export const DISCOVERY_RUN_TRIGGERS = ['manual', 'scheduled', 'test-connection'] as const;
export const DISCOVERY_RUN_STATUSES = ['queued', 'running', 'succeeded', 'partial', 'failed'] as const;

/**
 * One discovery (or test-connection) attempt against one Hyper-V host (M1-05, §4a).
 * Every inventory row written by a sync carries this run's id in `lastRunId`.
 *
 * `IDX_hyperv_discovery_runs_host_queuedAt` is (`hostId`, `queuedAt` DESC) in the migration;
 * TypeORM decorators cannot express the sort order, so the index is not synchronised.
 */
@Entity('hyperv_discovery_runs')
@Index('IDX_hyperv_discovery_runs_host_queuedAt', { synchronize: false })
@Check('CHK_hyperv_discovery_runs_trigger', `"trigger" IN ('manual', 'scheduled', 'test-connection')`)
@Check('CHK_hyperv_discovery_runs_status', `"status" IN ('queued', 'running', 'succeeded', 'partial', 'failed')`)
export class HyperVDiscoveryRunEntity {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'PK_hyperv_discovery_runs' })
  id!: string;

  @Column({ type: 'uuid' })
  migrationProjectId!: string;

  @Index('IDX_hyperv_discovery_runs_tenantId')
  @Column({ type: 'varchar', length: 128, nullable: true })
  tenantId!: string | null;

  @Column({ type: 'uuid' })
  hostId!: string;

  @ManyToOne(() => HyperVHostEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'hostId', foreignKeyConstraintName: 'FK_hyperv_discovery_runs_host' })
  host?: HyperVHostEntity;

  @Column({ type: 'varchar', length: 16 })
  trigger!: DiscoveryRunTrigger;

  @Index('IDX_hyperv_discovery_runs_status')
  @Column({ type: 'varchar', length: 16, default: 'queued' })
  status!: DiscoveryRunStatus;

  /** JWT `sub` of the requester, or `system:scheduler`. */
  @Column({ type: 'varchar', length: 256, nullable: true })
  actorId!: string | null;

  @Column({ type: 'timestamptz', default: () => 'NOW()' })
  queuedAt!: Date;

  @Column({ type: 'timestamptz', nullable: true })
  startedAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  finishedAt!: Date | null;

  @Column({ type: 'varchar', length: 32, nullable: true })
  errorType!: DiscoveryErrorType | null;

  /** Sanitised: never credentials, never full script text. */
  @Column({ type: 'text', nullable: true })
  errorMessage!: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  scriptVersion!: string | null;

  @Column({ type: 'int', nullable: true })
  schemaVersion!: number | null;

  @Column({ type: 'char', length: 64, nullable: true })
  rawOutputSha256!: string | null;

  @Column({ type: 'int', nullable: true })
  vmCount!: number | null;

  @Column({ type: 'jsonb', default: '[]' })
  warnings!: HyperVDiscoveryResultV1['warnings'];
}
