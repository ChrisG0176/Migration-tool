import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

@Entity('standalone_plan_approvals')
export class PlanApprovalEntity {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column() planId!: string;
  @Column() approverId!: string;
  @Column() role!: string;
  @Column({ type: 'timestamptz' }) approvedAt!: Date;
  @Column() planHash!: string;
}
