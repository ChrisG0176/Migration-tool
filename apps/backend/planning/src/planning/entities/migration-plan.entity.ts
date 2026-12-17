import {
  Entity, PrimaryGeneratedColumn, Column,
  CreateDateColumn, UpdateDateColumn, Index,
} from 'typeorm';
import type { MigrationPhaseStatus } from '@pwt-ms/types';

@Entity('migration_plans')
export class MigrationPlanEntity {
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
  targetSpec!: Record<string, unknown>;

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
  networkMapping!: unknown[];

  @Column({ type: 'jsonb', default: '[]' })
  validationChecks!: string[];

  @Column({ type: 'jsonb', default: '[]' })
  rollbackPlan!: unknown[];

  @Index()
  @Column({ default: 'pending' })
  status!: MigrationPhaseStatus;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
