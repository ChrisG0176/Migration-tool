import {
  Entity,
  PrimaryColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity('user_profiles')
export class UserProfileEntity {
  /** Keycloak subject (UUID) — used as the primary key */
  @PrimaryColumn({ type: 'varchar' })
  id!: string;

  @Column({ unique: true, type: 'varchar' })
  email!: string;

  @Column({ nullable: true, type: 'varchar' })
  displayName!: string | null;

  @Column({ default: 'en', type: 'varchar' })
  locale!: string;

  /** Roles: admin | engineer | viewer */
  @Column({ default: 'engineer', type: 'varchar' })
  role!: string;

  @Column({ type: 'jsonb', default: [] })
  projectIds!: string[];

  @Column({ type: 'timestamptz', nullable: true })
  lastLoginAt!: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;
}
