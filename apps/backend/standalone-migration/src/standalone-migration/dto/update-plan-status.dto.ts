// ProWinTech Migration Suite — standalone-migration service — update plan status DTO
import { IsIn } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import type { MigrationPhaseStatus } from '@pwt-ms/types';

const PHASE_STATUSES: MigrationPhaseStatus[] = [
  'pending',
  'in-progress',
  'completed',
  'failed',
  'paused',
  'cancelled',
  'rolled-back',
];

export class UpdatePlanStatusDto {
  @ApiProperty({ enum: PHASE_STATUSES })
  @IsIn(PHASE_STATUSES)
  status!: MigrationPhaseStatus;
}
