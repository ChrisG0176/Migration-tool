// ProWinTech Migration Suite — planning service — generate recommendation DTO
import { IsIn, IsObject } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import type { GenerationType } from '../planning.service';

const GENERATION_TYPES: GenerationType[] = [
  'migration-summary',
  'infrastructure-summary',
  'migration-runbook',
  'rollback-plan',
  'validation-checklist',
  'post-migration-tasks',
  'executive-summary',
  'technical-summary',
];

export class GenerateRecommendationDto {
  @ApiProperty({ enum: GENERATION_TYPES })
  @IsIn(GENERATION_TYPES)
  type!: GenerationType;

  @ApiProperty({ type: 'object' })
  @IsObject()
  params!: Record<string, unknown>;
}
