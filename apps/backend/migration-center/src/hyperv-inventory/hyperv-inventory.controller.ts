import { Controller, Get, Post, Body, Query } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { Roles } from '@pwt-ms/auth-guard';
import { HyperVInventoryService } from './hyperv-inventory.service';
import { DiscoverHyperVDto } from './dto/discover-hyperv.dto';

@ApiTags('hyperv-inventory')
@ApiBearerAuth()
@Controller('hyperv-inventory')
export class HyperVInventoryController {
  constructor(private readonly service: HyperVInventoryService) {}

  @Post('discover')
  @Roles('admin', 'engineer')
  @ApiOperation({ summary: 'Trigger Hyper-V host discovery via WinRM' })
  discover(@Body() dto: DiscoverHyperVDto) {
    return this.service.enqueueDiscovery(dto);
  }

  @Post('discover/sync')
  @Roles('admin', 'engineer')
  @ApiOperation({ summary: 'Synchronously discover a Hyper-V host (blocking)' })
  discoverSync(@Body() dto: DiscoverHyperVDto) {
    return this.service.discoverAndPersist(dto);
  }

  @Get('hosts')
  @ApiOperation({ summary: 'List all discovered Hyper-V hosts' })
  getHosts(@Query('migrationProjectId') migrationProjectId: string) {
    return this.service.getHosts(migrationProjectId);
  }

  @Get('vms')
  @ApiOperation({ summary: 'List all discovered Hyper-V VMs' })
  getVMs(
    @Query('migrationProjectId') migrationProjectId: string,
    @Query('hostId') hostId?: string,
  ) {
    return this.service.getVMs(migrationProjectId, hostId);
  }

  @Get('clusters')
  @ApiOperation({ summary: 'List all discovered Hyper-V clusters' })
  getClusters(@Query('migrationProjectId') migrationProjectId: string) {
    return this.service.getClusters(migrationProjectId);
  }
}
