import {
  Entity, PrimaryGeneratedColumn, Column,
  CreateDateColumn, UpdateDateColumn, Index, ManyToOne, JoinColumn,
} from 'typeorm';
import type { MigrationWorkflowPhase, MigrationPhaseStatus } from '@pwt-ms/types';
import { MigrationProjectEntity } from './migration-project.entity';

@Entity('migration_phases')
export class MigrationPhaseEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Index()
  @Column()
  migrationProjectId!: string;

  @Index()
  @Column({ type: 'varchar', nullable: true })
  tenantId?: string | null;

  @ManyToOne(() => MigrationProjectEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'migrationProjectId' })
  migrationProject!: MigrationProjectEntity;

  @Column()
  phase!: MigrationWorkflowPhase;

  @Index()
  @Column({ default: 'pending' })
  status!: MigrationPhaseStatus;

  @Column({ type: 'timestamptz', nullable: true })
  startedAt?: Date;

  @Column({ type: 'timestamptz', nullable: true })
  completedAt?: Date;

  @Column({ nullable: true })
  durationMinutes?: number;

  @Column({ type: 'text', nullable: true })
  notes?: string;

  @Column({ default: 0 })
  completionPercent!: number;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
