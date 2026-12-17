import {
  Entity, PrimaryGeneratedColumn, Column,
  CreateDateColumn, UpdateDateColumn, Index, ManyToOne, JoinColumn,
} from 'typeorm';
import type { MigrationTaskStatus } from '@pwt-ms/types';
import { MigrationProjectEntity } from './migration-project.entity';

@Entity('migration_tasks')
export class MigrationTaskEntity {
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
  phaseId!: string;

  @Column()
  title!: string;

  @Column({ type: 'text', nullable: true })
  description?: string;

  @Index()
  @Column({ default: 'pending' })
  status!: MigrationTaskStatus;

  @Column({ nullable: true })
  assignedEngineerId?: string;

  @Column({ default: 0 })
  priority!: number;

  @Column({ type: 'jsonb', default: '[]' })
  dependsOnTaskIds!: string[];

  @Column({ nullable: true })
  estimatedMinutes?: number;

  @Column({ nullable: true })
  actualMinutes?: number;

  @Column({ type: 'timestamptz', nullable: true })
  startedAt?: Date;

  @Column({ type: 'timestamptz', nullable: true })
  completedAt?: Date;

  @Column({ type: 'text', nullable: true })
  errorMessage?: string;

  @Column({ default: 0 })
  retryCount!: number;

  @Column({ type: 'jsonb', default: '{}' })
  metadata!: Record<string, unknown>;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
