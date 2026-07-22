import {
  Controller,
  Get,
  Post,
  Patch,
  Body,
  Param,
  Query,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiQuery,
  ApiParam,
} from '@nestjs/swagger';
import { CloudMigrationService } from './cloud-migration.service';
import { CreateCloudMigrationDto } from './dto/create-cloud-migration.dto';
import { UpdateCloudMigrationStatusDto } from './dto/update-cloud-migration-status.dto';
import { CloudMigrationEntity } from './entities/cloud-migration.entity';

@ApiTags('Cloud Migration')
@Controller('cloud-migration')
export class CloudMigrationController {
  constructor(private readonly cloudMigrationService: CloudMigrationService) {}

  @Get('health')
  @ApiOperation({ summary: 'Health check for the Cloud Migration service' })
  @ApiResponse({ status: 200, description: 'Service is healthy' })
  health(): { status: string; service: string } {
    return { status: 'ok', service: 'cloud-migration' };
  }

  @Post('plans')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a new cloud migration plan' })
  @ApiResponse({
    status: 201,
    description: 'Migration plan created successfully',
    type: CloudMigrationEntity,
  })
  @ApiResponse({ status: 400, description: 'Invalid request body' })
  create(
    @Body() createCloudMigrationDto: CreateCloudMigrationDto,
  ): Promise<CloudMigrationEntity> {
    return this.cloudMigrationService.create(createCloudMigrationDto);
  }

  @Get('plans')
  @ApiOperation({ summary: 'List all migration plans for a project' })
  @ApiQuery({
    name: 'projectId',
    required: true,
    description: 'Filter plans by project ID',
  })
  @ApiResponse({
    status: 200,
    description: 'List of migration plans',
    type: [CloudMigrationEntity],
  })
  @ApiResponse({ status: 400, description: 'Missing projectId query param' })
  findAll(
    @Query('projectId') projectId: string,
  ): Promise<CloudMigrationEntity[]> {
    return this.cloudMigrationService.findAll(projectId);
  }

  @Get('plans/:planId')
  @ApiOperation({ summary: 'Get a single migration plan by ID' })
  @ApiParam({ name: 'planId', description: 'Migration plan UUID' })
  @ApiResponse({
    status: 200,
    description: 'Migration plan found',
    type: CloudMigrationEntity,
  })
  @ApiResponse({ status: 404, description: 'Migration plan not found' })
  findOne(
    @Param('planId') planId: string,
  ): Promise<CloudMigrationEntity> {
    return this.cloudMigrationService.findOne(planId);
  }

  @Patch('plans/:planId/status')
  @ApiOperation({ summary: 'Update the status of a migration plan' })
  @ApiParam({ name: 'planId', description: 'Migration plan UUID' })
  @ApiResponse({
    status: 200,
    description: 'Status updated successfully',
    type: CloudMigrationEntity,
  })
  @ApiResponse({ status: 400, description: 'Invalid status value' })
  @ApiResponse({ status: 404, description: 'Migration plan not found' })
  updateStatus(
    @Param('planId') planId: string,
    @Body() updateStatusDto: UpdateCloudMigrationStatusDto,
  ): Promise<CloudMigrationEntity> {
    return this.cloudMigrationService.updateStatus(planId, updateStatusDto);
  }

  @Get('plans/:planId/cost-estimate')
  @ApiOperation({ summary: 'Get a cost estimate breakdown for a migration plan' })
  @ApiParam({ name: 'planId', description: 'Migration plan UUID' })
  @ApiResponse({
    status: 200,
    description: 'Cost estimate breakdown',
    schema: {
      example: {
        provider: 'aws',
        strategy: 'lift-and-shift',
        estimatedMonthlyCost: 1200,
        breakdown: [
          { service: 'Compute', monthlyCost: 720 },
          { service: 'Storage', monthlyCost: 300 },
          { service: 'Networking', monthlyCost: 180 },
        ],
        currency: 'USD',
        note: 'Stub estimate — run cloud cost calculator for production values',
      },
    },
  })
  @ApiResponse({ status: 404, description: 'Migration plan not found' })
  async getCostEstimate(@Param('planId') planId: string): Promise<{
    provider: string;
    strategy: string;
    estimatedMonthlyCost: number;
    breakdown: { service: string; monthlyCost: number }[];
    currency: string;
    note: string;
  }> {
    return this.cloudMigrationService.getCostEstimate(planId);
  }
}
