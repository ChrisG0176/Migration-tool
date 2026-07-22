// ProWinTech Migration Suite — @pwt-ms/ai-adapters — Claude (Anthropic) adapter
import Anthropic from '@anthropic-ai/sdk';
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

export class ClaudeAdapter implements IAiAdapter {
  readonly provider = 'claude';
  private client: Anthropic;
  private model: string;

  constructor(config: AiBackendConfig) {
    this.client = new Anthropic({ apiKey: config.apiKey });
    this.model = config.model ?? 'claude-sonnet-4-6';
  }

  async generateRunbook(params: RunbookGenerationParams): Promise<string> {
    let fullText = '';

    const stream = await this.client.messages.stream({
      model: this.model,
      max_tokens: 8192,
      system: RUNBOOK_SYSTEM_PROMPT,
      messages: [{ role: 'user', content: buildRunbookUserPrompt(params) }],
    });

    for await (const event of stream) {
      if (
        event.type === 'content_block_delta' &&
        event.delta.type === 'text_delta'
      ) {
        fullText += event.delta.text;
      }
    }

    return fullText;
  }

  async assessRisk(params: RiskAssessmentParams): Promise<string> {
    const response = await this.client.messages.create({
      model: this.model,
      max_tokens: 2048,
      system: RISK_SYSTEM_PROMPT,
      messages: [{ role: 'user', content: buildRiskUserPrompt(params) }],
    });

    return response.content[0].type === 'text' ? response.content[0].text : '';
  }

  async chat(systemPrompt: string, userMessage: string): Promise<string> {
    const response = await this.client.messages.create({
      model: this.model,
      max_tokens: 2048,
      system: systemPrompt,
      messages: [{ role: 'user', content: userMessage }],
    });

    return response.content[0].type === 'text' ? response.content[0].text : '';
  }

  // ─── Migration Center methods ───────────────────────────────────────────────

  private async generateMigrationCenterContent(
    systemPrompt: string,
    userPrompt: string,
    title: string,
    maxTokens = 8192,
  ): Promise<MigrationCenterAiOutput> {
    const response = await this.client.messages.create({
      model: this.model,
      max_tokens: maxTokens,
      system: systemPrompt,
      messages: [{ role: 'user', content: userPrompt }],
    });

    const contentMd = response.content[0].type === 'text' ? response.content[0].text : '';
    const usage = response.usage;

    return {
      contentMd,
      title,
      provider: 'claude',
      modelUsed: this.model,
      promptTokens: usage.input_tokens,
      completionTokens: usage.output_tokens,
      generatedAt: new Date(),
    };
  }

  async generateMigrationSummary(params: MigrationSummaryParams): Promise<MigrationCenterAiOutput> {
    return this.generateMigrationCenterContent(
      MIGRATION_CENTER_SYSTEM_PROMPT,
      buildMigrationSummaryPrompt(params),
      `Migration Summary — ${params.projectName}`,
    );
  }

  async generateInfrastructureSummary(params: InfrastructureSummaryParams): Promise<MigrationCenterAiOutput> {
    return this.generateMigrationCenterContent(
      MIGRATION_CENTER_SYSTEM_PROMPT,
      buildInfrastructureSummaryPrompt(params),
      `Infrastructure Summary — ${params.projectName}`,
    );
  }

  async generateDependencyReport(params: DependencyReportParams): Promise<MigrationCenterAiOutput> {
    return this.generateMigrationCenterContent(
      MIGRATION_CENTER_SYSTEM_PROMPT,
      buildDependencyReportPrompt(params),
      `Dependency Report — ${params.projectName}`,
    );
  }

  async generateMigrationRiskAnalysis(params: MigrationRiskAnalysisParams): Promise<MigrationCenterAiOutput> {
    return this.generateMigrationCenterContent(
      MIGRATION_CENTER_SYSTEM_PROMPT,
      buildMigrationRiskAnalysisPrompt(params),
      `Risk Analysis — ${params.projectName}`,
      4096,
    );
  }

  async generateMigrationRunbook(params: MigrationRunbookParams): Promise<MigrationCenterAiOutput> {
    return this.generateMigrationCenterContent(
      MIGRATION_CENTER_SYSTEM_PROMPT,
      buildMigrationRunbookPrompt(params),
      `Migration Runbook — ${params.projectName}`,
      16384,
    );
  }

  async generateRollbackPlan(params: RollbackPlanParams): Promise<MigrationCenterAiOutput> {
    return this.generateMigrationCenterContent(
      MIGRATION_CENTER_SYSTEM_PROMPT,
      buildRollbackPlanPrompt(params),
      `Rollback Plan — ${params.projectName}`,
    );
  }

  async generateValidationChecklist(params: ValidationChecklistParams): Promise<MigrationCenterAiOutput> {
    return this.generateMigrationCenterContent(
      MIGRATION_CENTER_SYSTEM_PROMPT,
      buildValidationChecklistPrompt(params),
      `Validation Checklist — ${params.projectName}`,
    );
  }

  async generatePostMigrationTasks(params: PostMigrationTasksParams): Promise<MigrationCenterAiOutput> {
    return this.generateMigrationCenterContent(
      MIGRATION_CENTER_SYSTEM_PROMPT,
      buildPostMigrationTasksPrompt(params),
      `Post-Migration Tasks — ${params.projectName}`,
    );
  }

  async generateExecutiveSummary(params: ExecutiveSummaryParams): Promise<MigrationCenterAiOutput> {
    return this.generateMigrationCenterContent(
      EXECUTIVE_SUMMARY_SYSTEM_PROMPT,
      buildExecutiveSummaryPrompt(params),
      `Executive Summary — ${params.projectName}`,
    );
  }

  async generateTechnicalSummary(params: TechnicalSummaryParams): Promise<MigrationCenterAiOutput> {
    return this.generateMigrationCenterContent(
      MIGRATION_CENTER_SYSTEM_PROMPT,
      buildTechnicalSummaryPrompt(params),
      `Technical Summary — ${params.projectName}`,
    );
  }
}
