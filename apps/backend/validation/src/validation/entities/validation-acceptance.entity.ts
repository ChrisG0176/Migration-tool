import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/** Durable operator acceptance for a complete pre/post validation suite. */
@Entity('validation_acceptances')
export class ValidationAcceptanceEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Index()
  @Column()
  migrationProjectId!: string;

  @Column()
  actorId!: string;

  @Column({ type: 'jsonb' })
  evidence!: Record<string, unknown>;

  @CreateDateColumn({ type: 'timestamptz' })
  acceptedAt!: Date;
}
