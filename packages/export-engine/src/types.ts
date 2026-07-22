// ProWinTech Migration Suite — @pwt-ms/export-engine — export data interfaces
import type { Asset, MigrationWave, DiagnosticResult, RiskFactor, MigrationPhase } from '@pwt-ms/types';

export interface InstallWizardOutputs {
  projectName: string;
  clientName: string;
  environmentSize: string;
  generatedAt: Date;
  subnets: Array<{ network: string; cidr: number; gateway: string; purpose: string; vlanId?: number }>;
  vlans: Array<{ id: number; name: string; subnet: string; purpose: string }>;
  serverRoles: string[];
  gpoBaseline: Record<string, unknown>;
  firewallRules: Array<{ direction: string; protocol: string; port: string; source: string; destination: string; action: string }>;
}

export interface HandoffReportData {
  projectName: string;
  clientName: string;
  completedAt: Date;
  engineer: string;
  waves: MigrationWave[];
  assets: Asset[];
  knownIssues: string[];
  nextSteps: string[];
}

export interface IncidentReportData {
  sessionId: string;
  clientName: string;
  symptom: string;
  timeline: DiagnosticResult[];
  rootCause: string;
  resolution: string;
  preventionSteps: string[];
  engineer: string;
  createdAt: Date;
}

export interface InfrastructureInventoryReportData {
  projectName: string;
  clientName: string;
  generatedAt: Date;
  hyperVHosts: Array<{
    hostname: string;
    address: string;
    totalVMs: number;
    runningVMs: number;
    memoryGb: number;
    cpuCores: number;
    osVersion: string;
  }>;
  standaloneServers: Array<{
    hostname: string;
    ipAddress: string;
    osType: string;
    osVersion: string;
    cpuCores: number;
    memoryGb: number;
    diskGb: number;
  }>;
  cloudResources: Array<{
    provider: string;
    resourceType: string;
    name: string;
    region: string;
    status: string;
  }>;
}

export interface MigrationPlanReportData {
  projectName: string;
  clientName: string;
  scenario: string;
  sourceEnvironment: string;
  targetEnvironment: string;
  phases: MigrationPhase[];
  estimatedDurationDays: number;
  estimatedDowntimeMinutes: number;
  generatedAt: Date;
  engineer: string;
  notes: string;
}

export interface ValidationResultsReportData {
  projectName: string;
  clientName: string;
  generatedAt: Date;
  totalChecks: number;
  passedChecks: number;
  failedChecks: number;
  pendingChecks: number;
  checks: Array<{
    name: string;
    category: string;
    status: string;
    result: string | null;
    message: string | null;
    durationMs: number | null;
  }>;
}

export interface RiskReportData {
  projectName: string;
  clientName: string;
  generatedAt: Date;
  overallRiskLevel: string;
  overallScore: number;
  riskFactors: RiskFactor[];
  aiAnalysis: string;
  recommendations: string[];
}

export interface ExecutiveSummaryReportData {
  projectName: string;
  clientName: string;
  generatedAt: Date;
  scenario: string;
  sourceEnvironment: string;
  targetEnvironment: string;
  totalAssets: number;
  completedPhases: number;
  totalPhases: number;
  overallRiskLevel: string;
  estimatedCompletionDate: Date | null;
  keyMilestones: Array<{ name: string; status: string; date: string | null }>;
  executiveSummaryText: string;
  businessBenefits: string[];
  risks: string[];
  nextSteps: string[];
}

export interface TechnicalSummaryReportData {
  projectName: string;
  clientName: string;
  generatedAt: Date;
  architectureOverview: string;
  networkChanges: string[];
  storageChanges: string[];
  computeChanges: string[];
  securityConsiderations: string[];
  performanceBaselines: Array<{ metric: string; before: string; after: string }>;
  rollbackProcedures: string[];
  postMigrationTasks: string[];
}

export type ReportFormat = 'pdf' | 'docx' | 'json' | 'csv' | 'zip';
