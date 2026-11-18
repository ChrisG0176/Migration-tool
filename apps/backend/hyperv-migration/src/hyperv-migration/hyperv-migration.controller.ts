import { Controller, Get, Post, Param, Body, Query, HttpCode, HttpStatus } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { Roles } from '@pwt-ms/auth-guard';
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
  createPlan(@Body() dto: CreateHyperVPlanDto) {
    return this.service.createPlan(dto);
  }

  @Get('plans')
  @ApiOperation({ summary: 'List Hyper-V migration plans' })
  findAll(@Query('migrationProjectId') migrationProjectId: string) {
    return this.service.findAll(migrationProjectId);
  }

  @Get('plans/:id')
  @ApiOperation({ summary: 'Get a Hyper-V migration plan' })
  findOne(@Param('id') id: string) {
    return this.service.findOne(id);
  }

  @Post('plans/:id/execute')
  @Roles('admin', 'engineer')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Execute a Hyper-V migration plan' })
  execute(@Param('id') id: string) {
    return this.service.executePlan(id);
  }

  @Post('plans/:id/pause')
  @Roles('admin', 'engineer')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Pause a Hyper-V migration plan' })
  pause(@Param('id') id: string) {
    return this.service.pausePlan(id);
  }

  @Post('plans/:id/rollback')
  @Roles('admin', 'engineer')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Rollback a Hyper-V migration plan' })
  rollback(@Param('id') id: string) {
    return this.service.rollbackPlan(id);
  }
}
