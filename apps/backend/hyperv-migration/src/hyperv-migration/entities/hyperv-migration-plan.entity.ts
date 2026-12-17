import {
  Entity, PrimaryGeneratedColumn, Column,
  CreateDateColumn, UpdateDateColumn, Index,
} from 'typeorm';
import type { HyperVMigrationMethod, MigrationPhaseStatus, StorageMapping, NetworkMapping, RollbackStep } from '@pwt-ms/types';
import type { PlanState } from '@pwt-ms/migration-engine';
import type { HyperVInventorySnapshot } from '../hyperv-inventory-snapshot';

@Entity('hyperv_migration_plans')
export class HyperVMigrationPlanEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Index()
  @Column()
  migrationProjectId!: string;

  @Index()
  @Column({ type: 'varchar', nullable: true })
  tenantId?: string | null;

  @Column()
  sourceHostId!: string;

  @Column()
  targetHostId!: string;

  @Column({ type: 'jsonb', default: '[]' })
  vmIds!: string[];

  @Column({ default: 'live-migration' })
  method!: HyperVMigrationMethod;

  @Column({ type: 'varchar', nullable: true })
  transferPath!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  scheduledStart?: Date;

  @Column({ default: 0 })
  estimatedDurationMinutes!: number;

  @Column({ type: 'jsonb', default: '[]' })
  storageMapping!: StorageMapping[];

  @Column({ type: 'jsonb', default: '[]' })
  networkMapping!: NetworkMapping[];

  /** Sanitized inventory evidence captured when the plan was created. */
  @Column({ type: 'jsonb', nullable: true })
  inventorySnapshot!: HyperVInventorySnapshot | null;

  @Index()
  @Column({ nullable: true })
  executionId?: string;

  @Column({ type: 'jsonb', default: '[]' })
  validationChecks!: string[];

  @Column({ type: 'jsonb', default: '[]' })
  rollbackPlan!: RollbackStep[];

  @Index()
  @Column({ default: 'pending' })
  status!: MigrationPhaseStatus;

  @Index()
  @Column({ default: 'awaiting-approval' })
  engineState!: PlanState;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
