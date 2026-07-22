import {
  Entity, PrimaryGeneratedColumn, Column,
  CreateDateColumn, UpdateDateColumn, Index,
} from 'typeorm';
import type { HyperVVirtualSwitch, HyperVStoragePool } from '@pwt-ms/types';

@Entity('hyperv_hosts')
export class HyperVHostEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Index()
  @Column()
  migrationProjectId!: string;

  @Index()
  @Column()
  hostname!: string;

  @Column()
  ipAddress!: string;

  @Column({ nullable: true })
  fqdn?: string;

  @Column()
  osVersion!: string;

  @Column()
  osBuild!: string;

  @Column({ default: 1 })
  cpuSockets!: number;

  @Column({ default: 1 })
  cpuCoresPerSocket!: number;

  @Column({ default: 1 })
  cpuLogicalProcessors!: number;

  @Column()
  cpuModel!: string;

  @Column({ type: 'decimal', precision: 10, scale: 2, default: 0 })
  totalRamGb!: number;

  @Column({ type: 'decimal', precision: 10, scale: 2, default: 0 })
  freeRamGb!: number;

  @Column()
  hypervVersion!: string;

  @Column({ nullable: true })
  clusterId?: string;

  @Column({ nullable: true })
  clusterName?: string;

  @Column({ default: false })
  scvmmManaged!: boolean;

  @Column({ default: 1 })
  numaNodes!: number;

  @Column({ type: 'jsonb', default: '[]' })
  virtualSwitches!: HyperVVirtualSwitch[];

  @Column({ type: 'jsonb', default: '[]' })
  storagePools!: HyperVStoragePool[];

  @Column({ default: 0 })
  totalVMs!: number;

  @Column({ default: 0 })
  runningVMs!: number;

  @Column({ type: 'timestamptz', default: () => 'NOW()' })
  discoveredAt!: Date;

  @Column({ type: 'jsonb', default: '{}' })
  metadata!: Record<string, unknown>;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
