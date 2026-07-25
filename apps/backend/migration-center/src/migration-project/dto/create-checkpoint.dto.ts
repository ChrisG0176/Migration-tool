// Deliberately has no `createdBy` field: who created the checkpoint is
// derived from the caller's own authenticated identity (see
// MigrationProjectController), never trusted from the request body.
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
}
