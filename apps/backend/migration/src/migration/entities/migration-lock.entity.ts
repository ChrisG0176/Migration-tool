// ProWinTech Migration Suite — migration service — migration lock entity
import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, Index } from 'typeorm';

@Entity('migration_locks')
export class MigrationLockEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Index()
  @Column({ unique: true })
  resource!: string;

  @Column()
  lockedBy!: string;

  @Column({ type: 'timestamptz' })
  expiresAt!: Date;

  @Column({ default: 'active' })
  status!: string;

  @CreateDateColumn()
  createdAt!: Date;
}
