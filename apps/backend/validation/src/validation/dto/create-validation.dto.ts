// ProWinTech Migration Suite — validation service — create validation DTO
import { IsIn, IsObject, IsString, IsOptional, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ValidationProbeConfigDto } from './validation-probe-config.dto';

export class CreateValidationDto {
  @ApiProperty() @IsString() migrationProjectId!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() migrationPlanId?: string;
  @ApiPropertyOptional({ enum: ['pre', 'post'] }) @IsOptional() @IsIn(['pre', 'post']) validationPhase?: 'pre' | 'post';
  @ApiProperty() @IsString() validationType!: string;
  @ApiProperty() @IsString() description!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() taskId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() expectedValue?: string;
  @ApiPropertyOptional({ type: ValidationProbeConfigDto })
  @IsOptional() @IsObject() @ValidateNested() @Type(() => ValidationProbeConfigDto)
  probeConfig?: ValidationProbeConfigDto;
}
