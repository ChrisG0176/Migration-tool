import { IsString, IsArray, IsOptional, IsNumber, IsDateString } from 'class-validator';
import type { HyperVMigrationMethod, StorageMapping, NetworkMapping } from '@pwt-ms/types';

export class CreateHyperVPlanDto {
  @IsString()
  migrationProjectId!: string;

  @IsString()
  sourceHostId!: string;

  @IsString()
  targetHostId!: string;

  @IsArray()
  vmIds!: string[];

  @IsString()
  method!: HyperVMigrationMethod;

  @IsOptional()
  @IsString()
  transferPath?: string;

  @IsOptional()
  @IsDateString()
  scheduledStart?: string;

  @IsOptional()
  @IsNumber()
  estimatedDurationMinutes?: number;

  @IsOptional()
  @IsArray()
  storageMapping?: StorageMapping[];

  @IsOptional()
  @IsArray()
  networkMapping?: NetworkMapping[];
}
