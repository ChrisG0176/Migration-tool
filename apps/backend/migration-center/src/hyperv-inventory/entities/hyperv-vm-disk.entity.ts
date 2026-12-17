import {
  Entity, PrimaryGeneratedColumn, Column, Index, ManyToOne, JoinColumn, CreateDateColumn,
} from 'typeorm';
import type { HyperVVmDiskInventoryV1 } from '@pwt-ms/types';
import { HyperVVMEntity } from './hyperv-vm.entity';

/**
 * One virtual disk of a Hyper-V VM (`HyperVVmDiskInventoryV1`, IMPLEMENTATION_PLAN §4a).
 * Rows of a VM are replaced on each successful discovery of its host; the VM row itself is
 * stable (ADR-012). Deleted with the VM (ON DELETE CASCADE).
 */
@Entity('hyperv_vm_disks')
export class HyperVVmDiskEntity {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'PK_hyperv_vm_disks' })
  id!: string;

  @Index('IDX_hyperv_vm_disks_vmId')
  @Column({ type: 'uuid' })
  vmId!: string;

  @Index('IDX_hyperv_vm_disks_tenantId')
  @Column({ type: 'varchar', length: 128, nullable: true })
  tenantId!: string | null;

  @ManyToOne(() => HyperVVMEntity, (vm) => vm.disks, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'vmId', foreignKeyConstraintName: 'FK_hyperv_vm_disks_vm' })
  vm?: HyperVVMEntity;

  @Column({ type: 'varchar', length: 8 })
  controllerType!: HyperVVmDiskInventoryV1['controllerType'];

  @Column({ type: 'int' })
  controllerNumber!: number;

  @Column({ type: 'int' })
  controllerLocation!: number;

  /** NULL for pass-through disks. */
  @Column({ type: 'text', nullable: true })
  path!: string | null;

  @Column({ type: 'boolean' })
  isPassThrough!: boolean;

  @Column({ type: 'varchar', length: 16 })
  format!: HyperVVmDiskInventoryV1['format'];

  @Column({ type: 'varchar', length: 16 })
  vhdType!: HyperVVmDiskInventoryV1['vhdType'];

  @Column({ type: 'decimal', precision: 10, scale: 2, nullable: true })
  virtualSizeGb!: number | null;

  @Column({ type: 'decimal', precision: 10, scale: 2, nullable: true })
  fileSizeGb!: number | null;

  @Column({ type: 'text', nullable: true })
  parentPath!: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;
}
