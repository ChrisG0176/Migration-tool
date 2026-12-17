import {
  Entity, PrimaryGeneratedColumn, Column, Unique, ManyToOne, JoinColumn, Index,
  CreateDateColumn, UpdateDateColumn,
} from 'typeorm';
import type { HyperVSwitchInventoryV1 } from '@pwt-ms/types';
import { HyperVHostEntity } from './hyperv-host.entity';

/**
 * Virtual switch of a Hyper-V host (`HyperVSwitchInventoryV1`, IMPLEMENTATION_PLAN §4a).
 * Upserted by (`hostId`, `name`) on each successful discovery; switches that no longer exist
 * on the host are deleted. Deleted with the host (ON DELETE CASCADE).
 */
@Entity('hyperv_switches')
@Unique('UQ_hyperv_switches_host_name', ['hostId', 'name'])
export class HyperVSwitchEntity {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'PK_hyperv_switches' })
  id!: string;

  /** Indexed via the leading column of UQ_hyperv_switches_host_name. */
  @Column({ type: 'uuid' })
  hostId!: string;

  @Index('IDX_hyperv_switches_tenantId')
  @Column({ type: 'varchar', length: 128, nullable: true })
  tenantId!: string | null;

  @ManyToOne(() => HyperVHostEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'hostId', foreignKeyConstraintName: 'FK_hyperv_switches_host' })
  host?: HyperVHostEntity;

  @Column({ type: 'varchar', length: 255 })
  name!: string;

  @Column({ type: 'varchar', length: 16 })
  switchType!: HyperVSwitchInventoryV1['switchType'];

  @Column({ type: 'varchar', length: 512, nullable: true })
  netAdapterDescription!: string | null;

  @Column({ type: 'boolean', nullable: true })
  allowManagementOs!: boolean | null;

  @Column({ type: 'varchar', length: 32, nullable: true })
  bandwidthReservationMode!: string | null;

  @Column({ type: 'uuid', nullable: true })
  lastRunId!: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;
}
