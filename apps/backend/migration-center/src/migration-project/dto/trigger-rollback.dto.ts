// Deliberately has no `triggeredBy` field: who triggered the rollback is
// derived from the caller's own authenticated identity (see
// MigrationProjectController), never trusted from the request body.
import { IsString, IsOptional, IsArray } from 'class-validator';
import type { RollbackStep } from '@pwt-ms/types';

export class TriggerRollbackDto {
  @IsString()
  reason!: string;

  @IsOptional()
  @IsString()
  checkpointId?: string;

  @IsOptional()
  @IsArray()
  steps?: RollbackStep[];
}
