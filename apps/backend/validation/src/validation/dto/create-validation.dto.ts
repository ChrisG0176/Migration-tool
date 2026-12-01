// ProWinTech Migration Suite — validation service — create validation DTO
import { IsIn, IsString, IsOptional } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateValidationDto {
  @ApiProperty() @IsString() migrationProjectId!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() migrationPlanId?: string;
  @ApiPropertyOptional({ enum: ['pre', 'post'] }) @IsOptional() @IsIn(['pre', 'post']) validationPhase?: 'pre' | 'post';
  @ApiProperty() @IsString() validationType!: string;
  @ApiProperty() @IsString() description!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() taskId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() expectedValue?: string;
}
