import {
  Entity, PrimaryGeneratedColumn, Column,
  CreateDateColumn, UpdateDateColumn, Index, ManyToOne, JoinColumn,
} from 'typeorm';
import type {
  HyperVGeneration, HyperVVMState, HyperVReplicationState,
  HyperVVirtualDisk, HyperVNetworkAdapter, ServerOsType,
} from '@pwt-ms/types';
import { HyperVHostEntity } from './hyperv-host.entity';

@Entity('hyperv_vms')
export class HyperVVMEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Index()
  @Column()
  migrationProjectId!: string;

  @Index()
  @Column()
  hostId!: string;

  @ManyToOne(() => HyperVHostEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'hostId' })
  host!: HyperVHostEntity;

  @Column({ nullable: true })
  clusterId?: string;

  @Column()
  vmName!: string;

  @Column()
  vmId!: string;

  @Column({ default: 'gen2' })
  generation!: HyperVGeneration;

  @Index()
  @Column({ default: 'stopped' })
  state!: HyperVVMState;

  @Column({ default: 1 })
  cpuCount!: number;

  @Column({ type: 'decimal', precision: 10, scale: 2, default: 0 })
  memoryAssignedGb!: number;

  @Column({ type: 'decimal', precision: 10, scale: 2, nullable: true })
  memoryDemandGb?: number;

  @Column({ type: 'decimal', precision: 10, scale: 2, nullable: true })
  memoryDynamicMin?: number;

  @Column({ type: 'decimal', precision: 10, scale: 2, nullable: true })
  memoryDynamicMax?: number;

  @Column({ type: 'bigint', nullable: true })
  uptime?: number;

  @Column({ nullable: true })
  integrationServicesVersion?: string;

  @Column({ default: 0 })
  checkpointCount!: number;

  @Column({ default: 'not-replicating' })
  replicationState!: HyperVReplicationState;

  @Column({ nullable: true })
  replicationHealth?: string;

  @Column({ type: 'jsonb', default: '[]' })
  virtualDisks!: HyperVVirtualDisk[];

  @Column({ type: 'jsonb', default: '[]' })
  networkAdapters!: HyperVNetworkAdapter[];

  @Column({ nullable: true })
  guestOsType?: ServerOsType;

  @Column({ nullable: true })
  guestOsVersion?: string;

  @Column({ type: 'jsonb', default: '[]' })
  ipAddresses!: string[];

  @Column({ type: 'text', nullable: true })
  notes?: string;

  @Column({ type: 'timestamptz', default: () => 'NOW()' })
  discoveredAt!: Date;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
