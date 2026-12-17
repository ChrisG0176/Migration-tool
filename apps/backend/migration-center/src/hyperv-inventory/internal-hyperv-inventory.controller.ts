import { Controller, Get, Header, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { InternalRoute } from '@pwt-ms/internal-auth';
import { HyperVInventoryService, type HostSnapshot, type VmSnapshot } from './hyperv-inventory.service';

/**
 * Internal inventory snapshots for planners (M4/M5):
 * `GET /migration-center/internal/inventory/hyperv/hosts/:id` and `.../vms/:id`.
 * HMAC only (`@InternalRoute()`); the gateway never forwards `/internal/*`. No secrets.
 */
@ApiExcludeController()
@InternalRoute()
@Controller('internal/inventory/hyperv')
export class InternalHyperVInventoryController {
  constructor(private readonly service: HyperVInventoryService) {}

  @Get('hosts/:id')
  @Header('Cache-Control', 'no-store')
  getHost(@Param('id', ParseUUIDPipe) id: string, @Query('tenantId') tenantId?: string): Promise<HostSnapshot> {
    return tenantId ? this.service.getHostSnapshot(id, tenantId) : this.service.getHostSnapshot(id);
  }

  @Get('vms/:id')
  @Header('Cache-Control', 'no-store')
  getVm(@Param('id', ParseUUIDPipe) id: string, @Query('tenantId') tenantId?: string): Promise<VmSnapshot> {
    return tenantId ? this.service.getVmSnapshot(id, tenantId) : this.service.getVmSnapshot(id);
  }
}
