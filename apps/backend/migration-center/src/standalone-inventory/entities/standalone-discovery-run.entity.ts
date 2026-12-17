import {
  Entity, PrimaryGeneratedColumn, Column, Index, Check, ManyToOne, JoinColumn,
} from 'typeorm';
import type {
  DiscoveryRunTrigger, DiscoveryRunStatus, DiscoveryErrorType, PhysicalDiscoveryResultV1,
} from '@pwt-ms/types';
import { StandaloneServerEntity } from './standalone-server.entity';

/**
 * One discovery (or test-connection) attempt against one physical server (M2-03/M2-05, §4b).
 * Same shape as `hyperv_discovery_runs`, with `serverId` instead of `hostId` and
 * `diskCount`/`findingsCount`/`blockerCount` instead of `vmCount`.
 *
 * `migrationProjectId` is varchar, the same type as `standalone_servers.migrationProjectId`.
 *
 * `IDX_standalone_discovery_runs_server_queuedAt` is (`serverId`, `queuedAt` DESC) in the
 * migration; TypeORM decorators cannot express the sort order, so the index is not synchronised.
 */
@Entity('standalone_discovery_runs')
@Index('IDX_standalone_discovery_runs_server_queuedAt', { synchronize: false })
@Check('CHK_standalone_discovery_runs_trigger', `"trigger" IN ('manual', 'scheduled', 'test-connection')`)
@Check('CHK_standalone_discovery_runs_status', `"status" IN ('queued', 'running', 'succeeded', 'partial', 'failed')`)
export class StandaloneDiscoveryRunEntity {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'PK_standalone_discovery_runs' })
  id!: string;

  @Column({ type: 'varchar' })
  migrationProjectId!: string;

  @Index('IDX_standalone_discovery_runs_tenantId')
  @Column({ type: 'varchar', length: 128, nullable: true })
  tenantId!: string | null;

  @Column({ type: 'uuid' })
  serverId!: string;

  @ManyToOne(() => StandaloneServerEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'serverId', foreignKeyConstraintName: 'FK_standalone_discovery_runs_server' })
  server?: StandaloneServerEntity;

  @Column({ type: 'varchar', length: 16 })
  trigger!: DiscoveryRunTrigger;

  @Index('IDX_standalone_discovery_runs_status')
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
  diskCount!: number | null;

  @Column({ type: 'int', nullable: true })
  findingsCount!: number | null;

  @Column({ type: 'int', nullable: true })
  blockerCount!: number | null;

  @Column({ type: 'jsonb', default: '[]' })
  warnings!: PhysicalDiscoveryResultV1['warnings'];
}
