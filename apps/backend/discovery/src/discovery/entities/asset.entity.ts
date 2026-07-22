// ProWinTech Migration Suite — discovery service — asset entity
import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, Index } from 'typeorm';
import type { AssetType, DiscoveryMethod, AssetMetadata } from '@pwt-ms/types';

@Entity('assets')
export class AssetEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Index()
  @Column()
  projectId!: string;

  @Column()
  hostname!: string;

  @Column()
  ipAddress!: string;

  @Column({ nullable: true })
  macAddress?: string;

  @Column()
  assetType!: AssetType;

  @Column()
  discoverySource!: DiscoveryMethod;

  @Column({ type: 'jsonb', default: '{}' })
  metadata!: AssetMetadata;

  @Column({ type: 'jsonb', default: '[]' })
  tags!: string[];

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
