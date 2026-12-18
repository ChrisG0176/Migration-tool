import { Controller, Get, Post, Param, Body, Query, HttpCode, HttpStatus } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { CurrentTenant, CurrentUser, Roles, type JwtPayload } from '@pwt-ms/auth-guard';
import { HyperVMigrationService } from './hyperv-migration.service';
import { CreateHyperVPlanDto } from './dto/create-hyperv-plan.dto';

@ApiTags('hyperv-migration')
@ApiBearerAuth()
@Controller('hyperv-migration')
export class HyperVMigrationController {
  constructor(private readonly service: HyperVMigrationService) {}

  @Post('plans')
  @Roles('admin', 'engineer')
  @ApiOperation({ summary: 'Create a Hyper-V migration plan' })
  createPlan(@Body() dto: CreateHyperVPlanDto, @CurrentTenant() tenantId?: string) {
    return tenantId ? this.service.createPlan(dto, tenantId) : this.service.createPlan(dto);
  }

  @Get('plans')
  @ApiOperation({ summary: 'List Hyper-V migration plans' })
  findAll(@Query('migrationProjectId') migrationProjectId: string, @CurrentTenant() tenantId?: string) {
    return tenantId ? this.service.findAll(migrationProjectId, tenantId) : this.service.findAll(migrationProjectId);
  }

  @Get('plans/:id')
  @ApiOperation({ summary: 'Get a Hyper-V migration plan' })
  findOne(@Param('id') id: string, @CurrentTenant() tenantId?: string) {
    return tenantId ? this.service.findOne(id, tenantId) : this.service.findOne(id);
  }

  @Get('plans/:id/status')
  @ApiOperation({ summary: 'Get persisted Hyper-V migration execution status' })
  status(@Param('id') id: string, @CurrentTenant() tenantId?: string) {
    return tenantId ? this.service.getStatus(id, tenantId) : this.service.getStatus(id);
  }

  @Get('plans/:id/preflight')
  @ApiOperation({ summary: 'Evaluate a read-only Hyper-V migration preflight' })
  preflight(@Param('id') id: string, @CurrentTenant() tenantId?: string) {
    return tenantId ? this.service.preflightPlan(id, tenantId) : this.service.preflightPlan(id);
  }

  @Post('plans/:id/execute')
  @Roles('admin', 'engineer')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Execute a Hyper-V migration plan' })
  execute(@Param('id') id: string, @CurrentTenant() tenantId?: string) {
    return tenantId ? this.service.executePlan(id, tenantId) : this.service.executePlan(id);
  }

  @Post('plans/:id/resume')
  @Roles('admin', 'engineer')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Resume a failed or paused Hyper-V migration plan from its checkpoint' })
  resume(@Param('id') id: string, @CurrentTenant() tenantId?: string) {
    return tenantId ? this.service.resumePlan(id, tenantId) : this.service.resumePlan(id);
  }

  @Post('plans/:id/approve')
  @Roles('admin')
  @ApiOperation({ summary: 'Approve a Hyper-V migration plan as an administrator' })
  approve(@Param('id') id: string, @CurrentUser() user: JwtPayload, @CurrentTenant() tenantId?: string) {
    return tenantId ? this.service.approvePlan(id, user.sub, 'admin', tenantId) : this.service.approvePlan(id, user.sub, 'admin');
  }

  @Post('plans/:id/pause')
  @Roles('admin', 'engineer')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Pause a Hyper-V migration plan' })
  pause(@Param('id') id: string, @CurrentTenant() tenantId?: string) {
    return tenantId ? this.service.pausePlan(id, tenantId) : this.service.pausePlan(id);
  }

  @Post('plans/:id/rollback')
  @Roles('admin', 'engineer')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Rollback a Hyper-V migration plan' })
  rollback(@Param('id') id: string, @CurrentTenant() tenantId?: string) {
    return tenantId ? this.service.rollbackPlan(id, tenantId) : this.service.rollbackPlan(id);
  }
}
