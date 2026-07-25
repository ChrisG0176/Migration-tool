// ProWinTech Migration Suite — topology service — REST controller
import { Controller, Get, Post, Param, Body, Query, Delete } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Roles } from '@pwt-ms/auth-guard';
import { TopologyService } from './topology.service';
import { CreateSnapshotDto } from './dto/create-snapshot.dto';
import { ExportDiagramDto } from './dto/export-diagram.dto';
@ApiTags('topology')
@Controller('topology')
export class TopologyController {
  constructor(private readonly svc: TopologyService) {}
  @Get('health') health() { return { status: 'ok', service: 'topology', uptime: process.uptime(), timestamp: new Date().toISOString() }; }
  @Post('snapshots') @ApiOperation({ summary: 'Create topology snapshot' }) @ApiResponse({ status: 201 })
  create(@Body() dto: CreateSnapshotDto) { return this.svc.create(dto); }
  @Get('snapshots/project/:projectId') @ApiOperation({ summary: 'List snapshots for project' })
  findAll(@Param('projectId') projectId: string) { return this.svc.findAll(projectId); }
  @Get('snapshots/:id') @ApiOperation({ summary: 'Get snapshot by ID' })
  findOne(@Param('id') id: string) { return this.svc.findOne(id); }
  @Delete('snapshots/:id') @Roles('admin', 'engineer') @ApiOperation({ summary: 'Delete snapshot' })
  remove(@Param('id') id: string) { return this.svc.remove(id); }
  @Get('diff') @ApiOperation({ summary: 'Diff two snapshots' })
  diff(@Query('a') a: string, @Query('b') b: string) { return this.svc.diff(a, b); }
  @Post('export') @ApiOperation({ summary: 'Export topology diagram' })
  export(@Body() body: ExportDiagramDto) { return this.svc.exportDiagram(body.snapshotId, body.format); }
}
