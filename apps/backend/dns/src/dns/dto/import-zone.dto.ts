// ProWinTech Migration Suite — dns service — import zone DTO
import { IsString, IsEnum } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import type { DnsProvider } from '@pwt-ms/types';
export class ImportZoneDto {
  @ApiProperty() @IsString() projectId!: string;
  @ApiProperty() @IsString() zoneName!: string;
  @ApiProperty() @IsString() provider!: DnsProvider;
  @ApiProperty({ required: false }) credentials?: Record<string, unknown>;
}
