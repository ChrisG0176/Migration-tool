import { Controller, Get, Post, Param, Body } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { CurrentTenant, Roles } from '@pwt-ms/auth-guard';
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
    @CurrentTenant() tenantId?: string,
  ) { return tenantId ? this.service.analyzeRisk(migrationProjectId, params, tenantId) : this.service.analyzeRisk(migrationProjectId, params); }

  @Post(':migrationProjectId/assess')
  @Roles('admin', 'engineer')
  @ApiOperation({ summary: 'Run deterministic, evidence-based risk assessment' })
  assess(
    @Param('migrationProjectId') migrationProjectId: string,
    @Body() params: MigrationRiskAnalysisDto,
    @CurrentTenant() tenantId?: string,
  ) { return tenantId ? this.service.assessDeterministically(migrationProjectId, params, tenantId) : this.service.assessDeterministically(migrationProjectId, params); }

  @Post(':migrationProjectId/assess/inventory')
  @Roles('admin', 'engineer')
  @ApiOperation({ summary: 'Assess a physical inventory against a Hyper-V host snapshot' })
  assessInventory(
    @Param('migrationProjectId') migrationProjectId: string,
    @Body() input: InventoryAssessmentDto,
    @CurrentTenant() tenantId?: string,
  ) { return tenantId ? this.service.assessFromInventory(migrationProjectId, input, tenantId) : this.service.assessFromInventory(migrationProjectId, input); }

  @Get(':migrationProjectId/latest')
  getLatest(@Param('migrationProjectId') migrationProjectId: string, @CurrentTenant() tenantId?: string) {
    return tenantId ? this.service.getLatest(migrationProjectId, tenantId) : this.service.getLatest(migrationProjectId);
  }

  @Get(':migrationProjectId')
  getAll(@Param('migrationProjectId') migrationProjectId: string, @CurrentTenant() tenantId?: string) {
    return tenantId ? this.service.getAll(migrationProjectId, tenantId) : this.service.getAll(migrationProjectId);
  }

  @Get(':migrationProjectId/latest/findings')
  getLatestFindings(@Param('migrationProjectId') migrationProjectId: string, @CurrentTenant() tenantId?: string) {
    return tenantId ? this.service.getLatestFindings(migrationProjectId, tenantId) : this.service.getLatestFindings(migrationProjectId);
  }
}
