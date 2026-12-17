// ProWinTech Migration Suite — planning service — AI-assisted migration planning
import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { MigrationPlanEntity } from './entities/migration-plan.entity';
import { AiRecommendationEntity } from './entities/ai-recommendation.entity';
import { AiAdapterFactory } from '@pwt-ms/ai-adapters';
import type {
  MigrationSummaryParams, InfrastructureSummaryParams,
  MigrationRunbookParams, RollbackPlanParams,
  ValidationChecklistParams, PostMigrationTasksParams,
  ExecutiveSummaryParams, TechnicalSummaryParams,
} from '@pwt-ms/ai-adapters';

export type GenerationType =
  | 'migration-summary' | 'infrastructure-summary' | 'migration-runbook'
  | 'rollback-plan' | 'validation-checklist' | 'post-migration-tasks'
  | 'executive-summary' | 'technical-summary';

@Injectable()
export class PlanningService {
  private readonly logger = new Logger(PlanningService.name);

  constructor(
    @InjectRepository(MigrationPlanEntity) private readonly planRepo: Repository<MigrationPlanEntity>,
    @InjectRepository(AiRecommendationEntity) private readonly aiRepo: Repository<AiRecommendationEntity>,
    private readonly config: ConfigService,
  ) {}

  private getAdapter() {
    return AiAdapterFactory.create({
      provider: (this.config.get('PWT_MS_AI_PROVIDER') ?? 'claude') as 'claude' | 'openai' | 'ollama' | 'azure-openai',
      apiKey: this.config.get('PWT_MS_AI_API_KEY'),
      model: this.config.get('PWT_MS_AI_MODEL'),
    });
  }

  async generateRecommendation(
    migrationProjectId: string,
    type: GenerationType,
    params: unknown,
    tenantId?: string,
  ): Promise<AiRecommendationEntity> {
    this.logger.log(`Generating ${type} for project ${migrationProjectId}`);
    const adapter = this.getAdapter();

    let output;
    switch (type) {
      case 'migration-summary':
        output = await adapter.generateMigrationSummary(params as MigrationSummaryParams);
        break;
      case 'infrastructure-summary':
        output = await adapter.generateInfrastructureSummary(params as InfrastructureSummaryParams);
        break;
      case 'migration-runbook':
        output = await adapter.generateMigrationRunbook(params as MigrationRunbookParams);
        break;
      case 'rollback-plan':
        output = await adapter.generateRollbackPlan(params as RollbackPlanParams);
        break;
      case 'validation-checklist':
        output = await adapter.generateValidationChecklist(params as ValidationChecklistParams);
        break;
      case 'post-migration-tasks':
        output = await adapter.generatePostMigrationTasks(params as PostMigrationTasksParams);
        break;
      case 'executive-summary':
        output = await adapter.generateExecutiveSummary(params as ExecutiveSummaryParams);
        break;
      case 'technical-summary':
        output = await adapter.generateTechnicalSummary(params as TechnicalSummaryParams);
        break;
      default:
        throw new Error(`Unknown generation type: ${type}`);
    }

    const entity = this.aiRepo.create({
      migrationProjectId,
      tenantId: tenantId ?? null,
      type,
      title: output.title,
      contentMd: output.contentMd,
      provider: output.provider,
      promptTokens: output.promptTokens,
      completionTokens: output.completionTokens,
      modelUsed: output.modelUsed,
      generatedAt: output.generatedAt,
      metadata: {},
    });

    return this.aiRepo.save(entity);
  }

  async getRecommendations(migrationProjectId: string, type?: string, tenantId?: string): Promise<AiRecommendationEntity[]> {
    const where: Record<string, string> = { migrationProjectId };
    if (tenantId) where['tenantId'] = tenantId;
    if (type) where['type'] = type;
    return this.aiRepo.find({ where, order: { createdAt: 'DESC' } });
  }

  async getLatestRecommendation(migrationProjectId: string, type: string, tenantId?: string): Promise<AiRecommendationEntity | null> {
    return this.aiRepo.findOne({ where: { migrationProjectId, type, ...(tenantId ? { tenantId } : {}) }, order: { createdAt: 'DESC' } });
  }

  async createPlan(data: Partial<MigrationPlanEntity>, tenantId?: string): Promise<MigrationPlanEntity> {
    const ownership = tenantId !== undefined || data.tenantId !== undefined
      ? { tenantId: tenantId ?? data.tenantId }
      : {};
    const plan = this.planRepo.create({ ...data, ...ownership, status: 'pending' });
    return this.planRepo.save(plan);
  }

  async getPlans(migrationProjectId: string, tenantId?: string): Promise<MigrationPlanEntity[]> {
    return this.planRepo.find({ where: { migrationProjectId, ...(tenantId ? { tenantId } : {}) }, order: { createdAt: 'DESC' } });
  }
}
