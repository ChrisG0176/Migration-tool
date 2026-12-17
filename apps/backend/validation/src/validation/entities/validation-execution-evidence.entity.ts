import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, Unique } from 'typeorm';
import type { ValidationStatus } from '@pwt-ms/types';

@Entity('validation_execution_evidence')
@Unique('UQ_validation_execution_evidence_execution_check_phase', ['executionId', 'validationId', 'validationPhase'])
export class ValidationExecutionEvidenceEntity {
  @PrimaryGeneratedColumn('uuid') id!: string;

  @Index() @Column() migrationProjectId!: string;
  @Index() @Column({ type: 'varchar', nullable: true }) tenantId?: string | null;
  @Index() @Column() migrationPlanId!: string;
  @Index() @Column() executionId!: string;
  @Column() validationId!: string;
  @Column() validationPhase!: 'pre' | 'post';
  @Column() status!: ValidationStatus;
  @Column({ type: 'text', nullable: true }) result?: string;
  @Column({ type: 'jsonb' }) evidence!: Record<string, unknown>;
  @CreateDateColumn({ type: 'timestamptz' }) observedAt!: Date;
}
