import {
  Entity, PrimaryGeneratedColumn, Column, Check, Unique, OneToMany,
  CreateDateColumn, UpdateDateColumn, Index, ManyToOne, JoinColumn,
} from 'typeorm';
import type {
  HyperVGeneration, HyperVVMState, HyperVReplicationState,
  HyperVVmFirmwareV1, ServerOsType,
} from '@pwt-ms/types';
import { HyperVHostEntity } from './hyperv-host.entity';
import { HyperVVmDiskEntity } from './hyperv-vm-disk.entity';
import { HyperVVmNicEntity } from './hyperv-vm-nic.entity';

export const HYPERV_VM_PRESENCE = ['present', 'missing'] as const;
export type HyperVVmPresence = (typeof HYPERV_VM_PRESENCE)[number];

/**
 * Hyper-V VM inventory (IMPLEMENTATION_PLAN §4a, ADR-012).
 *
 * Identity is stable: unique on (`hostId`, `vmId`) where `vmId` is the Hyper-V VMId GUID.
 * Sync upserts on that key and marks vanished VMs `presence='missing'`; rows are never
 * deleted and re-created. Disks and NICs live in hyperv_vm_disks / hyperv_vm_nics.
 * `memoryDynamicMin`/`memoryDynamicMax` map to the contract's `memoryMinimumGb`/`memoryMaximumGb`.
 */
@Entity('hyperv_vms')
@Unique('UQ_hyperv_vms_host_vmid', ['hostId', 'vmId'])
@Check('CHK_hyperv_vms_presence', `"presence" IN ('present', 'missing')`)
export class HyperVVMEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Index('IDX_hyperv_vms_migrationProjectId')
  @Column()
  migrationProjectId!: string;

  @Index('IDX_hyperv_vms_tenantId')
  @Column({ type: 'varchar', length: 128, nullable: true })
  tenantId!: string | null;

  @Index('IDX_hyperv_vms_hostId')
  @Column({ type: 'uuid' })
  hostId!: string;

  @ManyToOne(() => HyperVHostEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'hostId', foreignKeyConstraintName: 'FK_hyperv_vms_host' })
  host!: HyperVHostEntity;

  @OneToMany(() => HyperVVmDiskEntity, (d) => d.vm)
  disks?: HyperVVmDiskEntity[];

  @OneToMany(() => HyperVVmNicEntity, (n) => n.vm)
  nics?: HyperVVmNicEntity[];

  @Column({ nullable: true })
  clusterId?: string;

  @Column()
  vmName!: string;

  /** Hyper-V VMId GUID. */
  @Column()
  vmId!: string;

  @Column({ default: 'gen2' })
  generation!: HyperVGeneration;

  /** Plain VARCHAR, no CHECK: unmapped Hyper-V states are stored as `'unknown'` (§4a amendment). */
  @Index('IDX_hyperv_vms_state')
  @Column({ type: 'varchar' })
  state!: HyperVVMState;

  // ── Sync bookkeeping ──────────────────────────────────────────────────────
  @Column({ type: 'varchar', length: 16, default: 'present' })
  presence!: HyperVVmPresence;

  @Column({ type: 'timestamptz', nullable: true })
  lastSeenAt!: Date | null;

  @Column({ type: 'uuid', nullable: true })
  lastRunId!: string | null;

  /** `{}` on rows that predate M1 discovery; a full `HyperVVmFirmwareV1` afterwards. */
  @Column({ type: 'jsonb', default: '{}' })
  firmware!: Partial<HyperVVmFirmwareV1>;

  @Column({ type: 'varchar', nullable: true })
  configurationVersion!: string | null;

  @Column({ default: 1 })
  cpuCount!: number;

  @Column({ type: 'boolean', nullable: true })
  processorCompatibilityMode!: boolean | null;

  @Column({ type: 'boolean', nullable: true })
  dynamicMemoryEnabled!: boolean | null;

  /** NULL when the adapter could not read it; never an invented 0 (migration 1794700800000). */
  @Column({ type: 'decimal', precision: 10, scale: 2, nullable: true })
  memoryAssignedGb!: number | null;

  @Column({ type: 'decimal', precision: 10, scale: 2, nullable: true })
  memoryStartupGb!: number | null;

  @Column({ type: 'decimal', precision: 10, scale: 2, nullable: true })
  memoryDemandGb?: number;

  /** Contract field `memoryMinimumGb`. */
  @Column({ type: 'decimal', precision: 10, scale: 2, nullable: true })
  memoryDynamicMin?: number;

  /** Contract field `memoryMaximumGb`. */
  @Column({ type: 'decimal', precision: 10, scale: 2, nullable: true })
  memoryDynamicMax?: number;

  @Column({ type: 'bigint', nullable: true })
  uptime?: number;

  @Column({ nullable: true })
  integrationServicesVersion?: string;

  /** NULL when Get-VMSnapshot failed (with a warning); never an invented 0 (migration 1794614400000). */
  @Column({ type: 'int', nullable: true })
  checkpointCount!: number | null;

  /** Plain VARCHAR, no CHECK, no default: unmapped replication states are stored as `'unknown'`. */
  @Column({ type: 'varchar' })
  replicationState!: HyperVReplicationState;

  @Column({ nullable: true })
  replicationHealth?: string;

  @Column({ type: 'boolean', nullable: true })
  isClustered!: boolean | null;

  @Column({ nullable: true })
  guestOsType?: ServerOsType;

  /** Guest-reported (KVP); NULL when integration services are off. */
  @Column({ type: 'varchar', nullable: true })
  guestOsName!: string | null;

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
