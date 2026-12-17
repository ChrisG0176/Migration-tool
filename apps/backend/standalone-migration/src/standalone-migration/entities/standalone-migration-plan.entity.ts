import {
  Entity, PrimaryGeneratedColumn, Column,
  CreateDateColumn, UpdateDateColumn, Index,
} from 'typeorm';
import type { MigrationPhaseStatus, NetworkMapping, RollbackStep, TargetServerSpec } from '@pwt-ms/types';
import type { PlanState } from '@pwt-ms/migration-engine';

@Entity('standalone_migration_plans')
export class StandaloneMigrationPlanEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Index()
  @Column()
  migrationProjectId!: string;

  @Index()
  @Column({ type: 'varchar', nullable: true })
  tenantId?: string | null;

  @Column()
  sourceServerId!: string;

  @Column({ default: 'hyperv' })
  targetType!: string;

  @Column({ type: 'jsonb', default: '{}' })
  targetSpec!: TargetServerSpec;

  @Column({ type: 'jsonb', default: '[]' })
  rolesToMigrate!: string[];

  @Column({ type: 'jsonb', default: '[]' })
  applicationsToMigrate!: string[];

  @Column({ default: 0 })
  estimatedDurationMinutes!: number;

  @Column({ type: 'decimal', precision: 10, scale: 2, nullable: true })
  bandwidthRequiredMbps?: number;

  @Column({ type: 'decimal', precision: 10, scale: 2, default: 0 })
  storageRequiredGb!: number;

  @Column({ type: 'jsonb', default: '[]' })
  networkMapping!: NetworkMapping[];

  @Column({ type: 'jsonb', default: '[]' })
  validationChecks!: string[];

  @Index()
  @Column({ nullable: true })
  executionId?: string;

  @Column({ type: 'jsonb', default: '[]' })
  rollbackPlan!: RollbackStep[];

  @Index()
  @Column({ default: 'pending' })
  status!: MigrationPhaseStatus;

  @Index()
  @Column({ type: 'varchar', default: 'awaiting-approval' })
  engineState!: PlanState;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
