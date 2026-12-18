import {
  Entity, PrimaryGeneratedColumn, Column,
  CreateDateColumn, UpdateDateColumn, Index,
} from 'typeorm';
import type { ValidationStatus } from '@pwt-ms/types';

@Entity('migration_validations')
export class MigrationValidationEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Index()
  @Column()
  migrationProjectId!: string;

  @Index()
  @Column({ type: 'varchar', nullable: true })
  tenantId?: string | null;

  @Index()
  @Column({ nullable: true })
  migrationPlanId?: string;

  @Column({ nullable: true })
  validationPhase?: 'pre' | 'post';

  @Column({ nullable: true })
  executionId?: string;

  @Column({ nullable: true })
  taskId?: string;

  @Column()
  validationType!: string;

  @Column({ type: 'text' })
  description!: string;

  @Index()
  @Column({ default: 'pending' })
  status!: ValidationStatus;

  @Column({ type: 'text', nullable: true })
  result?: string;

  @Column({ type: 'text', nullable: true })
  expectedValue?: string;

  @Column({ type: 'text', nullable: true })
  actualValue?: string;

  @Column({ type: 'jsonb', nullable: true })
  evidence?: Record<string, unknown>;

  /** Explicit probe input; never use free-form descriptions as executable configuration. */
  @Column({ type: 'jsonb', nullable: true })
  probeConfig?: object;

  @Column({ type: 'timestamptz', nullable: true })
  runAt?: Date;

  @Column({ nullable: true })
  durationMs?: number;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
