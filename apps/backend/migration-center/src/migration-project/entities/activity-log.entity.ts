import { Entity, PrimaryGeneratedColumn, Column, Index, CreateDateColumn } from 'typeorm';

@Entity('activity_log')
export class ActivityLogEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Index()
  @Column({ nullable: true })
  migrationProjectId?: string;

  @Index()
  @Column({ type: 'varchar', nullable: true })
  tenantId?: string | null;

  @Column({ nullable: true })
  projectName?: string;

  @Column()
  action!: string;

  @Column()
  performedBy!: string;

  @Column({ type: 'text', nullable: true })
  details?: string;

  @Index()
  @CreateDateColumn()
  timestamp!: Date;
}
