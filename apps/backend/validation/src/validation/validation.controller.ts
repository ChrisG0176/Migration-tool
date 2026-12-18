import { Controller, Get, Post, Param, Body, Query, HttpCode, HttpStatus, ParseArrayPipe } from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { CurrentTenant, CurrentUser, Roles, type JwtPayload } from '@pwt-ms/auth-guard';
import { ValidationService } from './validation.service';
import { CreateValidationDto } from './dto/create-validation.dto';
import { BulkCheckItemDto } from './dto/bulk-check-item.dto';
import { AcceptValidationDto } from './dto/accept-validation.dto';
import type { ValidationStatus } from '@pwt-ms/types';

function hasTenant(tenantId?: string): tenantId is string {
  return typeof tenantId === 'string' && tenantId.length > 0;
}

@ApiTags('validation')
@ApiBearerAuth()
@Controller('validation')
export class ValidationController {
  constructor(private readonly service: ValidationService) {}

  @Post()
  @Roles('admin', 'engineer')
  create(@Body() data: CreateValidationDto, @CurrentTenant() tenantId?: string) { return hasTenant(tenantId) ? this.service.createValidation(data, tenantId) : this.service.createValidation(data); }

  @Post('bulk')
  @Roles('admin', 'engineer')
  bulkCreate(
    @Query('migrationProjectId') migrationProjectId: string,
    @Query('migrationPlanId') migrationPlanId: string | undefined,
    @Query('validationPhase') validationPhase: 'pre' | 'post' | undefined,
    @Body(new ParseArrayPipe({ items: BulkCheckItemDto })) checks: BulkCheckItemDto[],
    @CurrentTenant() tenantId?: string,
  ) { return hasTenant(tenantId) ? this.service.bulkCreate(migrationProjectId, checks, { migrationPlanId, validationPhase }, tenantId) : this.service.bulkCreate(migrationProjectId, checks, { migrationPlanId, validationPhase }); }

  @Get()
  getAll(
    @Query('migrationProjectId') migrationProjectId: string,
    @Query('status') status?: ValidationStatus,
    @Query('migrationPlanId') migrationPlanId?: string,
    @Query('validationPhase') validationPhase?: 'pre' | 'post',
    @CurrentTenant() tenantId?: string,
  ) { return hasTenant(tenantId) ? this.service.getAll(migrationProjectId, status, migrationPlanId, validationPhase, tenantId) : this.service.getAll(migrationProjectId, status, migrationPlanId, validationPhase); }

  @Get('summary')
  getSummary(
    @Query('migrationProjectId') migrationProjectId: string,
    @Query('migrationPlanId') migrationPlanId?: string,
    @Query('validationPhase') validationPhase?: 'pre' | 'post',
    @CurrentTenant() tenantId?: string,
  ) {
    return hasTenant(tenantId) ? this.service.getSummary(migrationProjectId, migrationPlanId, validationPhase, tenantId) : this.service.getSummary(migrationProjectId, migrationPlanId, validationPhase);
  }

  @Get(':id')
  findOne(@Param('id') id: string, @CurrentTenant() tenantId?: string) { return hasTenant(tenantId) ? this.service.findOne(id, tenantId) : this.service.findOne(id); }

  @Post(':id/run')
  @Roles('admin', 'engineer')
  @HttpCode(HttpStatus.OK)
  run(@Param('id') id: string, @CurrentTenant() tenantId?: string) { return hasTenant(tenantId) ? this.service.runValidation(id, tenantId) : this.service.runValidation(id); }

  @Post('run-all')
  @Roles('admin', 'engineer')
  @HttpCode(HttpStatus.OK)
  runAll(
    @Query('migrationProjectId') migrationProjectId: string,
    @Query('migrationPlanId') migrationPlanId?: string,
    @Query('validationPhase') validationPhase?: 'pre' | 'post',
    @CurrentTenant() tenantId?: string,
  ) {
    return hasTenant(tenantId) ? this.service.runAll(migrationProjectId, migrationPlanId, validationPhase, tenantId) : this.service.runAll(migrationProjectId, migrationPlanId, validationPhase);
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
    @CurrentTenant() tenantId?: string,
  ) {
    return hasTenant(tenantId) ? this.service.acceptSuite(migrationProjectId, { ...dto, migrationPlanId, validationPhase }, user, tenantId) : this.service.acceptSuite(migrationProjectId, { ...dto, migrationPlanId, validationPhase }, user);
  }

}
