import { Controller, Get, Post, Param, Body, Query, HttpCode, HttpStatus } from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { StandaloneMigrationService, CreateStandalonePlanDto } from './standalone-migration.service';
import type { MigrationPhaseStatus } from '@pwt-ms/types';

@ApiTags('standalone-migration')
@ApiBearerAuth()
@Controller('standalone-migration')
export class StandaloneMigrationController {
  constructor(private readonly service: StandaloneMigrationService) {}

  @Post('plans')
  createPlan(@Body() dto: CreateStandalonePlanDto) { return this.service.createPlan(dto); }

  @Get('plans')
  findAll(@Query('migrationProjectId') migrationProjectId: string) { return this.service.findAll(migrationProjectId); }

  @Get('plans/:id')
  findOne(@Param('id') id: string) { return this.service.findOne(id); }

  @Post('plans/:id/execute')
  @HttpCode(HttpStatus.OK)
  execute(@Param('id') id: string) { return this.service.executePlan(id); }

  @Get('jobs/:jobId/status')
  getJobStatus(@Param('jobId') jobId: string) { return this.service.getJobStatus(jobId); }

  @Post('plans/:id/status')
  @HttpCode(HttpStatus.OK)
  updateStatus(@Param('id') id: string, @Body('status') status: MigrationPhaseStatus) {
    return this.service.updateStatus(id, status);
  }
}
