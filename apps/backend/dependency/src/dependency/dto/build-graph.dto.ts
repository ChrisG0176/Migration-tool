// ProWinTech Migration Suite — dependency service — build graph DTO
import { IsArray } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import type { DependencyNode, DependencyEdge } from '@pwt-ms/types';

export class BuildGraphDto {
  @ApiProperty({ type: 'array', items: { type: 'object' } })
  @IsArray()
  nodes!: DependencyNode[];

  @ApiProperty({ type: 'array', items: { type: 'object' } })
  @IsArray()
  edges!: DependencyEdge[];
}
