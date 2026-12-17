import {
  Entity, PrimaryGeneratedColumn, Column, Index, ManyToOne, JoinColumn, CreateDateColumn,
} from 'typeorm';
import type { HyperVVmNicInventoryV1 } from '@pwt-ms/types';
import { HyperVVMEntity } from './hyperv-vm.entity';

/**
 * One network adapter of a Hyper-V VM (`HyperVVmNicInventoryV1`, IMPLEMENTATION_PLAN §4a).
 * Rows of a VM are replaced on each successful discovery of its host; the VM row itself is
 * stable (ADR-012). Deleted with the VM (ON DELETE CASCADE).
 */
@Entity('hyperv_vm_nics')
export class HyperVVmNicEntity {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'PK_hyperv_vm_nics' })
  id!: string;

  @Index('IDX_hyperv_vm_nics_vmId')
  @Column({ type: 'uuid' })
  vmId!: string;

  @Index('IDX_hyperv_vm_nics_tenantId')
  @Column({ type: 'varchar', length: 128, nullable: true })
  tenantId!: string | null;

  @ManyToOne(() => HyperVVMEntity, (vm) => vm.nics, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'vmId', foreignKeyConstraintName: 'FK_hyperv_vm_nics_vm' })
  vm?: HyperVVMEntity;

  @Column({ type: 'varchar', length: 255 })
  name!: string;

  @Column({ type: 'varchar', length: 255, nullable: true })
  switchName!: string | null;

  @Column({ type: 'varchar', length: 32, nullable: true })
  macAddress!: string | null;

  @Column({ type: 'boolean', nullable: true })
  isStaticMac!: boolean | null;

  @Column({ type: 'varchar', length: 16, nullable: true })
  vlanMode!: HyperVVmNicInventoryV1['vlanMode'];

  @Column({ type: 'int', nullable: true })
  vlanId!: number | null;

  @Column({ type: 'jsonb', default: '[]' })
  ipAddresses!: string[];

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;
}
