// ProWinTech Migration Suite — discovery service — scan job DTO
import { IsString, IsOptional, IsObject } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import type { DiscoveryMethod } from '@pwt-ms/types';
import { IsSafeDiscoveryTarget } from '../validators/safe-target.validator';

export class CreateScanDto {
  @ApiProperty() @IsString() projectId!: string;
  @ApiProperty() @IsString() method!: DiscoveryMethod;
  @ApiProperty() @IsString() @IsSafeDiscoveryTarget() target!: string;
  @ApiProperty({ required: false }) @IsOptional() @IsObject() credentials?: Record<string, unknown>;
}
