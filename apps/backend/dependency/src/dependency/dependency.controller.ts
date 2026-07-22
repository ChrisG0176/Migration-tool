import { Controller, Get, Post, Param, Body } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { DependencyService } from './dependency.service';
import type { DependencyNode, DependencyEdge } from '@pwt-ms/types';

@ApiTags('dependency')
@ApiBearerAuth()
@Controller('dependency')
export class DependencyController {
  constructor(private readonly service: DependencyService) {}

  @Post(':migrationProjectId/build')
  @ApiOperation({ summary: 'Build dependency graph from nodes and edges' })
  buildGraph(
    @Param('migrationProjectId') migrationProjectId: string,
    @Body() body: { nodes: DependencyNode[]; edges: DependencyEdge[] },
  ) { return this.service.buildGraph(migrationProjectId, body.nodes, body.edges); }

  @Get(':migrationProjectId/latest')
  getLatest(@Param('migrationProjectId') migrationProjectId: string) {
    return this.service.getLatest(migrationProjectId);
  }

  @Get(':migrationProjectId/migration-order')
  @ApiOperation({ summary: 'Get recommended migration wave order based on dependencies' })
  getMigrationOrder(@Param('migrationProjectId') migrationProjectId: string) {
    return this.service.getMigrationOrder(migrationProjectId);
  }
}
