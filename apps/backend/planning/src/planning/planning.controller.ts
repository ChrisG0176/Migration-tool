import { Controller, Get, Post, Param, Body, Query } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { PlanningService } from './planning.service';
import { GenerateRecommendationDto } from './dto/generate-recommendation.dto';
import { CreatePlanDto } from './dto/create-plan.dto';

@ApiTags('planning')
@ApiBearerAuth()
@Controller('planning')
export class PlanningController {
  constructor(private readonly service: PlanningService) {}

  @Post(':migrationProjectId/generate')
  @ApiOperation({ summary: 'Generate an AI recommendation (runbook, summary, checklist, etc.)' })
  generate(
    @Param('migrationProjectId') migrationProjectId: string,
    @Body() body: GenerateRecommendationDto,
  ) { return this.service.generateRecommendation(migrationProjectId, body.type, body.params); }

  @Get(':migrationProjectId/recommendations')
  getRecommendations(
    @Param('migrationProjectId') migrationProjectId: string,
    @Query('type') type?: string,
  ) { return this.service.getRecommendations(migrationProjectId, type); }

  @Get(':migrationProjectId/recommendations/:type/latest')
  getLatest(
    @Param('migrationProjectId') migrationProjectId: string,
    @Param('type') type: string,
  ) { return this.service.getLatestRecommendation(migrationProjectId, type); }

  @Post(':migrationProjectId/plans')
  createPlan(
    @Param('migrationProjectId') migrationProjectId: string,
    @Body() data: CreatePlanDto,
  ) { return this.service.createPlan({ ...data, migrationProjectId }); }

  @Get(':migrationProjectId/plans')
  getPlans(@Param('migrationProjectId') migrationProjectId: string) {
    return this.service.getPlans(migrationProjectId);
  }
}
