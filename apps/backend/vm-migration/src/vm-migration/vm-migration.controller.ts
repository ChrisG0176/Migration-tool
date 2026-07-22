import {
  Controller,
  Get,
  Post,
  Patch,
  Param,
  Body,
  Query,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiQuery,
  ApiParam,
} from '@nestjs/swagger';
import { VmMigrationService } from './vm-migration.service';
import { CreateVmMigrationDto } from './dto/create-vm-migration.dto';
import { UpdateVmMigrationStatusDto } from './dto/update-vm-migration-status.dto';
import { VmMigrationEntity } from './entities/vm-migration.entity';

@ApiTags('VM Migration')
@Controller('vm-migration')
export class VmMigrationController {
  constructor(private readonly vmMigrationService: VmMigrationService) {}

  @Get('health')
  @ApiOperation({ summary: 'Health check for VM Migration Service' })
  @ApiResponse({ status: 200, description: 'Service is healthy' })
  health(): { status: string; service: string } {
    return { status: 'ok', service: 'vm-migration' };
  }

  @Post('jobs')
  @ApiOperation({ summary: 'Create a new VM migration job' })
  @ApiResponse({
    status: 201,
    description: 'Migration job created successfully',
    type: VmMigrationEntity,
  })
  @ApiResponse({ status: 400, description: 'Invalid request body' })
  create(@Body() dto: CreateVmMigrationDto): Promise<VmMigrationEntity> {
    return this.vmMigrationService.create(dto);
  }

  @Get('jobs')
  @ApiOperation({ summary: 'List all VM migration jobs for a project' })
  @ApiQuery({
    name: 'projectId',
    required: true,
    description: 'Project ID to filter migration jobs',
  })
  @ApiResponse({
    status: 200,
    description: 'List of migration jobs',
    type: [VmMigrationEntity],
  })
  findAll(@Query('projectId') projectId: string): Promise<VmMigrationEntity[]> {
    return this.vmMigrationService.findAll(projectId);
  }

  @Get('jobs/:jobId')
  @ApiOperation({ summary: 'Get a single VM migration job by ID' })
  @ApiParam({ name: 'jobId', description: 'UUID of the migration job' })
  @ApiResponse({
    status: 200,
    description: 'Migration job details',
    type: VmMigrationEntity,
  })
  @ApiResponse({ status: 404, description: 'Migration job not found' })
  findOne(@Param('jobId') jobId: string): Promise<VmMigrationEntity> {
    return this.vmMigrationService.findOne(jobId);
  }

  @Patch('jobs/:jobId/status')
  @ApiOperation({ summary: 'Update the status of a VM migration job' })
  @ApiParam({ name: 'jobId', description: 'UUID of the migration job' })
  @ApiResponse({
    status: 200,
    description: 'Migration job status updated',
    type: VmMigrationEntity,
  })
  @ApiResponse({ status: 400, description: 'Invalid status value' })
  @ApiResponse({ status: 404, description: 'Migration job not found' })
  updateStatus(
    @Param('jobId') jobId: string,
    @Body() dto: UpdateVmMigrationStatusDto,
  ): Promise<VmMigrationEntity> {
    return this.vmMigrationService.updateStatus(jobId, dto.status);
  }

  @Get('jobs/:jobId/storage-plan')
  @ApiOperation({
    summary: 'Get the storage migration plan for a VM migration job',
  })
  @ApiParam({ name: 'jobId', description: 'UUID of the migration job' })
  @ApiResponse({
    status: 200,
    description: 'Storage migration plan (stub)',
    schema: {
      type: 'object',
      properties: {
        sourceDisks: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              sizeGb: { type: 'number' },
              type: { type: 'string' },
            },
          },
        },
        targetDisks: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              sizeGb: { type: 'number' },
              type: { type: 'string' },
            },
          },
        },
        estimatedTransferTimeHours: { type: 'number' },
        notes: { type: 'string' },
      },
    },
  })
  @ApiResponse({ status: 404, description: 'Migration job not found' })
  getStoragePlan(@Param('jobId') jobId: string): Promise<{
    sourceDisks: { name: string; sizeGb: number; type: string }[];
    targetDisks: { name: string; sizeGb: number; type: string }[];
    estimatedTransferTimeHours: number;
    notes: string;
  }> {
    return this.vmMigrationService.getStoragePlan(jobId);
  }
}
