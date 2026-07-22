// ProWinTech Migration Suite — migration service — checklist item entity
import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn } from 'typeorm';
@Entity('checklist_items')
export class ChecklistItemEntity {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column() waveId!: string;
  @Column() assetId!: string;
  @Column() check!: string;
  @Column({ default: 'pending' }) status!: 'pending' | 'pass' | 'fail' | 'skip';
  @Column({ nullable: true, type: 'text' }) notes?: string;
  @Column({ nullable: true }) completedBy?: string;
  @CreateDateColumn() createdAt!: Date;
  @UpdateDateColumn() updatedAt!: Date;
}
