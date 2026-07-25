import {
  Controller,
  Get,
  Post,
  Delete,
  Body,
  Param,
  Query,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiQuery,
  ApiParam,
} from '@nestjs/swagger';
import { Roles } from '@pwt-ms/auth-guard';
import { ReportsService } from './reports.service';
import { CreateReportDto } from './dto/create-report.dto';
import { ReportEntity } from './entities/report.entity';

@ApiTags('Reports')
@Controller('reports')
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  @Get('health')
  @ApiOperation({ summary: 'Health check', description: 'Returns service health status' })
  @ApiResponse({ status: 200, description: 'Service is healthy' })
  health(): { status: string; service: string } {
    return { status: 'ok', service: 'reports' };
  }

  @Post()
  @ApiOperation({
    summary: 'Generate report',
    description: 'Creates a new report for a migration project. If no content is provided a stub is auto-generated based on the report type.',
  })
  @ApiResponse({
    status: 201,
    description: 'Report created successfully',
    type: ReportEntity,
  })
  @ApiResponse({ status: 400, description: 'Invalid request payload' })
  @ApiResponse({ status: 429, description: 'Too many requests' })
  create(@Body() dto: CreateReportDto): Promise<ReportEntity> {
    return this.reportsService.create(dto);
  }

  @Get()
  @ApiOperation({
    summary: 'List reports',
    description: 'Returns all reports for a given project, optionally filtered by type.',
  })
  @ApiQuery({ name: 'projectId', required: true, description: 'Project ID to filter by' })
  @ApiQuery({
    name: 'type',
    required: false,
    description: 'Optional report type filter',
    enum: ['executive-summary', 'technical-detail', 'risk-assessment', 'wave-report', 'handoff'],
  })
  @ApiResponse({
    status: 200,
    description: 'List of reports',
    type: [ReportEntity],
  })
  @ApiResponse({ status: 400, description: 'projectId query param is required' })
  findAll(
    @Query('projectId') projectId: string,
    @Query('type') type?: string,
  ): Promise<ReportEntity[]> {
    return this.reportsService.findAll(projectId, type);
  }

  @Get(':reportId')
  @ApiOperation({
    summary: 'Get report by ID',
    description: 'Returns a single report by its UUID.',
  })
  @ApiParam({ name: 'reportId', description: 'Report UUID' })
  @ApiResponse({ status: 200, description: 'Report found', type: ReportEntity })
  @ApiResponse({ status: 404, description: 'Report not found' })
  findOne(@Param('reportId') reportId: string): Promise<ReportEntity> {
    return this.reportsService.findOne(reportId);
  }

  @Delete(':reportId')
  @Roles('admin', 'engineer')
  @ApiOperation({
    summary: 'Delete report',
    description: 'Permanently removes a report by its UUID.',
  })
  @ApiParam({ name: 'reportId', description: 'Report UUID' })
  @ApiResponse({ status: 200, description: 'Report deleted' })
  @ApiResponse({ status: 404, description: 'Report not found' })
  remove(@Param('reportId') reportId: string): Promise<void> {
    return this.reportsService.remove(reportId);
  }

  @Get(':reportId/export')
  @ApiOperation({
    summary: 'Export report',
    description: 'Returns export-ready data for a report including content, format, exportUrl and title.',
  })
  @ApiParam({ name: 'reportId', description: 'Report UUID' })
  @ApiResponse({
    status: 200,
    description: 'Export data',
    schema: {
      type: 'object',
      properties: {
        format: { type: 'string' },
        content: { type: 'string' },
        exportUrl: { type: 'string', nullable: true },
        title: { type: 'string' },
      },
    },
  })
  @ApiResponse({ status: 404, description: 'Report not found' })
  getExport(
    @Param('reportId') reportId: string,
  ): Promise<{ format: string; content: string; exportUrl: string | null; title: string }> {
    return this.reportsService.getExport(reportId);
  }
}
