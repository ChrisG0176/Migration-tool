// ProWinTech Migration Suite — dns service — REST controller
import { Controller, Post, Get, Param, Body } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Roles } from '@pwt-ms/auth-guard';
import { DnsService } from './dns.service';
import { ImportZoneDto } from './dto/import-zone.dto';
import { ScheduleTtlDto } from './dto/schedule-ttl.dto';
import { CutoverDto } from './dto/cutover.dto';
@ApiTags('dns')
@Controller('dns')
export class DnsController {
  constructor(private readonly svc: DnsService) {}
  @Get('health') health() { return { status: 'ok', service: 'dns', uptime: process.uptime(), timestamp: new Date().toISOString() }; }
  @Post('zones/import') @ApiOperation({ summary: 'Import DNS zone from provider' }) @ApiResponse({ status: 201 })
  importZone(@Body() dto: ImportZoneDto) { return this.svc.importZone(dto); }
  @Get('zones/project/:projectId') @ApiOperation({ summary: 'List DNS zones for project' })
  listZones(@Param('projectId') projectId: string) { return this.svc.listZones(projectId); }
  @Get('zones/:id') @ApiOperation({ summary: 'Get DNS zone' })
  getZone(@Param('id') id: string) { return this.svc.getZone(id); }
  @Get('zones/:id/diff') @ApiOperation({ summary: 'Compare source and target DNS records' })
  getDiff(@Param('id') id: string) { return this.svc.getDiff(id); }
  @Post('zones/:id/ttl/schedule') @ApiOperation({ summary: 'Schedule TTL reduction' })
  scheduleTtl(@Param('id') id: string, @Body() body: ScheduleTtlDto) { return this.svc.scheduleTtlReduction(id, body); }
  @Get('zones/:id/propagation') @ApiOperation({ summary: 'Check DNS propagation across 12 resolvers' })
  checkPropagation(@Param('id') id: string) { return this.svc.checkPropagation(id); }
  @Post('zones/:id/cutover') @Roles('admin', 'engineer') @ApiOperation({ summary: 'Execute DNS cutover step' })
  cutover(@Param('id') id: string, @Body() body: CutoverDto) { return this.svc.cutover(id, body.step); }
  @Post('zones/:id/rollback') @Roles('admin', 'engineer') @ApiOperation({ summary: 'Rollback DNS zone to source records' })
  rollback(@Param('id') id: string) { return this.svc.rollback(id); }
}
