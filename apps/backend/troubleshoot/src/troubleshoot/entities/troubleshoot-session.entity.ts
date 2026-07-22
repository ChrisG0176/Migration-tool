import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';

export interface SessionMessage {
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
}

@Entity('troubleshoot_sessions')
export class TroubleshootSessionEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column()
  projectId!: string;

  @Column()
  title!: string;

  @Column({ type: 'text', nullable: true })
  description!: string;

  @Column({ type: 'jsonb', default: [] })
  assetIds!: string[];

  @Column({ type: 'jsonb', default: [] })
  messages!: SessionMessage[];

  @Column({ type: 'text', nullable: true })
  resolution!: string;

  @Column({ default: 'open' })
  status!: string;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
