import {
  Body, Controller, Delete, Get, Headers, HttpCode, HttpStatus, Param, ParseIntPipe, ParseUUIDPipe,
  Patch, Post, Query, DefaultValuePipe,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentTenant, CurrentUser, Roles, type JwtPayload } from '@pwt-ms/auth-guard';
import {
  HyperVInventoryService,
  type TestConnectionResponse,
} from './hyperv-inventory.service';
import { DiscoverHyperVDto } from './dto/discover-hyperv.dto';
import { ListHyperVVmsQueryDto, RegisterHyperVHostDto, UpdateHyperVHostDto } from './dto/host.dto';
import type {
  HyperVDiscoveryRunView, HyperVHostView, HyperVSwitchView, HyperVVmDetailView, HyperVVmListItemView,
} from './hyperv-inventory.views';

/**
 * Hyper-V host registration, discovery and inventory (`/migration-center/hyperv-inventory`,
 * IMPLEMENTATION_PLAN §4/§4a, backlog M1-06). Reads are open to every authenticated role;
 * mutating routes carry @Roles (ADR-011). No response ever contains a secret.
 */
@ApiTags('hyperv-inventory')
@ApiBearerAuth()
@Controller('hyperv-inventory')
export class HyperVInventoryController {
  constructor(private readonly service: HyperVInventoryService) {}

  // ─── Hosts ──────────────────────────────────────────────────────────────
  @Post('hosts')
  @Roles('admin', 'engineer')
  @ApiOperation({ summary: 'Register a Hyper-V host (201; connectionStatus unknown until tested/discovered)' })
  registerHost(
    @Body() dto: RegisterHyperVHostDto,
    @CurrentUser() user: JwtPayload,
    @Headers('x-request-id') requestId?: string,
    @CurrentTenant() tenantId?: string,
  ): Promise<HyperVHostView> {
    return tenantId ? this.service.registerHost(dto, user, requestId, tenantId) : this.service.registerHost(dto, user, requestId);
  }

  @Get('hosts')
  @ApiOperation({ summary: 'List registered Hyper-V hosts' })
  @ApiQuery({ name: 'migrationProjectId', required: false })
  listHosts(@Query('migrationProjectId', new ParseUUIDPipe({ optional: true })) migrationProjectId?: string, @CurrentTenant() tenantId?: string): Promise<HyperVHostView[]> {
    return tenantId ? this.service.listHosts(migrationProjectId, tenantId) : this.service.listHosts(migrationProjectId);
  }

  @Get('hosts/:id')
  @ApiOperation({ summary: 'Get one Hyper-V host with status, capabilities and storage' })
  getHost(@Param('id', ParseUUIDPipe) id: string, @CurrentTenant() tenantId?: string): Promise<HyperVHostView> {
    return tenantId ? this.service.getHost(id, tenantId) : this.service.getHost(id);
  }

  @Patch('hosts/:id')
  @Roles('admin', 'engineer')
  @ApiOperation({ summary: 'Update registration settings (address, role, credential, WinRM)' })
  updateHost(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateHyperVHostDto,
    @CurrentUser() user: JwtPayload,
    @Headers('x-request-id') requestId?: string,
    @CurrentTenant() tenantId?: string,
  ): Promise<HyperVHostView> {
    return tenantId ? this.service.updateHost(id, dto, user, requestId, tenantId) : this.service.updateHost(id, dto, user, requestId);
  }

  @Delete('hosts/:id')
  @Roles('admin')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Remove the host and its inventory records (nothing on the host is changed)' })
  deleteHost(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: JwtPayload,
    @Headers('x-request-id') requestId?: string,
    @CurrentTenant() tenantId?: string,
  ): Promise<void> {
    return tenantId ? this.service.deleteHost(id, user, requestId, tenantId) : this.service.deleteHost(id, user, requestId);
  }

  @Post('hosts/:id/test-connection')
  @Roles('admin', 'engineer')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Synchronous connection + Hyper-V role check (30 s); records a test-connection run' })
  testConnection(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: JwtPayload,
    @Headers('x-request-id') requestId?: string,
    @CurrentTenant() tenantId?: string,
  ): Promise<TestConnectionResponse> {
    return tenantId ? this.service.testConnection(id, user, requestId, tenantId) : this.service.testConnection(id, user, requestId);
  }

  @Post('hosts/:id/discover')
  @Roles('admin', 'engineer')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Queue a read-only discovery of the host; returns the run id' })
  discoverHost(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: JwtPayload,
    @Headers('x-request-id') requestId?: string,
    @CurrentTenant() tenantId?: string,
  ): Promise<{ runId: string }> {
    return tenantId ? this.service.enqueueDiscovery(id, 'manual', user, requestId, tenantId) : this.service.enqueueDiscovery(id, 'manual', user, requestId);
  }

  @Get('hosts/:id/runs')
  @ApiOperation({ summary: 'Discovery / test-connection runs of a host, newest first' })
  @ApiQuery({ name: 'limit', required: false })
  listRuns(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('limit', new DefaultValuePipe(50), ParseIntPipe) limit: number,
    @CurrentTenant() tenantId?: string,
  ): Promise<HyperVDiscoveryRunView[]> {
    return tenantId ? this.service.listRuns(id, limit, tenantId) : this.service.listRuns(id, limit);
  }

  @Get('hosts/:id/switches')
  @ApiOperation({ summary: 'Virtual switches of a host' })
  listSwitches(@Param('id', ParseUUIDPipe) id: string, @CurrentTenant() tenantId?: string): Promise<HyperVSwitchView[]> {
    return tenantId ? this.service.listSwitches(id, tenantId) : this.service.listSwitches(id);
  }

  // ─── Runs ───────────────────────────────────────────────────────────────
  @Get('runs/:runId')
  @ApiOperation({ summary: 'One run with status, error, warnings, versions and timings' })
  getRun(@Param('runId', ParseUUIDPipe) runId: string, @CurrentTenant() tenantId?: string): Promise<HyperVDiscoveryRunView> {
    return tenantId ? this.service.getRun(runId, tenantId) : this.service.getRun(runId);
  }

  // ─── VMs ────────────────────────────────────────────────────────────────
  @Get('vms')
  @ApiOperation({ summary: 'List VMs by hostId or migrationProjectId; presence=present (default) | missing | all. Items carry diskCount/totalDiskVirtualGb, not disks[]' })
  listVms(@Query() query: ListHyperVVmsQueryDto, @CurrentTenant() tenantId?: string): Promise<HyperVVmListItemView[]> {
    return tenantId ? this.service.listVms(query, tenantId) : this.service.listVms(query);
  }

  @Get('vms/:id')
  @ApiOperation({ summary: 'One VM with disks, NICs, firmware and lastRunId' })
  getVm(@Param('id', ParseUUIDPipe) id: string, @CurrentTenant() tenantId?: string): Promise<HyperVVmDetailView> {
    return tenantId ? this.service.getVm(id, tenantId) : this.service.getVm(id);
  }

  @Get('clusters')
  @ApiOperation({ summary: 'List Hyper-V clusters of a project' })
  getClusters(@Query('migrationProjectId', ParseUUIDPipe) migrationProjectId: string, @CurrentTenant() tenantId?: string) {
    return tenantId ? this.service.getClusters(migrationProjectId, tenantId) : this.service.getClusters(migrationProjectId);
  }

  // ─── Legacy (deprecated, kept for one release) ───────────────────────────
  /** @deprecated Use POST /hosts + POST /hosts/:id/discover. */
  @Post('discover')
  @Roles('admin', 'engineer')
  @ApiOperation({ summary: 'DEPRECATED: register the host if needed, then queue discovery', deprecated: true })
  discover(
    @Body() dto: DiscoverHyperVDto,
    @CurrentUser() user: JwtPayload,
    @Headers('x-request-id') requestId?: string,
    @CurrentTenant() tenantId?: string,
  ) {
    return tenantId ? this.service.legacyDiscover(dto, user, requestId, tenantId) : this.service.legacyDiscover(dto, user, requestId);
  }

  /** @deprecated Use POST /hosts + POST /hosts/:id/discover and poll GET /runs/:runId. */
  @Post('discover/sync')
  @Roles('admin', 'engineer')
  @ApiOperation({ summary: 'DEPRECATED: register the host if needed, then discover inline (blocking)', deprecated: true })
  discoverSync(
    @Body() dto: DiscoverHyperVDto,
    @CurrentUser() user: JwtPayload,
    @Headers('x-request-id') requestId?: string,
    @CurrentTenant() tenantId?: string,
  ) {
    return tenantId ? this.service.legacyDiscoverSync(dto, user, requestId, tenantId) : this.service.legacyDiscoverSync(dto, user, requestId);
  }
}
