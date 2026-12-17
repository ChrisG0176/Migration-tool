import {
  Entity, PrimaryGeneratedColumn, Column,
  CreateDateColumn, UpdateDateColumn, Index, ManyToOne, JoinColumn,
} from 'typeorm';
import type { RollbackStep } from '@pwt-ms/types';
import { MigrationProjectEntity } from './migration-project.entity';

@Entity('migration_rollbacks')
export class MigrationRollbackEntity {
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

  @Column({ nullable: true })
  checkpointId?: string;

  @Column()
  triggeredBy!: string;

  @Column({ type: 'text' })
  reason!: string;

  @Column({ default: 'pending' })
  status!: 'pending' | 'in-progress' | 'completed' | 'failed';

  @Column({ type: 'jsonb', default: '[]' })
  steps!: RollbackStep[];

  @Column({ type: 'timestamptz', nullable: true })
  startedAt?: Date;

  @Column({ type: 'timestamptz', nullable: true })
  completedAt?: Date;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
