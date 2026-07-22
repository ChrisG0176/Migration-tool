import {
  Controller, Get, Post, Patch, Param, Body, Query, HttpCode, HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiQuery } from '@nestjs/swagger';
import { AdMigrationService } from './ad-migration.service';
import { CreateAdMigrationDto } from './dto/create-ad-migration.dto';
import { UpdateAdMigrationStatusDto } from './dto/update-ad-migration-status.dto';

@ApiTags('AD Migration')
@Controller('ad-migration')
export class AdMigrationController {
  constructor(private readonly service: AdMigrationService) {}

  @Get('health')
  @ApiOperation({ summary: 'Health check' })
  @ApiResponse({ status: 200 })
  health(): { status: string; service: string; port: number } {
    return { status: 'ok', service: 'ad-migration', port: 3105 };
  }

  @Post('jobs')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create AD migration job' })
  @ApiResponse({ status: 201 })
  create(@Body() dto: CreateAdMigrationDto) {
    return this.service.create(dto);
  }

  @Get('jobs')
  @ApiOperation({ summary: 'List AD migration jobs by project' })
  @ApiResponse({ status: 200 })
  @ApiQuery({ name: 'projectId', required: true })
  findAll(@Query('projectId') projectId: string) {
    return this.service.findAll(projectId);
  }

  @Get('jobs/:jobId')
  @ApiOperation({ summary: 'Get AD migration job' })
  @ApiResponse({ status: 200 })
  findOne(@Param('jobId') jobId: string) {
    return this.service.findOne(jobId);
  }

  @Patch('jobs/:jobId/status')
  @ApiOperation({ summary: 'Update job status' })
  @ApiResponse({ status: 200 })
  updateStatus(@Param('jobId') jobId: string, @Body() dto: UpdateAdMigrationStatusDto) {
    return this.service.updateStatus(jobId, dto.status);
  }

  @Post('jobs/:jobId/ldap-scan')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Trigger LDAP scan (async)' })
  @ApiResponse({ status: 202 })
  triggerLdapScan(@Param('jobId') jobId: string) {
    return this.service.triggerLdapScan(jobId);
  }
}
