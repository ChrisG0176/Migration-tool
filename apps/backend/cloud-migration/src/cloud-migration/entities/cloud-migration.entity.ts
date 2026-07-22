import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';

@Entity('cloud_migrations')
export class CloudMigrationEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column()
  projectId!: string;

  @Index()
  @Column({ default: 'planned' })
  status!: string; // planned | in-progress | complete | failed | on-hold

  @Column()
  cloudProvider!: string; // aws | azure | gcp

  @Column({ default: 'lift-and-shift' })
  migrationStrategy!: string; // lift-and-shift | replatform | refactor

  @Column({ type: 'jsonb', default: [] })
  resourceGroups!: string[];

  @Column({ type: 'decimal', precision: 10, scale: 2, nullable: true })
  estimatedMonthlyCost!: number;

  @Column({ type: 'text', nullable: true })
  notes!: string;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;

  @Column({ type: 'timestamptz', nullable: true })
  startedAt!: Date;

  @Column({ type: 'timestamptz', nullable: true })
  completedAt!: Date;
}
