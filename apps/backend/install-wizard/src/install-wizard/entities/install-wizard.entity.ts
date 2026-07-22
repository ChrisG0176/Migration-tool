import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';

export interface WizardStep {
  stepNumber: number;
  title: string;
  description: string;
  commands: string[];
  validationCheck?: string;
  completed: boolean;
}

@Entity('install_wizards')
export class InstallWizardEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column()
  projectId!: string;

  @Column()
  softwareName!: string;

  @Column({ nullable: true })
  version!: string;

  @Column({ default: 'windows' })
  targetOs!: string;

  @Column({ type: 'jsonb', default: [] })
  steps!: WizardStep[];

  @Column({ default: 0 })
  currentStep!: number;

  @Column({ default: 'not-started' })
  status!: string;

  @Column({ nullable: true })
  exportUrl!: string;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;

  @Column({ type: 'timestamptz', nullable: true })
  completedAt!: Date;
}
