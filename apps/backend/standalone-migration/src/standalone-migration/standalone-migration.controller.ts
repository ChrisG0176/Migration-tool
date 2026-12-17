import { Controller, Get, Post, Param, Body, Query, HttpCode, HttpStatus } from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { CurrentTenant, CurrentUser, Roles, type JwtPayload } from '@pwt-ms/auth-guard';
import { StandaloneMigrationService } from './standalone-migration.service';
import { CreateStandalonePlanDto } from './dto/create-standalone-plan.dto';

@ApiTags('standalone-migration')
@ApiBearerAuth()
@Controller('standalone-migration')
export class StandaloneMigrationController {
  constructor(private readonly service: StandaloneMigrationService) {}

  @Post('plans')
  @Roles('admin', 'engineer')
  createPlan(@Body() dto: CreateStandalonePlanDto, @CurrentTenant() tenantId?: string) { return tenantId ? this.service.createPlan(dto, tenantId) : this.service.createPlan(dto); }

  @Get('plans')
  findAll(@Query('migrationProjectId') migrationProjectId: string, @CurrentTenant() tenantId?: string) { return tenantId ? this.service.findAll(migrationProjectId, tenantId) : this.service.findAll(migrationProjectId); }

  @Get('plans/:id')
  findOne(@Param('id') id: string, @CurrentTenant() tenantId?: string) { return tenantId ? this.service.findOne(id, tenantId) : this.service.findOne(id); }

  @Post('plans/:id/execute')
  @Roles('admin', 'engineer')
  @HttpCode(HttpStatus.OK)
  execute(@Param('id') id: string, @CurrentTenant() tenantId?: string) { return tenantId ? this.service.executePlan(id, tenantId) : this.service.executePlan(id); }

  @Post('plans/:id/resume')
  @Roles('admin', 'engineer')
  @HttpCode(HttpStatus.OK)
  resume(@Param('id') id: string, @CurrentTenant() tenantId?: string) { return tenantId ? this.service.resumePlan(id, tenantId) : this.service.resumePlan(id); }

  @Post('plans/:id/approve')
  @Roles('admin')
  approve(@Param('id') id: string, @CurrentUser() user: JwtPayload, @CurrentTenant() tenantId?: string) {
    return tenantId ? this.service.approvePlan(id, user.sub, 'admin', tenantId) : this.service.approvePlan(id, user.sub, 'admin');
  }

  @Get('jobs/:jobId/status')
  getJobStatus(@Param('jobId') jobId: string, @CurrentTenant() tenantId?: string) { return tenantId ? this.service.getJobStatus(jobId, tenantId) : this.service.getJobStatus(jobId); }
}
