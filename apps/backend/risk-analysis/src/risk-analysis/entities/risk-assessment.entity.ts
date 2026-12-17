import {
  Entity, PrimaryGeneratedColumn, Column,
  CreateDateColumn, Index,
} from 'typeorm';
import type { RiskLevel, RiskFactor } from '@pwt-ms/types';

@Entity('risk_assessments')
export class RiskAssessmentEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Index()
  @Column()
  migrationProjectId!: string;

  @Index()
  @Column({ type: 'varchar', nullable: true })
  tenantId?: string | null;

  @Column({ type: 'decimal', precision: 5, scale: 2, default: 0 })
  overallScore!: number;

  @Column({ default: 'low' })
  overallLevel!: RiskLevel;

  @Column({ type: 'jsonb', default: '[]' })
  factors!: RiskFactor[];

  @Column({ type: 'jsonb', default: '[]' })
  criticalBlockers!: string[];

  @Column({ type: 'jsonb', default: '[]' })
  recommendations!: string[];

  @Column({ type: 'decimal', precision: 5, scale: 2, default: 0 })
  complexityScore!: number;

  @Column({ default: 0 })
  estimatedDowntimeMinutes!: number;

  @Column({ type: 'timestamptz', default: () => 'NOW()' })
  generatedAt!: Date;

  @Column({ default: 'claude' })
  generatedBy!: string;

  @CreateDateColumn()
  createdAt!: Date;
}
