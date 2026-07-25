// ProWinTech Migration Suite — dns service — schedule TTL reduction DTO
import { IsInt, IsPositive, IsDateString } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class ScheduleTtlDto {
  @ApiProperty() @IsInt() @IsPositive() targetTtl!: number;
  @ApiProperty() @IsDateString() scheduledAt!: string;
}
