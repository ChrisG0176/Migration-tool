// ProWinTech Migration Suite — planning service — create migration plan DTO
//
// migrationProjectId and status are always set server-side (see
// PlanningController.createPlan / PlanningService.createPlan) and are
// deliberately not accepted here.
import { IsString, IsOptional, IsObject, IsArray, IsNumber } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreatePlanDto {
  @ApiProperty() @IsString() sourceServerId!: string;

  @ApiPropertyOptional({ default: 'hyperv' }) @IsOptional() @IsString()
  targetType?: string;

  @ApiPropertyOptional() @IsOptional() @IsObject() targetSpec?: Record<string, unknown>;
  @ApiPropertyOptional() @IsOptional() @IsArray() rolesToMigrate?: string[];
  @ApiPropertyOptional() @IsOptional() @IsArray() applicationsToMigrate?: string[];
  @ApiPropertyOptional() @IsOptional() @IsNumber() estimatedDurationMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() bandwidthRequiredMbps?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() storageRequiredGb?: number;
  @ApiPropertyOptional() @IsOptional() @IsArray() networkMapping?: unknown[];
  @ApiPropertyOptional() @IsOptional() @IsArray() validationChecks?: string[];
  @ApiPropertyOptional() @IsOptional() @IsArray() rollbackPlan?: unknown[];
}
