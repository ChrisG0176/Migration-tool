import { Controller, Get, Post, Param, Body } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { CurrentTenant, Roles } from '@pwt-ms/auth-guard';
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
    @CurrentTenant() tenantId?: string,
  ) { return tenantId
    ? this.service.buildGraph(migrationProjectId, body.nodes, body.edges, body.connections ?? [], tenantId)
    : this.service.buildGraph(migrationProjectId, body.nodes, body.edges, body.connections ?? []); }

  @Get(':migrationProjectId/latest')
  getLatest(@Param('migrationProjectId') migrationProjectId: string, @CurrentTenant() tenantId?: string) {
    return tenantId ? this.service.getLatest(migrationProjectId, tenantId) : this.service.getLatest(migrationProjectId);
  }

  @Get(':migrationProjectId/migration-order')
  @ApiOperation({ summary: 'Get recommended migration wave order based on dependencies' })
  getMigrationOrder(@Param('migrationProjectId') migrationProjectId: string, @CurrentTenant() tenantId?: string) {
    return tenantId ? this.service.getMigrationOrder(migrationProjectId, tenantId) : this.service.getMigrationOrder(migrationProjectId);
  }
}
