// ProWinTech Migration Suite — risk-analysis service — risk analysis request DTO
import { IsString, IsArray, IsNumber, IsBoolean } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import type { MigrationScenario, MigrationSubScenario } from '@pwt-ms/types';

export class MigrationRiskAnalysisDto {
  @ApiProperty() @IsString() projectName!: string;
  @ApiProperty() @IsString() scenario!: MigrationScenario;
  @ApiProperty() @IsString() subScenario!: MigrationSubScenario;

  @ApiProperty({ type: 'array', items: { type: 'object' } })
  @IsArray()
  assets!: Array<{ hostname: string; assetType: string; roles: string[]; criticality: string }>;

  @ApiProperty({ type: 'array', items: { type: 'object' } })
  @IsArray()
  dependencies!: Array<{ source: string; target: string; type: string }>;

  @ApiProperty() @IsNumber() estimatedDowntimeMinutes!: number;
  @ApiProperty() @IsBoolean() hasProductionTraffic!: boolean;
  @ApiProperty() @IsBoolean() hasClusteredServices!: boolean;
  @ApiProperty() @IsBoolean() hasExternalDependencies!: boolean;
}
