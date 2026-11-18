import { Controller, Get, Post, Delete, Param, Body, Query } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { Roles } from '@pwt-ms/auth-guard';
import { StandaloneInventoryService } from './standalone-inventory.service';
import { UpsertStandaloneServerDto } from './dto/upsert-standalone-server.dto';

@ApiTags('standalone-inventory')
@ApiBearerAuth()
@Controller('standalone-inventory')
export class StandaloneInventoryController {
  constructor(private readonly service: StandaloneInventoryService) {}

  @Post()
  @Roles('admin', 'engineer')
  @ApiOperation({ summary: 'Add or update a standalone server in the inventory' })
  upsert(
    @Query('migrationProjectId') migrationProjectId: string,
    @Body() data: UpsertStandaloneServerDto,
  ) {
    return this.service.upsert(migrationProjectId, data);
  }

  @Get()
  @ApiOperation({ summary: 'List all standalone servers' })
  getServers(
    @Query('migrationProjectId') migrationProjectId: string,
    @Query('osType') osType?: string,
  ) {
    return this.service.getServers(migrationProjectId, osType);
  }

  @Get('summary')
  @ApiOperation({ summary: 'Get standalone server inventory summary' })
  getSummary(@Query('migrationProjectId') migrationProjectId: string) {
    return this.service.getInventorySummary(migrationProjectId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a standalone server by ID' })
  getServer(@Param('id') id: string) {
    return this.service.getServer(id);
  }

  @Delete(':id')
  @Roles('admin')
  @ApiOperation({ summary: 'Remove a standalone server from inventory' })
  deleteServer(@Param('id') id: string) {
    return this.service.deleteServer(id);
  }
}
