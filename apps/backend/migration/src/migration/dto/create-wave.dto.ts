// ProWinTech Migration Suite — migration service — create wave DTO
import { IsString, IsNumber, IsOptional, IsDateString, IsUUID } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
export class CreateWaveDto {
  @ApiProperty() @IsString() projectId!: string;
  @ApiProperty() @IsNumber() waveNumber!: number;
  @ApiProperty() @IsString() name!: string;
  @ApiProperty({ required: false }) @IsOptional() @IsDateString() plannedCutover?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() assignedEngineerId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsUUID() idempotencyKey?: string;
}
