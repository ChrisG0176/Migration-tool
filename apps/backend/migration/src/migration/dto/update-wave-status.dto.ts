// ProWinTech Migration Suite — migration service — update wave status DTO
import { IsIn } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import type { WaveStatus } from '@pwt-ms/types';

const WAVE_STATUSES: WaveStatus[] = [
  'planned',
  'pre-checks',
  'in-progress',
  'post-validation',
  'complete',
  'rolled-back',
  'paused',
];

export class UpdateWaveStatusDto {
  @ApiProperty({ enum: WAVE_STATUSES })
  @IsIn(WAVE_STATUSES)
  status!: WaveStatus;
}
