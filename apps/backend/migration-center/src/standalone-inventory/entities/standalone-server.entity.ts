import {
  Entity, PrimaryGeneratedColumn, Column,
  CreateDateColumn, UpdateDateColumn, Index,
} from 'typeorm';
import type {
  ServerOsType, ServerDisk, ServerNetworkInterface,
  InstalledSoftware, RunningService, ScheduledTask,
  ServerCertificate, LocalUser, LocalGroup, NetworkShare,
  PrinterInfo, IisConfig, SqlInstance,
} from '@pwt-ms/types';

@Entity('standalone_servers')
export class StandaloneServerEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Index()
  @Column()
  migrationProjectId!: string;

  @Index()
  @Column()
  hostname!: string;

  @Column({ nullable: true })
  fqdn?: string;

  @Column({ type: 'jsonb', default: '[]' })
  ipAddresses!: string[];

  @Column({ type: 'jsonb', default: '[]' })
  macAddresses!: string[];

  @Index()
  @Column({ default: 'windows' })
  osType!: ServerOsType;

  @Column()
  osName!: string;

  @Column()
  osVersion!: string;

  @Column({ nullable: true })
  osBuild?: string;

  @Column()
  cpuModel!: string;

  @Column({ default: 1 })
  cpuCores!: number;

  @Column({ default: 1 })
  cpuLogicalProcessors!: number;

  @Column({ type: 'decimal', precision: 10, scale: 2, default: 0 })
  totalRamGb!: number;

  @Column({ type: 'decimal', precision: 10, scale: 2, default: 0 })
  totalDiskGb!: number;

  @Column({ type: 'jsonb', default: '[]' })
  disks!: ServerDisk[];

  @Column({ type: 'jsonb', default: '[]' })
  networkInterfaces!: ServerNetworkInterface[];

  @Column({ type: 'jsonb', default: '[]' })
  windowsRoles!: string[];

  @Column({ type: 'jsonb', default: '[]' })
  windowsFeatures!: string[];

  @Column({ type: 'jsonb', default: '[]' })
  installedSoftware!: InstalledSoftware[];

  @Column({ type: 'jsonb', default: '[]' })
  runningServices!: RunningService[];

  @Column({ type: 'jsonb', default: '[]' })
  scheduledTasks!: ScheduledTask[];

  @Column({ type: 'jsonb', default: '[]' })
  certificates!: ServerCertificate[];

  @Column({ type: 'jsonb', default: '[]' })
  localUsers!: LocalUser[];

  @Column({ type: 'jsonb', default: '[]' })
  localGroups!: LocalGroup[];

  @Column({ type: 'jsonb', default: '[]' })
  networkShares!: NetworkShare[];

  @Column({ type: 'jsonb', default: '[]' })
  printers!: PrinterInfo[];

  @Column({ type: 'jsonb', nullable: true })
  iisConfig?: IisConfig;

  @Column({ type: 'jsonb', default: '[]' })
  sqlInstances!: SqlInstance[];

  @Column({ nullable: true })
  domain?: string;

  @Column({ default: false })
  domainJoined!: boolean;

  @Column({ type: 'timestamptz', default: () => 'NOW()' })
  discoveredAt!: Date;

  @Column({ type: 'jsonb', default: '{}' })
  metadata!: Record<string, unknown>;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
