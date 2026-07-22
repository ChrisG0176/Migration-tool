// ProWinTech Migration Suite — topology service — snapshot entity
import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, Index } from 'typeorm';
import type { TopologyGraph, SnapshotType } from '@pwt-ms/types';

@Entity('topology_snapshots')
export class TopologySnapshotEntity {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column() projectId!: string;
  @Column() label!: string;
  @Column({ type: 'jsonb', default: '{}' }) graphData!: TopologyGraph;
  @Column({ default: 'checkpoint' }) snapshotType!: SnapshotType;
  @CreateDateColumn() createdAt!: Date;
}
