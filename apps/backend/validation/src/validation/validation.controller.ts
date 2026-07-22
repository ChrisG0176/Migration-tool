import { Controller, Get, Post, Patch, Param, Body, Query, HttpCode, HttpStatus } from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { ValidationService } from './validation.service';
import { MigrationValidationEntity } from './entities/migration-validation.entity';
import type { ValidationStatus } from '@pwt-ms/types';

@ApiTags('validation')
@ApiBearerAuth()
@Controller('validation')
export class ValidationController {
  constructor(private readonly service: ValidationService) {}

  @Post()
  create(@Body() data: Partial<MigrationValidationEntity>) { return this.service.createValidation(data); }

  @Post('bulk')
  bulkCreate(
    @Query('migrationProjectId') migrationProjectId: string,
    @Body() checks: Array<{ validationType: string; description: string; taskId?: string }>,
  ) { return this.service.bulkCreate(migrationProjectId, checks); }

  @Get()
  getAll(
    @Query('migrationProjectId') migrationProjectId: string,
    @Query('status') status?: ValidationStatus,
  ) { return this.service.getAll(migrationProjectId, status); }

  @Get('summary')
  getSummary(@Query('migrationProjectId') migrationProjectId: string) {
    return this.service.getSummary(migrationProjectId);
  }

  @Get(':id')
  findOne(@Param('id') id: string) { return this.service.findOne(id); }

  @Post(':id/run')
  @HttpCode(HttpStatus.OK)
  run(@Param('id') id: string) { return this.service.runValidation(id); }

  @Post('run-all')
  @HttpCode(HttpStatus.OK)
  runAll(@Query('migrationProjectId') migrationProjectId: string) {
    return this.service.runAll(migrationProjectId);
  }

  @Patch(':id/result')
  updateResult(
    @Param('id') id: string,
    @Body() body: { status: ValidationStatus; result: string; actualValue?: string; durationMs?: number },
  ) { return this.service.updateResult(id, body.status, body.result, body.actualValue, body.durationMs); }
}
