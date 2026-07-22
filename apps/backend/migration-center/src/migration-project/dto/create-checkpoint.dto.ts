import { IsString, IsOptional, IsObject } from 'class-validator';
import type { MigrationWorkflowPhase } from '@pwt-ms/types';

export class CreateCheckpointDto {
  @IsString()
  phase!: MigrationWorkflowPhase;

  @IsString()
  label!: string;

  @IsOptional()
  @IsObject()
  stateSnapshot?: Record<string, unknown>;

  @IsString()
  createdBy!: string;
}
