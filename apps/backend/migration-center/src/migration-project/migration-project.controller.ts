// ProWinTech Migration Suite — migration-center — migration project controller
import {
  Controller, Get, Post, Patch, Param, Body, Query,
  HttpCode, HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { MigrationProjectService } from './migration-project.service';
import { CreateMigrationProjectDto } from './dto/create-migration-project.dto';
import { UpdateProjectStatusDto } from './dto/update-project-status.dto';
import { CreateCheckpointDto } from './dto/create-checkpoint.dto';
import { TriggerRollbackDto } from './dto/trigger-rollback.dto';
import type { MigrationWorkflowPhase } from '@pwt-ms/types';

@ApiTags('migration-projects')
@ApiBearerAuth()
@Controller('migration-projects')
export class MigrationProjectController {
  constructor(private readonly service: MigrationProjectService) {}

  @Post()
  @ApiOperation({ summary: 'Create a new migration project' })
  create(@Body() dto: CreateMigrationProjectDto) {
    return this.service.create(dto);
  }

  @Get()
  @ApiOperation({ summary: 'List all migration projects' })
  findAll(@Query('projectId') projectId?: string) {
    return this.service.findAll(projectId);
  }

  @Get('dashboard')
  @ApiOperation({ summary: 'Get migration center dashboard summary' })
  dashboard(@Query('projectId') projectId?: string) {
    return this.service.getDashboardSummary(projectId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get migration project by ID' })
  findOne(@Param('id') id: string) {
    return this.service.findOne(id);
  }

  @Patch(':id/status')
  @ApiOperation({ summary: 'Update migration project status and phase' })
  updateStatus(@Param('id') id: string, @Body() dto: UpdateProjectStatusDto) {
    return this.service.updateStatus(id, dto);
  }

  @Get(':id/phases')
  @ApiOperation({ summary: 'Get all workflow phases for a migration project' })
  getPhases(@Param('id') id: string) {
    return this.service.getPhases(id);
  }

  @Post(':id/phases/:phase/advance')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Advance or complete a workflow phase' })
  advancePhase(
    @Param('id') id: string,
    @Param('phase') phase: MigrationWorkflowPhase,
    @Body('userId') userId: string,
  ) {
    return this.service.advancePhase(id, phase, userId ?? 'system');
  }

  @Get(':id/tasks')
  @ApiOperation({ summary: 'Get tasks for a migration project' })
  getTasks(@Param('id') id: string, @Query('phaseId') phaseId?: string) {
    return this.service.getTasks(id, phaseId);
  }

  @Post(':id/checkpoints')
  @ApiOperation({ summary: 'Create a migration checkpoint' })
  createCheckpoint(@Param('id') id: string, @Body() dto: CreateCheckpointDto) {
    return this.service.createCheckpoint(id, dto);
  }

  @Get(':id/checkpoints')
  @ApiOperation({ summary: 'List checkpoints for a migration project' })
  getCheckpoints(@Param('id') id: string) {
    return this.service.getCheckpoints(id);
  }

  @Post(':id/rollback')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Trigger a rollback for a migration project' })
  triggerRollback(@Param('id') id: string, @Body() dto: TriggerRollbackDto) {
    return this.service.triggerRollback(id, dto);
  }

  @Get(':id/rollbacks')
  @ApiOperation({ summary: 'List rollback attempts for a migration project' })
  getRollbacks(@Param('id') id: string) {
    return this.service.getRollbacks(id);
  }
}
