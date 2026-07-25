// ProWinTech Migration Suite — migration service — REST controller
import { Controller, Get, Post, Put, Param, Body, Query } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '@pwt-ms/auth-guard';
import type { JwtPayload } from '@pwt-ms/auth-guard';
import { MigrationService } from './migration.service';
import { CreateWaveDto } from './dto/create-wave.dto';
import { UpdateWaveStatusDto } from './dto/update-wave-status.dto';
import { UpdateChecklistItemDto } from './dto/update-checklist-item.dto';
@ApiTags('migration')
@Controller('migration')
export class MigrationController {
  constructor(private readonly svc: MigrationService) {}
  @Get('health') health() { return { status: 'ok', service: 'migration', uptime: process.uptime(), timestamp: new Date().toISOString() }; }
  @Post('waves') @ApiOperation({ summary: 'Create migration wave' }) @ApiResponse({ status: 201 })
  createWave(@Body() dto: CreateWaveDto) { return this.svc.createWave(dto); }
  @Get('waves/project/:projectId') @ApiOperation({ summary: 'List waves for project' })
  listWaves(@Param('projectId') projectId: string) { return this.svc.listWaves(projectId); }
  @Get('waves/:id') @ApiOperation({ summary: 'Get wave details' })
  getWave(@Param('id') id: string) { return this.svc.getWave(id); }
  @Put('waves/:id/status') @ApiOperation({ summary: 'Transition wave status' })
  updateStatus(@Param('id') id: string, @Body() body: UpdateWaveStatusDto) { return this.svc.updateStatus(id, body.status); }
  @Get('waves/:id/sequence') @ApiOperation({ summary: 'Get asset execution sequence (topological sort)' })
  getSequence(@Param('id') waveId: string) { return this.svc.getSequence(waveId); }
  @Post('waves/:id/checklist/generate') @ApiOperation({ summary: 'Generate checklist for wave' })
  generateChecklist(@Param('id') waveId: string) { return this.svc.generateChecklist(waveId); }
  @Put('checklist/:itemId') @ApiOperation({ summary: 'Update checklist item' })
  updateChecklistItem(
    @Param('itemId') itemId: string,
    @Body() body: UpdateChecklistItemDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.svc.updateChecklistItem(itemId, { ...body, completedBy: user.email ?? user.sub });
  }
  @Get('projects/:id/board') @ApiOperation({ summary: 'Get Kanban board structure' })
  getBoard(@Param('id') projectId: string) { return this.svc.getBoard(projectId); }
  @Post('waves/:id/rollback') @ApiOperation({ summary: 'Get rollback steps in reverse order' })
  rollback(@Param('id') waveId: string) { return this.svc.getRollbackSteps(waveId); }
}
