// ProWinTech Migration Suite — validation service — bulk-create check item DTO
import { IsString, IsOptional } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class BulkCheckItemDto {
  @ApiProperty() @IsString() validationType!: string;
  @ApiProperty() @IsString() description!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() taskId?: string;
}
