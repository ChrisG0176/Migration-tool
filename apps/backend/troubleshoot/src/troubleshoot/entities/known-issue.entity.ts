import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity('known_issues')
export class KnownIssueEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'text' })
  symptom!: string;

  @Column({ type: 'text' })
  resolution!: string;

  @Column({ type: 'jsonb', default: [] })
  affectedAssetTypes!: string[];

  @Column({ type: 'jsonb', default: [] })
  tags!: string[];

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
