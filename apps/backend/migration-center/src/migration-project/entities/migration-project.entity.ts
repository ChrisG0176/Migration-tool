import {
  Entity, PrimaryGeneratedColumn, Column,
  CreateDateColumn, UpdateDateColumn, Index,
} from 'typeorm';
import type {
  MigrationScenario, MigrationSubScenario, MigrationCategory,
  MigrationProjectStatus, MigrationWorkflowPhase,
  EnvironmentDescriptor, RiskLevel,
} from '@pwt-ms/types';

@Entity('migration_projects')
export class MigrationProjectEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Index()
  @Column()
  projectId!: string;

  /** Null is retained only for legacy records pending tenant assignment. */
  @Index()
  @Column({ type: 'varchar', nullable: true })
  tenantId?: string;

  @Column()
  name!: string;

  @Column({ type: 'text', nullable: true })
  description?: string;

  @Index()
  @Column({ default: 'onprem-to-onprem' })
  scenario!: MigrationScenario;

  @Column({ default: 'physical-to-physical' })
  subScenario!: MigrationSubScenario;

  @Column({ type: 'jsonb', default: '[]' })
  categories!: MigrationCategory[];

  @Index()
  @Column({ default: 'draft' })
  status!: MigrationProjectStatus;

  @Column({ default: 'discovery' })
  currentPhase!: MigrationWorkflowPhase;

  @Column({ type: 'jsonb', default: '{}' })
  sourceEnvironment!: EnvironmentDescriptor;

  @Column({ type: 'jsonb', default: '{}' })
  targetEnvironment!: EnvironmentDescriptor;

  @Column({ type: 'jsonb', default: '[]' })
  assignedEngineerIds!: string[];

  @Column({ type: 'timestamptz', nullable: true })
  scheduledCutover?: Date;

  @Column({ nullable: true })
  estimatedDowntimeMinutes?: number;

  @Column({ nullable: true })
  riskLevel?: RiskLevel;

  @Column({ type: 'decimal', precision: 5, scale: 2, nullable: true })
  riskScore?: number;

  @Column({ type: 'jsonb', default: '{}' })
  metadata!: Record<string, unknown>;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
