// ProWinTech Migration Suite — standalone-migration service — create plan DTO
import { IsString, IsIn, IsObject, IsOptional, IsArray, IsNumber } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { TargetServerSpec, NetworkMapping } from '@pwt-ms/types';

const TARGET_TYPES = ['physical', 'vmware', 'hyperv', 'azure', 'aws', 'gcp', 'datacenter'] as const;
type TargetType = (typeof TARGET_TYPES)[number];

export class CreateStandalonePlanDto {
  @ApiProperty() @IsString() migrationProjectId!: string;
  @ApiProperty() @IsString() sourceServerId!: string;

  @ApiProperty({ enum: TARGET_TYPES })
  @IsIn(TARGET_TYPES)
  targetType!: TargetType;

  @ApiProperty({ type: 'object' }) @IsObject() targetSpec!: TargetServerSpec;

  @ApiPropertyOptional() @IsOptional() @IsArray() rolesToMigrate?: string[];
  @ApiPropertyOptional() @IsOptional() @IsArray() applicationsToMigrate?: string[];
  @ApiPropertyOptional() @IsOptional() @IsNumber() estimatedDurationMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() bandwidthRequiredMbps?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() storageRequiredGb?: number;
  @ApiPropertyOptional() @IsOptional() @IsArray() networkMapping?: NetworkMapping[];
}
