// ProWinTech Migration Suite — migration service — migration progress entity
import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, Index } from 'typeorm';

@Entity('migration_progress')
export class MigrationProgressEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Index()
  @Column()
  waveId!: string;

  @Column({ default: 0 })
  currentStep!: number;

  @Column({ default: 0 })
  totalSteps!: number;

  @Column({ type: 'decimal', precision: 5, scale: 2, default: 0 })
  percentage!: number;

  @Column({ nullable: true })
  currentOperation?: string;

  @Column({ type: 'jsonb', default: '{}' })
  metadata!: Record<string, unknown>;

  @Column({ nullable: true, type: 'timestamptz' })
  estimatedCompletionAt?: Date;

  @Column({ default: 'in-progress' })
  status!: string;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
