import {
  Entity, PrimaryGeneratedColumn, Column, CreateDateColumn,
  UpdateDateColumn, Index,
} from 'typeorm';

@Entity('ad_migrations')
export class AdMigrationEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column()
  projectId!: string;

  @Index()
  @Column({ default: 'planned' })
  status!: string;

  @Column({ nullable: true })
  sourceOu!: string;

  @Column({ nullable: true })
  targetDomain!: string;

  @Column({ default: 0 })
  usersCount!: number;

  @Column({ default: 0 })
  groupsCount!: number;

  @Column({ default: 0 })
  computersCount!: number;

  @Column({ default: 0 })
  gpoPoliciesCount!: number;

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
