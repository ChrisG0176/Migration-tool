import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';

@Entity('vm_migrations')
export class VmMigrationEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column()
  projectId!: string;

  @Index()
  @Column({ default: 'planned' })
  status!: string;

  @Column({ type: 'jsonb', default: {} })
  sourceVm!: {
    hostname: string;
    hypervisor: 'vmware' | 'hyperv' | 'kvm' | 'other';
    cpuCount: number;
    ramGb: number;
    diskGb: number;
    osType: string;
  };

  @Column({ type: 'jsonb', default: {} })
  targetSpec!: {
    provider: 'aws' | 'azure' | 'gcp' | 'bare-metal';
    region?: string;
    instanceType?: string;
  };

  @Column({ nullable: true })
  estimatedDowntimeMinutes!: number;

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
