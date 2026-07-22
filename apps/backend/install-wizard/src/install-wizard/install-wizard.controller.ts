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
import { InstallWizardService } from './install-wizard.service';
import { CreateInstallWizardDto } from './dto/create-install-wizard.dto';
import { AdvanceStepDto } from './dto/advance-step.dto';
import { InstallWizardEntity } from './entities/install-wizard.entity';

@ApiTags('Install Wizard')
@Controller('install-wizard')
export class InstallWizardController {
  constructor(private readonly installWizardService: InstallWizardService) {}

  @Get('health')
  @ApiOperation({ summary: 'Health check', description: 'Returns service health status' })
  @ApiResponse({ status: 200, description: 'Service is healthy', schema: { example: { status: 'ok', service: 'install-wizard' } } })
  health(): { status: string; service: string } {
    return { status: 'ok', service: 'install-wizard' };
  }

  @Post('wizards')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create install wizard', description: 'Creates a new step-by-step installation wizard for a project' })
  @ApiResponse({ status: 201, description: 'Wizard created successfully', type: InstallWizardEntity })
  @ApiResponse({ status: 400, description: 'Validation error' })
  create(@Body() dto: CreateInstallWizardDto): Promise<InstallWizardEntity> {
    return this.installWizardService.create(dto);
  }

  @Get('wizards')
  @ApiOperation({ summary: 'List wizards by project', description: 'Returns all install wizards for a given project ID' })
  @ApiQuery({ name: 'projectId', required: true, description: 'Project ID to filter wizards' })
  @ApiResponse({ status: 200, description: 'List of install wizards', type: [InstallWizardEntity] })
  @ApiResponse({ status: 400, description: 'projectId query parameter is required' })
  findAll(@Query('projectId') projectId: string): Promise<InstallWizardEntity[]> {
    return this.installWizardService.findAll(projectId);
  }

  @Get('wizards/:wizardId')
  @ApiOperation({ summary: 'Get wizard by ID', description: 'Returns a single install wizard by its UUID' })
  @ApiParam({ name: 'wizardId', description: 'Install wizard UUID' })
  @ApiResponse({ status: 200, description: 'Install wizard found', type: InstallWizardEntity })
  @ApiResponse({ status: 404, description: 'Install wizard not found' })
  findOne(@Param('wizardId') wizardId: string): Promise<InstallWizardEntity> {
    return this.installWizardService.findOne(wizardId);
  }

  @Patch('wizards/:wizardId/step')
  @ApiOperation({
    summary: 'Advance wizard step',
    description:
      'Marks the current step as completed, increments currentStep, and updates wizard status. Sets status to complete when all steps are done.',
  })
  @ApiParam({ name: 'wizardId', description: 'Install wizard UUID' })
  @ApiResponse({ status: 200, description: 'Step advanced successfully', type: InstallWizardEntity })
  @ApiResponse({ status: 404, description: 'Install wizard not found' })
  @ApiResponse({ status: 400, description: 'Validation error' })
  advanceStep(
    @Param('wizardId') wizardId: string,
    @Body() dto: AdvanceStepDto,
  ): Promise<InstallWizardEntity> {
    return this.installWizardService.advanceStep(wizardId, dto);
  }

  @Post('wizards/:wizardId/export')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Export wizard as document',
    description: 'Queues a document export for the install wizard and returns the export URL',
  })
  @ApiParam({ name: 'wizardId', description: 'Install wizard UUID' })
  @ApiResponse({
    status: 200,
    description: 'Export queued successfully',
    schema: { example: { exportUrl: '/exports/uuid.docx', message: 'Export queued' } },
  })
  @ApiResponse({ status: 404, description: 'Install wizard not found' })
  generateExport(
    @Param('wizardId') wizardId: string,
  ): Promise<{ exportUrl: string; message: string }> {
    return this.installWizardService.generateExport(wizardId);
  }
}
