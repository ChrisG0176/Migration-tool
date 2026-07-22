// ProWinTech Migration Suite — migration service — wave entity
import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, Index } from 'typeorm';
import type { WaveStatus, RollbackStep } from '@pwt-ms/types';
@Entity('migration_waves')
export class WaveEntity {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column() projectId!: string;
  @Column() waveNumber!: number;
  @Column() name!: string;
  @Index() @Column({ default: 'planned' }) status!: WaveStatus;
  @Column({ nullable: true, type: 'timestamptz' }) plannedCutover?: Date;
  @Column({ nullable: true, type: 'timestamptz' }) actualCutover?: Date;
  @Column({ nullable: true }) assignedEngineerId?: string;
  @Column({ type: 'jsonb', default: '[]' }) rollbackSteps!: RollbackStep[];
  @CreateDateColumn() createdAt!: Date;
  @UpdateDateColumn() updatedAt!: Date;
}
