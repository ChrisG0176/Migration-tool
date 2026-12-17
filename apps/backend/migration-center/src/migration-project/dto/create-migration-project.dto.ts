import { IsString, IsOptional, IsArray, IsDateString, IsObject } from 'class-validator';
import type {
  MigrationScenario, MigrationSubScenario, MigrationCategory,
  EnvironmentDescriptor,
} from '@pwt-ms/types';

export class CreateMigrationProjectDto {
  @IsString()
  projectId!: string;

  @IsString()
  name!: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsString()
  scenario!: MigrationScenario;

  @IsString()
  subScenario!: MigrationSubScenario;

  @IsArray()
  categories!: MigrationCategory[];

  // Without a validator these keys are rejected by the global ValidationPipe
  // (forbidNonWhitelisted), so every real create-project body got a 400 (integration finding D3).
  @IsObject()
  sourceEnvironment!: EnvironmentDescriptor;

  @IsObject()
  targetEnvironment!: EnvironmentDescriptor;

  @IsOptional()
  @IsArray()
  assignedEngineerIds?: string[];

  @IsOptional()
  @IsDateString()
  scheduledCutover?: string;
}
