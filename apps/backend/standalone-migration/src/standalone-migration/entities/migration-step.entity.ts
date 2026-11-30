import { Column, Entity, Index, PrimaryGeneratedColumn, Unique } from 'typeorm';

@Entity('standalone_migration_steps')
@Unique('UQ_standalone_migration_steps_plan_ordinal', ['planId', 'ordinal'])
export class MigrationStepEntity {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column() planId!: string;
  @Column({ type: 'integer' }) ordinal!: number;
  @Column() kind!: string;
  @Column({ default: 'pending' }) status!: string;
  @Column({ type: 'integer', default: 0 }) attempt!: number;
  @Column({ type: 'jsonb', nullable: true }) checkpoint!: Record<string, unknown> | null;
  @Column({ type: 'jsonb', nullable: true }) evidence!: Record<string, unknown> | null;
  @Column({ type: 'text', nullable: true }) error!: string | null;
}
