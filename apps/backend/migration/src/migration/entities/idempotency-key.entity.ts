// ProWinTech Migration Suite — migration service — idempotency key entity
import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, Index } from 'typeorm';

@Entity('idempotency_keys')
export class IdempotencyKeyEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Index()
  @Column({ unique: true })
  key!: string;

  @Column()
  operation!: string;

  @Column({ type: 'jsonb' })
  response!: Record<string, unknown>;

  @Column({ default: 'completed' })
  status!: string;

  @Column({ type: 'timestamptz', nullable: true })
  expiresAt?: Date;

  @CreateDateColumn()
  createdAt!: Date;
}
