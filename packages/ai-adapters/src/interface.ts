import { AiProvider, MigrationScenario, MigrationSubScenario, RiskLevel } from '@pwt-ms/types';

export interface AiBackendConfig {
  provider: AiProvider;
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  maxTokens?: number;
  /** Per-request timeout in ms. Only consumed by adapters without their own SDK-level timeout/retry (e.g. OllamaAdapter). */
  timeoutMs?: number;
}

export interface RunbookGenerationParams {
  projectName: string;
  assets: Array<{ hostname: string; assetType: string; roles: string[] }>;
  waveDescription?: string;
  additionalContext?: string;
}

export interface RiskAssessmentParams {
  projectName: string;
  assets: Array<{ hostname: string; assetType: string; roles: string[] }>;
  migrationPlan: string;
}

// ─── Migration Center AI Params ───────────────────────────────────────────────

export interface MigrationSummaryParams {
  projectName: string;
  scenario: MigrationScenario;
  subScenario: MigrationSubScenario;
  sourceEnvironment: string;
  targetEnvironment: string;
  totalAssets: number;
  categories: string[];
  scheduledCutover?: string;
}

export interface InfrastructureSummaryParams {
  projectName: string;
  hyperVHosts: number;
  hyperVVMs: number;
  standaloneServers: number;
  cloudResources: number;
  totalCpu: number;
  totalRamGb: number;
  totalDiskTb: number;
  clusters: number;
  topServices: string[];
  topRoles: string[];
}

export interface DependencyReportParams {
  projectName: string;
  nodes: Array<{ hostname: string; assetType: string; criticality: string }>;
  edges: Array<{ source: string; target: string; type: string; description?: string }>;
  circularDependencies: string[][];
}

export interface MigrationRunbookParams {
  projectName: string;
  scenario: MigrationScenario;
  subScenario: MigrationSubScenario;
  sourceEnvironment: string;
  targetEnvironment: string;
  assets: Array<{ hostname: string; assetType: string; roles: string[] }>;
  migrationMethod?: string;
  scheduledCutover?: string;
  estimatedDowntimeMinutes?: number;
  engineerNotes?: string;
}

export interface RollbackPlanParams {
  projectName: string;
  scenario: MigrationScenario;
  assets: Array<{ hostname: string; assetType: string }>;
  currentPhase: string;
  completedSteps: string[];
  checkpointLabel?: string;
}

export interface ValidationChecklistParams {
  projectName: string;
  scenario: MigrationScenario;
  subScenario: MigrationSubScenario;
  assets: Array<{ hostname: string; assetType: string; roles: string[] }>;
  migrationMethod?: string;
}

export interface PostMigrationTasksParams {
  projectName: string;
  scenario: MigrationScenario;
  migratedAssets: Array<{ hostname: string; assetType: string; roles: string[] }>;
  targetEnvironment: string;
}

export interface ExecutiveSummaryParams {
  projectName: string;
  scenario: MigrationScenario;
  overallRiskLevel: RiskLevel;
  totalAssets: number;
  estimatedDowntimeMinutes: number;
  scheduledCutover?: string;
  keyRisks: string[];
  keyBenefits: string[];
  estimatedCost?: string;
}

export interface TechnicalSummaryParams {
  projectName: string;
  scenario: MigrationScenario;
  subScenario: MigrationSubScenario;
  sourceEnvironment: string;
  targetEnvironment: string;
  assets: Array<{ hostname: string; assetType: string; roles: string[] }>;
  dependencies: number;
  riskFactors: string[];
  validationChecks: string[];
  migrationMethod?: string;
}

export interface MigrationRiskAnalysisParams {
  projectName: string;
  scenario: MigrationScenario;
  subScenario: MigrationSubScenario;
  assets: Array<{ hostname: string; assetType: string; roles: string[]; criticality: string }>;
  dependencies: Array<{ source: string; target: string; type: string }>;
  estimatedDowntimeMinutes: number;
  hasProductionTraffic: boolean;
  hasClusteredServices: boolean;
  hasExternalDependencies: boolean;
}

export interface MigrationCenterAiOutput {
  contentMd: string;
  title: string;
  provider: AiProvider;
  modelUsed: string;
  promptTokens: number;
  completionTokens: number;
  generatedAt: Date;
}

export interface IAiAdapter {
  generateRunbook(params: RunbookGenerationParams): Promise<string>;
  assessRisk(params: RiskAssessmentParams): Promise<string>;
  chat(systemPrompt: string, userMessage: string): Promise<string>;
  // Migration Center
  generateMigrationSummary(params: MigrationSummaryParams): Promise<MigrationCenterAiOutput>;
  generateInfrastructureSummary(params: InfrastructureSummaryParams): Promise<MigrationCenterAiOutput>;
  generateDependencyReport(params: DependencyReportParams): Promise<MigrationCenterAiOutput>;
  generateMigrationRiskAnalysis(params: MigrationRiskAnalysisParams): Promise<MigrationCenterAiOutput>;
  generateMigrationRunbook(params: MigrationRunbookParams): Promise<MigrationCenterAiOutput>;
  generateRollbackPlan(params: RollbackPlanParams): Promise<MigrationCenterAiOutput>;
  generateValidationChecklist(params: ValidationChecklistParams): Promise<MigrationCenterAiOutput>;
  generatePostMigrationTasks(params: PostMigrationTasksParams): Promise<MigrationCenterAiOutput>;
  generateExecutiveSummary(params: ExecutiveSummaryParams): Promise<MigrationCenterAiOutput>;
  generateTechnicalSummary(params: TechnicalSummaryParams): Promise<MigrationCenterAiOutput>;
}
