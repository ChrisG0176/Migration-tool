import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

@Entity('standalone_plan_events')
export class PlanEventEntity {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column() planId!: string;
  @Column({ type: 'varchar', nullable: true }) fromState!: string | null;
  @Column() toState!: string;
  @Column() eventType!: string;
  @Column({ type: 'varchar', nullable: true }) actorId!: string | null;
  @Column({ type: 'jsonb', default: '{}' }) details!: Record<string, unknown>;
  @CreateDateColumn() createdAt!: Date;
}
