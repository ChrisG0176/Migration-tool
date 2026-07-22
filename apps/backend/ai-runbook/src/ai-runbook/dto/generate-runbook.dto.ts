import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsNotEmpty,
  IsArray,
  IsOptional,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

export class RunbookAssetDto {
  @ApiProperty({ description: 'Hostname of the asset' })
  @IsString()
  @IsNotEmpty()
  hostname!: string;

  @ApiProperty({ description: 'Type of asset (e.g. server, vm, container)' })
  @IsString()
  @IsNotEmpty()
  assetType!: string;

  @ApiProperty({ description: 'Roles assigned to the asset', type: [String] })
  @IsArray()
  @IsString({ each: true })
  roles!: string[];
}

export class GenerateRunbookDto {
  @ApiProperty({ description: 'Project identifier the runbook belongs to' })
  @IsString()
  @IsNotEmpty()
  projectId!: string;

  @ApiProperty({ description: 'Human-readable title for the runbook' })
  @IsString()
  @IsNotEmpty()
  title!: string;

  @ApiPropertyOptional({
    description: 'List of asset IDs to include in the runbook',
    type: [String],
  })
  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  assetIds?: string[];

  @ApiPropertyOptional({
    description: 'Description of the migration wave this runbook covers',
  })
  @IsString()
  @IsOptional()
  waveDescription?: string;

  @ApiPropertyOptional({
    description: 'Additional context or instructions to guide AI generation',
  })
  @IsString()
  @IsOptional()
  additionalContext?: string;

  @ApiPropertyOptional({
    description: 'Structured asset details to provide richer AI context',
    type: [RunbookAssetDto],
  })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RunbookAssetDto)
  @IsOptional()
  assets?: RunbookAssetDto[];
}
