// ProWinTech Migration Suite — migration service — wave-asset junction entity
import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, Index } from 'typeorm';
import type { WaveStatus, CheckResult } from '@pwt-ms/types';
@Entity('wave_assets')
export class WaveAssetEntity {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column() waveId!: string;
  @Column() assetId!: string;
  @Column({ default: 'planned' }) migrationStatus!: WaveStatus;
  @Column({ type: 'jsonb', default: '[]' }) preCheckResults!: CheckResult[];
  @Column({ type: 'jsonb', default: '[]' }) postCheckResults!: CheckResult[];
  @Column({ nullable: true, type: 'text' }) notes?: string;
  @CreateDateColumn() createdAt!: Date;
  @UpdateDateColumn() updatedAt!: Date;
}
