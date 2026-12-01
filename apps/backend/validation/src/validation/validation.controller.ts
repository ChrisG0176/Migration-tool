import { Controller, Get, Post, Param, Body, Query, HttpCode, HttpStatus, ParseArrayPipe } from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { CurrentUser, Roles, type JwtPayload } from '@pwt-ms/auth-guard';
import { ValidationService } from './validation.service';
import { CreateValidationDto } from './dto/create-validation.dto';
import { BulkCheckItemDto } from './dto/bulk-check-item.dto';
import { AcceptValidationDto } from './dto/accept-validation.dto';
import type { ValidationStatus } from '@pwt-ms/types';

@ApiTags('validation')
@ApiBearerAuth()
@Controller('validation')
export class ValidationController {
  constructor(private readonly service: ValidationService) {}

  @Post()
  @Roles('admin', 'engineer')
  create(@Body() data: CreateValidationDto) { return this.service.createValidation(data); }

  @Post('bulk')
  @Roles('admin', 'engineer')
  bulkCreate(
    @Query('migrationProjectId') migrationProjectId: string,
    @Query('migrationPlanId') migrationPlanId: string | undefined,
    @Query('validationPhase') validationPhase: 'pre' | 'post' | undefined,
    @Body(new ParseArrayPipe({ items: BulkCheckItemDto })) checks: BulkCheckItemDto[],
  ) { return this.service.bulkCreate(migrationProjectId, checks, { migrationPlanId, validationPhase }); }

  @Get()
  getAll(
    @Query('migrationProjectId') migrationProjectId: string,
    @Query('status') status?: ValidationStatus,
    @Query('migrationPlanId') migrationPlanId?: string,
    @Query('validationPhase') validationPhase?: 'pre' | 'post',
  ) { return this.service.getAll(migrationProjectId, status, migrationPlanId, validationPhase); }

  @Get('summary')
  getSummary(
    @Query('migrationProjectId') migrationProjectId: string,
    @Query('migrationPlanId') migrationPlanId?: string,
    @Query('validationPhase') validationPhase?: 'pre' | 'post',
  ) {
    return this.service.getSummary(migrationProjectId, migrationPlanId, validationPhase);
  }

  @Get(':id')
  findOne(@Param('id') id: string) { return this.service.findOne(id); }

  @Post(':id/run')
  @Roles('admin', 'engineer')
  @HttpCode(HttpStatus.OK)
  run(@Param('id') id: string) { return this.service.runValidation(id); }

  @Post('run-all')
  @Roles('admin', 'engineer')
  @HttpCode(HttpStatus.OK)
  runAll(
    @Query('migrationProjectId') migrationProjectId: string,
    @Query('migrationPlanId') migrationPlanId?: string,
    @Query('validationPhase') validationPhase?: 'pre' | 'post',
  ) {
    return this.service.runAll(migrationProjectId, migrationPlanId, validationPhase);
  }

  @Post('accept')
  @Roles('admin')
  @HttpCode(HttpStatus.OK)
  accept(
    @Query('migrationProjectId') migrationProjectId: string,
    @Query('migrationPlanId') migrationPlanId: string | undefined,
    @Query('validationPhase') validationPhase: 'pre' | 'post' | undefined,
    @Body() dto: AcceptValidationDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.acceptSuite(migrationProjectId, { ...dto, migrationPlanId, validationPhase }, user);
  }

}
