import { Controller, Get, Post, Param, Body } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { Roles } from '@pwt-ms/auth-guard';
import { RiskAnalysisService } from './risk-analysis.service';
import { MigrationRiskAnalysisDto } from './dto/migration-risk-analysis.dto';
import { InventoryAssessmentDto } from './dto/inventory-assessment.dto';

@ApiTags('risk-analysis')
@ApiBearerAuth()
@Controller('risk-analysis')
export class RiskAnalysisController {
  constructor(private readonly service: RiskAnalysisService) {}

  @Post(':migrationProjectId/analyze')
  @Roles('admin', 'engineer')
  @ApiOperation({ summary: 'Run AI-powered risk analysis for a migration project' })
  analyze(
    @Param('migrationProjectId') migrationProjectId: string,
    @Body() params: MigrationRiskAnalysisDto,
  ) { return this.service.analyzeRisk(migrationProjectId, params); }

  @Post(':migrationProjectId/assess')
  @Roles('admin', 'engineer')
  @ApiOperation({ summary: 'Run deterministic, evidence-based risk assessment' })
  assess(
    @Param('migrationProjectId') migrationProjectId: string,
    @Body() params: MigrationRiskAnalysisDto,
  ) { return this.service.assessDeterministically(migrationProjectId, params); }

  @Post(':migrationProjectId/assess/inventory')
  @Roles('admin', 'engineer')
  @ApiOperation({ summary: 'Assess a physical inventory against a Hyper-V host snapshot' })
  assessInventory(
    @Param('migrationProjectId') migrationProjectId: string,
    @Body() input: InventoryAssessmentDto,
  ) { return this.service.assessFromInventory(migrationProjectId, input); }

  @Get(':migrationProjectId/latest')
  getLatest(@Param('migrationProjectId') migrationProjectId: string) {
    return this.service.getLatest(migrationProjectId);
  }

  @Get(':migrationProjectId')
  getAll(@Param('migrationProjectId') migrationProjectId: string) {
    return this.service.getAll(migrationProjectId);
  }

  @Get(':migrationProjectId/latest/findings')
  getLatestFindings(@Param('migrationProjectId') migrationProjectId: string) {
    return this.service.getLatestFindings(migrationProjectId);
  }
}
