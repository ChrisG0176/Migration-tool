// ProWinTech Migration Suite — @pwt-ms/ai-adapters — Ollama local LLM adapter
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

interface OllamaMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

interface OllamaStreamChunk {
  message?: { content?: string };
  done?: boolean;
}

interface OllamaResponse {
  message?: { content?: string };
}

const DEFAULT_TIMEOUT_MS = 120_000;
const MAX_RETRIES = 2;
const BASE_BACKOFF_MS = 500;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

export class OllamaAdapter implements IAiAdapter {
  readonly provider = 'ollama';
  private endpoint: string;
  private model: string;
  private timeoutMs: number;

  constructor(config: AiBackendConfig) {
    this.endpoint = config.baseUrl ?? 'http://localhost:11434';
    this.model = config.model ?? 'llama3';
    this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  // Only retries the initial request/connection (network errors, timeouts,
  // 429/5xx). Once a response has started streaming, a mid-stream failure is
  // surfaced as-is rather than retried, to avoid duplicating partial output.
  private async fetchWithRetry(requestBody: unknown): Promise<Response> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      try {
        const response = await fetch(`${this.endpoint}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(requestBody),
          signal: controller.signal,
        });

        if (!response.ok && isRetryableStatus(response.status) && attempt < MAX_RETRIES) {
          lastError = new Error(`Ollama request failed: ${response.status} ${response.statusText}`);
          await sleep(BASE_BACKOFF_MS * 2 ** attempt);
          continue;
        }

        // Non-retryable (or retries exhausted): return as-is and let the
        // caller decide, so this branch is never mistaken for a thrown
        // network error by the catch block below.
        return response;
      } catch (err) {
        const isAbort = err instanceof Error && err.name === 'AbortError';
        lastError = isAbort ? new Error(`Ollama request timed out after ${this.timeoutMs}ms`) : err;
        if (attempt < MAX_RETRIES) {
          await sleep(BASE_BACKOFF_MS * 2 ** attempt);
          continue;
        }
        throw lastError;
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastError instanceof Error ? lastError : new Error('Ollama request failed');
  }

  private async ollamaChat(messages: OllamaMessage[], stream = false): Promise<string> {
    const response = await this.fetchWithRetry({ model: this.model, messages, stream });

    if (!response.ok) {
      throw new Error(`Ollama request failed: ${response.status} ${response.statusText}`);
    }

    if (stream) {
      if (!response.body) throw new Error('Ollama response body is null');
      let fullText = '';
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          try {
            const chunk = JSON.parse(trimmed) as OllamaStreamChunk;
            fullText += chunk.message?.content ?? '';
          } catch { /* skip malformed */ }
        }
      }
      if (buffer.trim()) {
        try {
          const chunk = JSON.parse(buffer.trim()) as OllamaStreamChunk;
          fullText += chunk.message?.content ?? '';
        } catch { /* ignore */ }
      }
      return fullText;
    }

    const data = (await response.json()) as OllamaResponse;
    return data.message?.content ?? '';
  }

  async generateRunbook(params: RunbookGenerationParams): Promise<string> {
    return this.ollamaChat([
      { role: 'system', content: RUNBOOK_SYSTEM_PROMPT },
      { role: 'user', content: buildRunbookUserPrompt(params) },
    ], true);
  }

  async assessRisk(params: RiskAssessmentParams): Promise<string> {
    return this.ollamaChat([
      { role: 'system', content: RISK_SYSTEM_PROMPT },
      { role: 'user', content: buildRiskUserPrompt(params) },
    ]);
  }

  async chat(systemPrompt: string, userMessage: string): Promise<string> {
    return this.ollamaChat([
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userMessage },
    ]);
  }

  private async generateMigrationCenterContent(
    systemPrompt: string,
    userPrompt: string,
    title: string,
  ): Promise<MigrationCenterAiOutput> {
    const contentMd = await this.ollamaChat([
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ]);
    return {
      contentMd,
      title,
      provider: 'ollama',
      modelUsed: this.model,
      promptTokens: 0,
      completionTokens: 0,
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
