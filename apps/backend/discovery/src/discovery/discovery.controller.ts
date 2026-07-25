// ProWinTech Migration Suite — discovery service — REST controller
import {
  Controller, Post, Get, Param, Body, UploadedFile,
  UseInterceptors, Get as GetDeco, BadRequestException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiOperation, ApiResponse, ApiTags, ApiConsumes } from '@nestjs/swagger';
import { DiscoveryService } from './discovery.service';
import { CreateScanDto } from './dto/create-scan.dto';
import { importFileFilter, MAX_IMPORT_FILE_BYTES } from './validators/import-file-filter';

@ApiTags('discovery')
@Controller('discovery')
export class DiscoveryController {
  constructor(private readonly svc: DiscoveryService) {}

  @GetDeco('health')
  @ApiOperation({ summary: 'Health check' })
  health() {
    return { status: 'ok', service: 'discovery', version: '1.0.0', uptime: process.uptime(), timestamp: new Date().toISOString() };
  }

  @Post('scan')
  @ApiOperation({ summary: 'Start async discovery scan' })
  @ApiResponse({ status: 201, description: 'Scan job queued, returns jobId' })
  async startScan(@Body() dto: CreateScanDto) {
    return this.svc.enqueueScan(dto);
  }

  @Get('jobs/:jobId')
  @ApiOperation({ summary: 'Get scan job status and partial results' })
  async getJob(@Param('jobId') jobId: string) {
    return this.svc.getJobStatus(jobId);
  }

  @Post('import')
  @ApiOperation({ summary: 'Import assets from JSON or CSV file — returns { jobId } immediately' })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_IMPORT_FILE_BYTES },
      fileFilter: importFileFilter,
    }),
  )
  async importFile(
    @UploadedFile() file: Express.Multer.File,
    @Body('projectId') projectId: string,
  ) {
    if (!file) {
      throw new BadRequestException('No file uploaded, or file rejected as an unsupported type');
    }
    return this.svc.importFile(file, projectId);
  }

  @Get('import/:jobId/status')
  @ApiOperation({ summary: 'Poll import job status — returns { status, imported, failed, errors[] }' })
  async getImportStatus(@Param('jobId') jobId: string) {
    return this.svc.getImportStatus(jobId);
  }

  @Get('assets/:projectId')
  @ApiOperation({ summary: 'List all discovered assets for a project' })
  async getAssets(@Param('projectId') projectId: string) {
    return this.svc.getAssets(projectId);
  }
}
