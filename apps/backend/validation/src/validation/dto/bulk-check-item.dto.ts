// ProWinTech Migration Suite — validation service — bulk-create check item DTO
import { IsObject, IsString, IsOptional, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ValidationProbeConfigDto } from './validation-probe-config.dto';

export class BulkCheckItemDto {
  @ApiProperty() @IsString() validationType!: string;
  @ApiProperty() @IsString() description!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() taskId?: string;
  @ApiPropertyOptional({ type: ValidationProbeConfigDto })
  @IsOptional() @IsObject() @ValidateNested() @Type(() => ValidationProbeConfigDto)
  probeConfig?: ValidationProbeConfigDto;
}
