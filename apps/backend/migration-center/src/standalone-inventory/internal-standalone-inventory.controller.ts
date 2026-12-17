import { Controller, Get, Header, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { InternalRoute } from '@pwt-ms/internal-auth';
import { StandaloneInventoryService, type PhysicalServerSnapshot } from './standalone-inventory.service';

/**
 * Internal physical server snapshot for P2V planners (M5):
 * `GET /migration-center/internal/inventory/physical/servers/:id`.
 * HMAC only (`@InternalRoute()`); the gateway never forwards `/internal/*`. No secrets.
 */
@ApiExcludeController()
@InternalRoute()
@Controller('internal/inventory/physical')
export class InternalStandaloneInventoryController {
  constructor(private readonly service: StandaloneInventoryService) {}

  @Get('servers/:id')
  @Header('Cache-Control', 'no-store')
  getServer(@Param('id', ParseUUIDPipe) id: string, @Query('tenantId') tenantId?: string): Promise<PhysicalServerSnapshot> {
    return tenantId ? this.service.getServerSnapshot(id, tenantId) : this.service.getServerSnapshot(id);
  }
}
