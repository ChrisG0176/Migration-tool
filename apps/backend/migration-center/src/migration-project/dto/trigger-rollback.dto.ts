import { IsString, IsOptional, IsArray } from 'class-validator';
import type { RollbackStep } from '@pwt-ms/types';

export class TriggerRollbackDto {
  @IsString()
  triggeredBy!: string;

  @IsString()
  reason!: string;

  @IsOptional()
  @IsString()
  checkpointId?: string;

  @IsOptional()
  @IsArray()
  steps?: RollbackStep[];
}
