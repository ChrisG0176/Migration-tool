// ProWinTech Migration Suite — validation service — create validation DTO
import { IsString, IsOptional } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateValidationDto {
  @ApiProperty() @IsString() migrationProjectId!: string;
  @ApiProperty() @IsString() validationType!: string;
  @ApiProperty() @IsString() description!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() taskId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() expectedValue?: string;
}
