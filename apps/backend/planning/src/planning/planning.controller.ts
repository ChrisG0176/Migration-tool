import { Controller, Get, Post, Param, Body, Query } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { CurrentTenant, Roles } from '@pwt-ms/auth-guard';
import { PlanningService } from './planning.service';
import { GenerateRecommendationDto } from './dto/generate-recommendation.dto';
import { CreatePlanDto } from './dto/create-plan.dto';

@ApiTags('planning')
@ApiBearerAuth()
@Controller('planning')
export class PlanningController {
  constructor(private readonly service: PlanningService) {}

  @Post(':migrationProjectId/generate')
  @Roles('admin', 'engineer')
  @ApiOperation({ summary: 'Generate an AI recommendation (runbook, summary, checklist, etc.)' })
  generate(
    @Param('migrationProjectId') migrationProjectId: string,
    @Body() body: GenerateRecommendationDto,
    @CurrentTenant() tenantId?: string,
  ) { return tenantId
    ? this.service.generateRecommendation(migrationProjectId, body.type, body.params, tenantId)
    : this.service.generateRecommendation(migrationProjectId, body.type, body.params); }

  @Get(':migrationProjectId/recommendations')
  getRecommendations(
    @Param('migrationProjectId') migrationProjectId: string,
    @Query('type') type?: string,
    @CurrentTenant() tenantId?: string,
  ) { return tenantId
    ? this.service.getRecommendations(migrationProjectId, type, tenantId)
    : this.service.getRecommendations(migrationProjectId, type); }

  @Get(':migrationProjectId/recommendations/:type/latest')
  getLatest(
    @Param('migrationProjectId') migrationProjectId: string,
    @Param('type') type: string,
    @CurrentTenant() tenantId?: string,
  ) { return tenantId
    ? this.service.getLatestRecommendation(migrationProjectId, type, tenantId)
    : this.service.getLatestRecommendation(migrationProjectId, type); }

  @Post(':migrationProjectId/plans')
  @Roles('admin', 'engineer')
  createPlan(
    @Param('migrationProjectId') migrationProjectId: string,
    @Body() data: CreatePlanDto,
    @CurrentTenant() tenantId?: string,
  ) { return tenantId
    ? this.service.createPlan({ ...data, migrationProjectId }, tenantId)
    : this.service.createPlan({ ...data, migrationProjectId }); }

  @Get(':migrationProjectId/plans')
  getPlans(@Param('migrationProjectId') migrationProjectId: string, @CurrentTenant() tenantId?: string) {
    return tenantId ? this.service.getPlans(migrationProjectId, tenantId) : this.service.getPlans(migrationProjectId);
  }
}
