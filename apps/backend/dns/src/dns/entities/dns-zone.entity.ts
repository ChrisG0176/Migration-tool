// ProWinTech Migration Suite — dns service — DNS zone entity
import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, Index } from 'typeorm';
import type { DnsProvider, DnsRecord } from '@pwt-ms/types';
@Entity('dns_zones')
export class DnsZoneEntity {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column() projectId!: string;
  @Column() zoneName!: string;
  @Column() provider!: DnsProvider;
  @Column({ type: 'jsonb', default: '[]' }) sourceRecords!: DnsRecord[];
  @Column({ type: 'jsonb', default: '[]' }) targetRecords!: DnsRecord[];
  @Column({ nullable: true }) ttlOriginal?: number;
  @Column({ nullable: true }) ttlReduced?: number;
  @Column({ default: 'imported' }) status!: string;
  @CreateDateColumn() createdAt!: Date;
  @UpdateDateColumn() updatedAt!: Date;
}
