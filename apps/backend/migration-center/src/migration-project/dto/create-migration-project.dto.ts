import { IsString, IsOptional, IsArray, IsDateString } from 'class-validator';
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

  sourceEnvironment!: EnvironmentDescriptor;
  targetEnvironment!: EnvironmentDescriptor;

  @IsOptional()
  @IsArray()
  assignedEngineerIds?: string[];

  @IsOptional()
  @IsDateString()
  scheduledCutover?: string;
}
