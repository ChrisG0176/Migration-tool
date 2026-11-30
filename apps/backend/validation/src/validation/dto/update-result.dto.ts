// ProWinTech Migration Suite — validation service — update validation result DTO
import { IsIn, IsString, IsOptional, IsInt, Min, IsObject } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { ValidationStatus } from '@pwt-ms/types';

const VALIDATION_STATUSES: ValidationStatus[] = ['pending', 'running', 'passed', 'failed', 'warning', 'skipped'];

export class UpdateResultDto {
  @ApiProperty({ enum: VALIDATION_STATUSES })
  @IsIn(VALIDATION_STATUSES)
  status!: ValidationStatus;

  @ApiProperty() @IsString() result!: string;

  @ApiPropertyOptional() @IsOptional() @IsString() actualValue?: string;

  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) durationMs?: number;

  @ApiPropertyOptional({ type: Object }) @IsOptional() @IsObject() evidence?: Record<string, unknown>;
}
