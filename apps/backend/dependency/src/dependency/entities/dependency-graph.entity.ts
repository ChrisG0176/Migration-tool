import {
  Entity, PrimaryGeneratedColumn, Column,
  CreateDateColumn, Index,
} from 'typeorm';
import type { DependencyNode, DependencyEdge } from '@pwt-ms/types';

@Entity('dependency_graphs')
export class DependencyGraphEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Index()
  @Column()
  migrationProjectId!: string;

  /** Tenant boundary for graphs created through the authenticated API. */
  @Index()
  @Column({ type: 'varchar', nullable: true })
  tenantId?: string | null;

  @Column({ type: 'jsonb', default: '[]' })
  nodes!: DependencyNode[];

  @Column({ type: 'jsonb', default: '[]' })
  edges!: DependencyEdge[];

  @Column({ type: 'jsonb', default: '[]' })
  circularDependencies!: string[][];

  @Column({ type: 'jsonb', default: '[]' })
  isolatedNodes!: string[];

  @Column({ type: 'timestamptz', default: () => 'NOW()' })
  generatedAt!: Date;

  @CreateDateColumn()
  createdAt!: Date;
}
