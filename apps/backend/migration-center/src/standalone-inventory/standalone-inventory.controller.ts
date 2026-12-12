import {
  Body, Controller, DefaultValuePipe, Delete, Get, Headers, HttpCode, HttpStatus, Param, ParseIntPipe, ParseUUIDPipe,
  Patch, Post, Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentTenant, CurrentUser, Roles, type JwtPayload } from '@pwt-ms/auth-guard';
import { StandaloneInventoryService, type PhysicalTestConnectionResponse } from './standalone-inventory.service';
import { UpsertStandaloneServerDto } from './dto/upsert-standalone-server.dto';
import { ListPhysicalServersQueryDto, RegisterPhysicalServerDto, UpdatePhysicalServerDto } from './dto/server.dto';
import type { PhysicalDiscoveryRunView, PhysicalServerDetailView, PhysicalServerView } from './standalone-inventory.views';

/**
 * Physical server registration, discovery and inventory (`/migration-center/standalone-inventory`,
 * IMPLEMENTATION_PLAN §4b, backlog M2-05). Reads are open to every authenticated role; mutating
 * routes carry @Roles (ADR-011). No response ever contains a secret.
 *
 * Route order matters: the static `servers` / `runs` / `summary` routes are declared before the
 * legacy `/:id` routes.
 */
@ApiTags('standalone-inventory')
@ApiBearerAuth()
@Controller('standalone-inventory')
export class StandaloneInventoryController {
  constructor(private readonly service: StandaloneInventoryService) {}

  // ─── Servers ────────────────────────────────────────────────────────────
  @Post('servers')
  @Roles('admin', 'engineer')
  @ApiOperation({ summary: 'Register a physical server (201; connectionStatus unknown until tested/discovered). 400 on credential kind / target policy, 409 on duplicate address' })
  registerServer(
    @Body() dto: RegisterPhysicalServerDto,
    @CurrentUser() user: JwtPayload,
    @Headers('x-request-id') requestId?: string,
    @CurrentTenant() tenantId?: string,
  ): Promise<PhysicalServerView> {
    return tenantId ? this.service.registerServer(dto, user, requestId, tenantId) : this.service.registerServer(dto, user, requestId);
  }

  @Get('servers')
  @ApiOperation({ summary: 'List physical servers: summary columns, connectionStatus, blockerCount, finding counts' })
  listServers(@Query() query: ListPhysicalServersQueryDto, @CurrentTenant() tenantId?: string): Promise<PhysicalServerView[]> {
    return tenantId ? this.service.listServers(query, tenantId) : this.service.listServers(query);
  }

  @Get('servers/:id')
  @ApiOperation({ summary: 'One physical server with inventory, findings and lastRunId' })
  getServerDetail(@Param('id', ParseUUIDPipe) id: string, @CurrentTenant() tenantId?: string): Promise<PhysicalServerDetailView> {
    return tenantId ? this.service.getServerDetail(id, tenantId) : this.service.getServerDetail(id);
  }

  @Patch('servers/:id')
  @Roles('admin', 'engineer')
  @ApiOperation({ summary: 'Update connection settings (address, port, credential, WinRM, sudo). resetHostKey: admin only (403 otherwise), audited' })
  updateServer(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePhysicalServerDto,
    @CurrentUser() user: JwtPayload,
    @Headers('x-request-id') requestId?: string,
    @CurrentTenant() tenantId?: string,
  ): Promise<PhysicalServerView> {
    return tenantId ? this.service.updateServer(id, dto, user, requestId, tenantId) : this.service.updateServer(id, dto, user, requestId);
  }

  @Delete('servers/:id')
  @Roles('admin')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Remove the server and its run history from the inventory (nothing on the server is changed)' })
  removeServer(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: JwtPayload,
    @Headers('x-request-id') requestId?: string,
    @CurrentTenant() tenantId?: string,
  ): Promise<void> {
    return tenantId ? this.service.removeServer(id, user, requestId, tenantId) : this.service.removeServer(id, user, requestId);
  }

  @Post('servers/:id/test-connection')
  @Roles('admin', 'engineer')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Synchronous read-only connection test (30 s); records a test-connection run. Linux: pins the SSH host key on first success' })
  testConnection(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: JwtPayload,
    @Headers('x-request-id') requestId?: string,
    @CurrentTenant() tenantId?: string,
  ): Promise<PhysicalTestConnectionResponse> {
    return tenantId ? this.service.testConnection(id, user, requestId, tenantId) : this.service.testConnection(id, user, requestId);
  }

  @Post('servers/:id/discover')
  @Roles('admin', 'engineer')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Queue a read-only discovery of the server; returns the run id' })
  discoverServer(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: JwtPayload,
    @Headers('x-request-id') requestId?: string,
    @CurrentTenant() tenantId?: string,
  ): Promise<{ runId: string }> {
    return tenantId ? this.service.enqueueDiscovery(id, 'manual', user, requestId, tenantId) : this.service.enqueueDiscovery(id, 'manual', user, requestId);
  }

  @Get('servers/:id/runs')
  @ApiOperation({ summary: 'Discovery / test-connection runs of a server, newest first' })
  @ApiQuery({ name: 'limit', required: false })
  listRuns(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('limit', new DefaultValuePipe(50), ParseIntPipe) limit: number,
    @CurrentTenant() tenantId?: string,
  ): Promise<PhysicalDiscoveryRunView[]> {
    return tenantId ? this.service.listRuns(id, limit, tenantId) : this.service.listRuns(id, limit);
  }

  // ─── Runs ───────────────────────────────────────────────────────────────
  @Get('runs/:runId')
  @ApiOperation({ summary: 'One run with status, typed error, warnings, versions, counts and timings' })
  getRun(@Param('runId', ParseUUIDPipe) runId: string, @CurrentTenant() tenantId?: string): Promise<PhysicalDiscoveryRunView> {
    return tenantId ? this.service.getRun(runId, tenantId) : this.service.getRun(runId);
  }

  // ─── Legacy (deprecated, kept for one release) ───────────────────────────
  /** @deprecated Use POST /servers + POST /servers/:id/discover. */
  @Post()
  @Roles('admin', 'engineer')
  @ApiOperation({ summary: 'DEPRECATED: add or update a server record manually', deprecated: true })
  upsert(
    @Query('migrationProjectId') migrationProjectId: string,
    @Body() data: UpsertStandaloneServerDto,
    @CurrentUser() user?: JwtPayload,
    @CurrentTenant() tenantId?: string,
  ) {
    return tenantId ? this.service.upsert(migrationProjectId, data, user, tenantId) : this.service.upsert(migrationProjectId, data, user);
  }

  /** @deprecated Use GET /servers. */
  @Get()
  @ApiOperation({ summary: 'DEPRECATED: list server records', deprecated: true })
  getServers(
    @Query('migrationProjectId') migrationProjectId: string,
    @Query('osType') osType?: string,
    @CurrentTenant() tenantId?: string,
  ) {
    return tenantId ? this.service.getServers(migrationProjectId, osType, tenantId) : this.service.getServers(migrationProjectId, osType);
  }

  /** @deprecated Use GET /servers. */
  @Get('summary')
  @ApiOperation({ summary: 'DEPRECATED: inventory summary', deprecated: true })
  getSummary(@Query('migrationProjectId') migrationProjectId: string, @CurrentTenant() tenantId?: string) {
    return tenantId ? this.service.getInventorySummary(migrationProjectId, tenantId) : this.service.getInventorySummary(migrationProjectId);
  }

  /** @deprecated Use GET /servers/:id. */
  @Get(':id')
  @ApiOperation({ summary: 'DEPRECATED: get a server record by id', deprecated: true })
  getServer(@Param('id') id: string, @CurrentTenant() tenantId?: string) {
    return tenantId ? this.service.getServer(id, tenantId) : this.service.getServer(id);
  }

  /** @deprecated Use DELETE /servers/:id. */
  @Delete(':id')
  @Roles('admin')
  @ApiOperation({ summary: 'DEPRECATED: remove a server record from the inventory', deprecated: true })
  deleteServer(
    @Param('id') id: string,
    @CurrentUser() user?: JwtPayload,
    @Headers('x-request-id') requestId?: string,
    @CurrentTenant() tenantId?: string,
  ) {
    return tenantId ? this.service.deleteServer(id, user, requestId, tenantId) : this.service.deleteServer(id, user, requestId);
  }
}
