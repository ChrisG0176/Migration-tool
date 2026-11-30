import { Controller, Get, Post, Param, Body, Query, HttpCode, HttpStatus } from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { CurrentUser, Roles, type JwtPayload } from '@pwt-ms/auth-guard';
import { StandaloneMigrationService } from './standalone-migration.service';
import { CreateStandalonePlanDto } from './dto/create-standalone-plan.dto';
import { UpdatePlanStatusDto } from './dto/update-plan-status.dto';

@ApiTags('standalone-migration')
@ApiBearerAuth()
@Controller('standalone-migration')
export class StandaloneMigrationController {
  constructor(private readonly service: StandaloneMigrationService) {}

  @Post('plans')
  @Roles('admin', 'engineer')
  createPlan(@Body() dto: CreateStandalonePlanDto) { return this.service.createPlan(dto); }

  @Get('plans')
  findAll(@Query('migrationProjectId') migrationProjectId: string) { return this.service.findAll(migrationProjectId); }

  @Get('plans/:id')
  findOne(@Param('id') id: string) { return this.service.findOne(id); }

  @Post('plans/:id/execute')
  @Roles('admin', 'engineer')
  @HttpCode(HttpStatus.OK)
  execute(@Param('id') id: string) { return this.service.executePlan(id); }

  @Post('plans/:id/approve')
  @Roles('admin')
  approve(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.service.approvePlan(id, user.sub, 'admin');
  }

  @Get('jobs/:jobId/status')
  getJobStatus(@Param('jobId') jobId: string) { return this.service.getJobStatus(jobId); }

  @Post('plans/:id/status')
  @Roles('admin', 'engineer')
  @HttpCode(HttpStatus.OK)
  updateStatus(@Param('id') id: string, @Body() body: UpdatePlanStatusDto) {
    return this.service.updateStatus(id, body.status);
  }
}
