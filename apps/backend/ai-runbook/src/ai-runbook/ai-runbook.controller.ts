import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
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
  ApiParam,
  ApiQuery,
} from '@nestjs/swagger';
import { Roles } from '@pwt-ms/auth-guard';
import { AiRunbookService } from './ai-runbook.service';
import { GenerateRunbookDto } from './dto/generate-runbook.dto';
import { RunbookEntity } from './entities/runbook.entity';

@ApiTags('AI Runbook')
@Controller('ai-runbook')
export class AiRunbookController {
  constructor(private readonly aiRunbookService: AiRunbookService) {}

  @Get('health')
  @ApiOperation({ summary: 'Health check for AI Runbook Service' })
  @ApiResponse({ status: 200, description: 'Service is healthy' })
  health(): { status: string; service: string; timestamp: string } {
    return {
      status: 'ok',
      service: 'ai-runbook',
      timestamp: new Date().toISOString(),
    };
  }

  @Post('runbooks')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Generate AI runbook' })
  @ApiResponse({
    status: 201,
    description: 'Runbook successfully generated and persisted',
    type: RunbookEntity,
  })
  @ApiResponse({ status: 400, description: 'Invalid request payload' })
  @ApiResponse({ status: 429, description: 'Too many requests' })
  async generate(@Body() dto: GenerateRunbookDto): Promise<RunbookEntity> {
    return this.aiRunbookService.generate(dto);
  }

  @Get('runbooks')
  @ApiOperation({ summary: 'List all runbooks for a project' })
  @ApiQuery({
    name: 'projectId',
    required: true,
    description: 'Filter runbooks by project ID',
  })
  @ApiResponse({
    status: 200,
    description: 'List of runbooks for the given project',
    type: [RunbookEntity],
  })
  async findAll(
    @Query('projectId') projectId: string,
  ): Promise<RunbookEntity[]> {
    return this.aiRunbookService.findAll(projectId);
  }

  @Get('runbooks/:runbookId')
  @ApiOperation({ summary: 'Get a single runbook by ID' })
  @ApiParam({ name: 'runbookId', description: 'UUID of the runbook' })
  @ApiResponse({ status: 200, description: 'Runbook found', type: RunbookEntity })
  @ApiResponse({ status: 404, description: 'Runbook not found' })
  async findOne(
    @Param('runbookId') runbookId: string,
  ): Promise<RunbookEntity> {
    return this.aiRunbookService.findOne(runbookId);
  }

  @Patch('runbooks/:runbookId/approve')
  @Roles('admin', 'engineer')
  @ApiOperation({ summary: 'Approve a runbook (sets status to approved)' })
  @ApiParam({ name: 'runbookId', description: 'UUID of the runbook to approve' })
  @ApiResponse({
    status: 200,
    description: 'Runbook approved successfully',
    type: RunbookEntity,
  })
  @ApiResponse({ status: 404, description: 'Runbook not found' })
  async approve(
    @Param('runbookId') runbookId: string,
  ): Promise<RunbookEntity> {
    return this.aiRunbookService.approve(runbookId);
  }

  @Delete('runbooks/:runbookId')
  @Roles('admin', 'engineer')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a runbook by ID' })
  @ApiParam({ name: 'runbookId', description: 'UUID of the runbook to delete' })
  @ApiResponse({ status: 204, description: 'Runbook deleted successfully' })
  @ApiResponse({ status: 404, description: 'Runbook not found' })
  async remove(@Param('runbookId') runbookId: string): Promise<void> {
    return this.aiRunbookService.remove(runbookId);
  }

  @Get('runbooks/:runbookId/export')
  @ApiOperation({ summary: 'Export a runbook as markdown' })
  @ApiParam({ name: 'runbookId', description: 'UUID of the runbook to export' })
  @ApiResponse({
    status: 200,
    description: 'Runbook content exported as markdown',
    schema: {
      type: 'object',
      properties: {
        format: { type: 'string', example: 'markdown' },
        content: { type: 'string' },
      },
    },
  })
  @ApiResponse({ status: 404, description: 'Runbook not found' })
  async exportMarkdown(
    @Param('runbookId') runbookId: string,
  ): Promise<{ format: string; content: string }> {
    return this.aiRunbookService.exportMarkdown(runbookId);
  }
}
