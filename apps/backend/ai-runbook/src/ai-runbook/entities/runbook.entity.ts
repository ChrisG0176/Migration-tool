import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity('runbooks')
export class RunbookEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column()
  projectId!: string;

  @Column()
  title!: string;

  @Column({ type: 'text' })
  content!: string;

  @Column({ type: 'jsonb', default: [] })
  assetIds!: string[];

  @Column({ default: 'claude' })
  aiProvider!: string;

  @Column({ default: 0 })
  promptTokens!: number;

  @Column({ default: 0 })
  completionTokens!: number;

  @Column({ default: 'draft' })
  status!: string; // draft | approved | archived

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
