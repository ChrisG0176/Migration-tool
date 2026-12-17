import {
  Entity, PrimaryGeneratedColumn, Column,
  CreateDateColumn, Index, ManyToOne, JoinColumn,
} from 'typeorm';
import type { MigrationWorkflowPhase } from '@pwt-ms/types';
import { MigrationProjectEntity } from './migration-project.entity';

@Entity('migration_checkpoints')
export class MigrationCheckpointEntity {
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

  @Column()
  label!: string;

  @Column({ type: 'jsonb', default: '{}' })
  stateSnapshot!: Record<string, unknown>;

  @Column()
  createdBy!: string;

  @CreateDateColumn()
  createdAt!: Date;
}
