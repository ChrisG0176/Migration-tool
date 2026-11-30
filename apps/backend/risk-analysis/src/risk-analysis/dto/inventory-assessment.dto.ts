import { IsNumber, IsObject, IsOptional, IsString, IsUUID } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class InventoryAssessmentDto {
  @ApiProperty() @IsUUID() sourceServerId!: string;
  @ApiProperty() @IsUUID() targetHostId!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() targetStoragePath?: string;
  @ApiPropertyOptional({ description: 'Reserved storage growth percentage; defaults to 20.' })
  @IsOptional() @IsNumber() storageGrowthHeadroomPercent?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() requestedVcpu?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() requestedMemoryGb?: number;
  @ApiPropertyOptional({ enum: [1, 2] }) @IsOptional() @IsNumber() requestedGeneration?: 1 | 2;
  @ApiPropertyOptional() @IsOptional() requestedSecureBoot?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() requestedSecureBootTemplate?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() requestedVmConfigVersion?: string;
  @ApiPropertyOptional({ type: 'object', additionalProperties: { type: 'string', nullable: true } })
  @IsOptional() @IsObject() networkMappings?: Record<string, string | null>;
}
