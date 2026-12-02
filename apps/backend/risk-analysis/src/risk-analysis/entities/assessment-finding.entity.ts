import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import type { AssessmentResult, AssessmentSeverity } from '@pwt-ms/types';

/** One immutable, normalized finding produced by a deterministic assessment. */
@Entity('assessment_findings')
export class AssessmentFindingEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Index()
  @Column()
  assessmentId!: string;

  @Column()
  ruleId!: string;

  @Column({ type: 'integer' })
  ruleVersion!: number;

  @Column()
  result!: AssessmentResult;

  @Column()
  severity!: AssessmentSeverity;

  @Column()
  title!: string;

  @Column({ type: 'text' })
  explanation!: string;

  @Column({ type: 'jsonb' })
  evidence!: Record<string, unknown>;

  @Column({ type: 'jsonb' })
  correctiveActions!: string[];

  @Column({ type: 'varchar', nullable: true })
  ref!: string | null;
}
