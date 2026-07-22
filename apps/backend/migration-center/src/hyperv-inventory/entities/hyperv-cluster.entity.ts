import {
  Entity, PrimaryGeneratedColumn, Column,
  CreateDateColumn, UpdateDateColumn, Index,
} from 'typeorm';

@Entity('hyperv_clusters')
export class HyperVClusterEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Index()
  @Column()
  migrationProjectId!: string;

  @Column()
  clusterName!: string;

  @Column({ nullable: true })
  fqdn?: string;

  @Column({ default: 0 })
  nodeCount!: number;

  @Column({ type: 'jsonb', default: '[]' })
  nodeIds!: string[];

  @Column({ type: 'jsonb', default: '[]' })
  csvPaths!: string[];

  @Column({ default: 'Node Majority' })
  quorumType!: string;

  @Column({ default: 0 })
  totalCpuCores!: number;

  @Column({ type: 'decimal', precision: 10, scale: 2, default: 0 })
  totalRamGb!: number;

  @Column({ default: 0 })
  totalVMs!: number;

  @Column({ type: 'timestamptz', default: () => 'NOW()' })
  discoveredAt!: Date;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
