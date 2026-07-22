// ProWinTech Migration Suite — @pwt-ms/ai-adapters — OpenAI adapter
import OpenAI from 'openai';
import type {
  AiBackendConfig,
  IAiAdapter,
  RunbookGenerationParams, RiskAssessmentParams,
  MigrationSummaryParams, InfrastructureSummaryParams,
  DependencyReportParams, MigrationRiskAnalysisParams,
  MigrationRunbookParams, RollbackPlanParams,
  ValidationChecklistParams, PostMigrationTasksParams,
  ExecutiveSummaryParams, TechnicalSummaryParams,
  MigrationCenterAiOutput,
} from '../interface';
import {
  RUNBOOK_SYSTEM_PROMPT, RISK_SYSTEM_PROMPT,
  MIGRATION_CENTER_SYSTEM_PROMPT, EXECUTIVE_SUMMARY_SYSTEM_PROMPT,
  buildRunbookUserPrompt, buildRiskUserPrompt,
  buildMigrationSummaryPrompt, buildInfrastructureSummaryPrompt,
  buildDependencyReportPrompt, buildMigrationRiskAnalysisPrompt,
  buildMigrationRunbookPrompt, buildRollbackPlanPrompt,
  buildValidationChecklistPrompt, buildPostMigrationTasksPrompt,
  buildExecutiveSummaryPrompt, buildTechnicalSummaryPrompt,
} from '../prompts';

export class OpenAiAdapter implements IAiAdapter {
  readonly provider = 'openai';
  private client: OpenAI;
  private model: string;

  constructor(config: AiBackendConfig) {
    this.client = new OpenAI({
      apiKey: config.apiKey,
      baseURL: config.baseUrl,
    });
    this.model = config.model ?? 'gpt-4o';
  }

  async generateRunbook(params: RunbookGenerationParams): Promise<string> {
    const response = await this.client.chat.completions.create({
      model: this.model,
      stream: false,
      messages: [
        { role: 'system', content: RUNBOOK_SYSTEM_PROMPT },
        { role: 'user', content: buildRunbookUserPrompt(params) },
      ],
    });
    return response.choices[0]?.message?.content ?? '';
  }

  async assessRisk(params: RiskAssessmentParams): Promise<string> {
    const response = await this.client.chat.completions.create({
      model: this.model,
      stream: false,
      messages: [
        { role: 'system', content: RISK_SYSTEM_PROMPT },
        { role: 'user', content: buildRiskUserPrompt(params) },
      ],
    });
    return response.choices[0]?.message?.content ?? '';
  }

  async chat(systemPrompt: string, userMessage: string): Promise<string> {
    const response = await this.client.chat.completions.create({
      model: this.model,
      stream: false,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userMessage },
      ],
    });
    return response.choices[0]?.message?.content ?? '';
  }

  private async generateMigrationCenterContent(
    systemPrompt: string,
    userPrompt: string,
    title: string,
  ): Promise<MigrationCenterAiOutput> {
    const response = await this.client.chat.completions.create({
      model: this.model,
      stream: false,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    });
    const contentMd = response.choices[0]?.message?.content ?? '';
    const usage = response.usage;
    return {
      contentMd,
      title,
      provider: 'openai',
      modelUsed: this.model,
      promptTokens: usage?.prompt_tokens ?? 0,
      completionTokens: usage?.completion_tokens ?? 0,
      generatedAt: new Date(),
    };
  }

  async generateMigrationSummary(params: MigrationSummaryParams): Promise<MigrationCenterAiOutput> {
    return this.generateMigrationCenterContent(MIGRATION_CENTER_SYSTEM_PROMPT, buildMigrationSummaryPrompt(params), `Migration Summary — ${params.projectName}`);
  }

  async generateInfrastructureSummary(params: InfrastructureSummaryParams): Promise<MigrationCenterAiOutput> {
    return this.generateMigrationCenterContent(MIGRATION_CENTER_SYSTEM_PROMPT, buildInfrastructureSummaryPrompt(params), `Infrastructure Summary — ${params.projectName}`);
  }

  async generateDependencyReport(params: DependencyReportParams): Promise<MigrationCenterAiOutput> {
    return this.generateMigrationCenterContent(MIGRATION_CENTER_SYSTEM_PROMPT, buildDependencyReportPrompt(params), `Dependency Report — ${params.projectName}`);
  }

  async generateMigrationRiskAnalysis(params: MigrationRiskAnalysisParams): Promise<MigrationCenterAiOutput> {
    return this.generateMigrationCenterContent(MIGRATION_CENTER_SYSTEM_PROMPT, buildMigrationRiskAnalysisPrompt(params), `Risk Analysis — ${params.projectName}`);
  }

  async generateMigrationRunbook(params: MigrationRunbookParams): Promise<MigrationCenterAiOutput> {
    return this.generateMigrationCenterContent(MIGRATION_CENTER_SYSTEM_PROMPT, buildMigrationRunbookPrompt(params), `Migration Runbook — ${params.projectName}`);
  }

  async generateRollbackPlan(params: RollbackPlanParams): Promise<MigrationCenterAiOutput> {
    return this.generateMigrationCenterContent(MIGRATION_CENTER_SYSTEM_PROMPT, buildRollbackPlanPrompt(params), `Rollback Plan — ${params.projectName}`);
  }

  async generateValidationChecklist(params: ValidationChecklistParams): Promise<MigrationCenterAiOutput> {
    return this.generateMigrationCenterContent(MIGRATION_CENTER_SYSTEM_PROMPT, buildValidationChecklistPrompt(params), `Validation Checklist — ${params.projectName}`);
  }

  async generatePostMigrationTasks(params: PostMigrationTasksParams): Promise<MigrationCenterAiOutput> {
    return this.generateMigrationCenterContent(MIGRATION_CENTER_SYSTEM_PROMPT, buildPostMigrationTasksPrompt(params), `Post-Migration Tasks — ${params.projectName}`);
  }

  async generateExecutiveSummary(params: ExecutiveSummaryParams): Promise<MigrationCenterAiOutput> {
    return this.generateMigrationCenterContent(EXECUTIVE_SUMMARY_SYSTEM_PROMPT, buildExecutiveSummaryPrompt(params), `Executive Summary — ${params.projectName}`);
  }

  async generateTechnicalSummary(params: TechnicalSummaryParams): Promise<MigrationCenterAiOutput> {
    return this.generateMigrationCenterContent(MIGRATION_CENTER_SYSTEM_PROMPT, buildTechnicalSummaryPrompt(params), `Technical Summary — ${params.projectName}`);
  }
}
