// ProWinTech Migration Suite — dependency service — build graph DTO
import { IsArray, IsOptional } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import type { DependencyNode, DependencyEdge, DependencyConnectionObservation } from '@pwt-ms/types';

export class BuildGraphDto {
  @ApiProperty({ type: 'array', items: { type: 'object' } })
  @IsArray()
  nodes!: DependencyNode[];

  @ApiProperty({ type: 'array', items: { type: 'object' } })
  @IsArray()
  edges!: DependencyEdge[];

  @ApiProperty({ required: false, type: 'array', items: { type: 'object' } })
  @IsOptional()
  @IsArray()
  connections?: DependencyConnectionObservation[];
}
