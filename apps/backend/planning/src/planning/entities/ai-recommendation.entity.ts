import {
  Entity, PrimaryGeneratedColumn, Column,
  CreateDateColumn, Index,
} from 'typeorm';
import type { AiProvider } from '@pwt-ms/types';

@Entity('ai_recommendations')
export class AiRecommendationEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Index()
  @Column()
  migrationProjectId!: string;

  @Index()
  @Column({ type: 'varchar', nullable: true })
  tenantId?: string | null;

  @Index()
  @Column()
  type!: string;

  @Column()
  title!: string;

  @Column({ type: 'text' })
  contentMd!: string;

  @Column({ default: 'claude' })
  provider!: AiProvider;

  @Column({ default: 0 })
  promptTokens!: number;

  @Column({ default: 0 })
  completionTokens!: number;

  @Column()
  modelUsed!: string;

  @Column({ type: 'timestamptz', default: () => 'NOW()' })
  generatedAt!: Date;

  @Column({ type: 'jsonb', default: '{}' })
  metadata!: Record<string, unknown>;

  @CreateDateColumn()
  createdAt!: Date;
}
