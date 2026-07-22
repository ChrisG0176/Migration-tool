import { IsString, IsOptional } from 'class-validator';
import type { MigrationProjectStatus, MigrationWorkflowPhase } from '@pwt-ms/types';

export class UpdateProjectStatusDto {
  @IsString()
  status!: MigrationProjectStatus;

  @IsOptional()
  @IsString()
  currentPhase?: MigrationWorkflowPhase;
}
