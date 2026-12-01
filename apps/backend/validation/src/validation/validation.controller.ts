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
    @Body(new ParseArrayPipe({ items: BulkCheckItemDto })) checks: BulkCheckItemDto[],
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
  @Roles('admin', 'engineer')
  @HttpCode(HttpStatus.OK)
  run(@Param('id') id: string) { return this.service.runValidation(id); }

  @Post('run-all')
  @Roles('admin', 'engineer')
  @HttpCode(HttpStatus.OK)
  runAll(@Query('migrationProjectId') migrationProjectId: string) {
    return this.service.runAll(migrationProjectId);
  }

  @Post('accept')
  @Roles('admin')
  @HttpCode(HttpStatus.OK)
  accept(
    @Query('migrationProjectId') migrationProjectId: string,
    @Body() dto: AcceptValidationDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.acceptSuite(migrationProjectId, dto, user);
  }

}
