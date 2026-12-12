// ProWinTech Migration Suite — migration-center — migration project controller
import {
  Controller, Get, Post, Param, Body, Query,
  HttpCode, HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { CurrentTenant, CurrentUser, Roles, type JwtPayload } from '@pwt-ms/auth-guard';
import { MigrationProjectService } from './migration-project.service';
import { CreateMigrationProjectDto } from './dto/create-migration-project.dto';
import { CreateCheckpointDto } from './dto/create-checkpoint.dto';
import { TriggerRollbackDto } from './dto/trigger-rollback.dto';
import type { MigrationWorkflowPhase } from '@pwt-ms/types';

@ApiTags('migration-projects')
@ApiBearerAuth()
@Controller('migration-projects')
export class MigrationProjectController {
  constructor(private readonly service: MigrationProjectService) {}

  @Post()
  @Roles('admin', 'engineer')
  @ApiOperation({ summary: 'Create a new migration project' })
  create(@Body() dto: CreateMigrationProjectDto, @CurrentTenant() tenantId?: string) {
    return tenantId ? this.service.create(dto, tenantId) : this.service.create(dto);
  }

  @Get()
  @ApiOperation({ summary: 'List all migration projects' })
  findAll(@Query('projectId') projectId?: string, @CurrentTenant() tenantId?: string) {
    return tenantId ? this.service.findAll(projectId, tenantId) : this.service.findAll(projectId);
  }

  @Get('dashboard')
  @ApiOperation({ summary: 'Get migration center dashboard summary' })
  dashboard(@Query('projectId') projectId?: string, @CurrentTenant() tenantId?: string) {
    return tenantId ? this.service.getDashboardSummary(projectId, tenantId) : this.service.getDashboardSummary(projectId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get migration project by ID' })
  findOne(@Param('id') id: string, @CurrentTenant() tenantId?: string) {
    return tenantId ? this.service.findOne(id, tenantId) : this.service.findOne(id);
  }

  @Get(':id/phases')
  @ApiOperation({ summary: 'Get all workflow phases for a migration project' })
  getPhases(@Param('id') id: string, @CurrentTenant() tenantId?: string) {
    return tenantId ? this.service.getPhases(id, tenantId) : this.service.getPhases(id);
  }

  @Post(':id/phases/:phase/advance')
  @Roles('admin', 'engineer')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Advance or complete a workflow phase' })
  advancePhase(
    @Param('id') id: string,
    @Param('phase') phase: MigrationWorkflowPhase,
    @CurrentUser() user: JwtPayload,
    @CurrentTenant() tenantId?: string,
  ) {
    return tenantId
      ? this.service.advancePhase(id, phase, user.email ?? user.sub, tenantId)
      : this.service.advancePhase(id, phase, user.email ?? user.sub);
  }

  @Get(':id/tasks')
  @ApiOperation({ summary: 'Get tasks for a migration project' })
  getTasks(@Param('id') id: string, @Query('phaseId') phaseId?: string, @CurrentTenant() tenantId?: string) {
    return tenantId ? this.service.getTasks(id, phaseId, tenantId) : this.service.getTasks(id, phaseId);
  }

  @Post(':id/checkpoints')
  @Roles('admin', 'engineer')
  @ApiOperation({ summary: 'Create a migration checkpoint' })
  createCheckpoint(
    @Param('id') id: string,
    @Body() dto: CreateCheckpointDto,
    @CurrentUser() user: JwtPayload,
    @CurrentTenant() tenantId?: string,
  ) {
    return tenantId
      ? this.service.createCheckpoint(id, dto, user.email ?? user.sub, tenantId)
      : this.service.createCheckpoint(id, dto, user.email ?? user.sub);
  }

  @Get(':id/checkpoints')
  @ApiOperation({ summary: 'List checkpoints for a migration project' })
  getCheckpoints(@Param('id') id: string, @CurrentTenant() tenantId?: string) {
    return tenantId ? this.service.getCheckpoints(id, tenantId) : this.service.getCheckpoints(id);
  }

  @Post(':id/rollback')
  @Roles('admin', 'engineer')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Trigger a rollback for a migration project' })
  triggerRollback(
    @Param('id') id: string,
    @Body() dto: TriggerRollbackDto,
    @CurrentUser() user: JwtPayload,
    @CurrentTenant() tenantId?: string,
  ) {
    return tenantId
      ? this.service.triggerRollback(id, dto, user.email ?? user.sub, tenantId)
      : this.service.triggerRollback(id, dto, user.email ?? user.sub);
  }

  @Get(':id/rollbacks')
  @ApiOperation({ summary: 'List rollback attempts for a migration project' })
  getRollbacks(@Param('id') id: string, @CurrentTenant() tenantId?: string) {
    return tenantId ? this.service.getRollbacks(id, tenantId) : this.service.getRollbacks(id);
  }
}
