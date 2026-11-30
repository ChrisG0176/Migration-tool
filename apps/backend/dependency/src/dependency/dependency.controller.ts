import { Controller, Get, Post, Param, Body } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { Roles } from '@pwt-ms/auth-guard';
import { DependencyService } from './dependency.service';
import { BuildGraphDto } from './dto/build-graph.dto';

@ApiTags('dependency')
@ApiBearerAuth()
@Controller('dependency')
export class DependencyController {
  constructor(private readonly service: DependencyService) {}

  @Post(':migrationProjectId/build')
  @Roles('admin', 'engineer')
  @ApiOperation({ summary: 'Build dependency graph from nodes and edges' })
  buildGraph(
    @Param('migrationProjectId') migrationProjectId: string,
    @Body() body: BuildGraphDto,
  ) { return this.service.buildGraph(migrationProjectId, body.nodes, body.edges, body.connections ?? []); }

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
