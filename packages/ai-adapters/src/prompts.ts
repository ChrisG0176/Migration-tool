import {
  RunbookGenerationParams, RiskAssessmentParams,
  MigrationSummaryParams, InfrastructureSummaryParams,
  DependencyReportParams, MigrationRiskAnalysisParams,
  MigrationRunbookParams, RollbackPlanParams,
  ValidationChecklistParams, PostMigrationTasksParams,
  ExecutiveSummaryParams, TechnicalSummaryParams,
} from './interface';

export const RUNBOOK_SYSTEM_PROMPT =
  'You are an expert MSP migration engineer. Generate detailed, step-by-step technical runbooks ' +
  'for infrastructure migration projects. Format your response in Markdown with clear sections: ' +
  'Overview, Prerequisites, Pre-Migration Checklist, Migration Steps (numbered), Rollback Plan, ' +
  'and Post-Migration Validation. Be specific, include commands where applicable, and flag risks.';

export const RISK_SYSTEM_PROMPT =
  'You are a senior infrastructure risk analyst. Assess migration risks for MSP projects. ' +
  'Format your response in Markdown with sections: Executive Summary, Risk Matrix (as a table ' +
  'with columns: Risk, Likelihood, Impact, Mitigation), Critical Dependencies, Recommended ' +
  'Pre-Migration Actions, and Overall Risk Score (Low/Medium/High/Critical).';

export function buildRunbookUserPrompt(params: RunbookGenerationParams): string {
  const assetList = params.assets
    .map((a) => `- ${a.hostname} (${a.assetType})${a.roles.length ? ': ' + a.roles.join(', ') : ''}`)
    .join('\n');

  return (
    'Generate a migration runbook for the following project:\n\n' +
    'Project: ' + params.projectName + '\n\n' +
    'Assets to migrate:\n' + assetList + '\n\n' +
    (params.waveDescription ? 'Wave description: ' + params.waveDescription + '\n\n' : '') +
    (params.additionalContext ? 'Additional context:\n' + params.additionalContext + '\n\n' : '') +
    'Please provide a complete, production-ready runbook.'
  );
}

export function buildRiskUserPrompt(params: RiskAssessmentParams): string {
  const assetList = params.assets
    .map((a) => `- ${a.hostname} (${a.assetType})${a.roles.length ? ': ' + a.roles.join(', ') : ''}`)
    .join('\n');

  return (
    'Assess migration risks for the following project:\n\n' +
    'Project: ' + params.projectName + '\n\n' +
    'Assets:\n' + assetList + '\n\n' +
    'Migration Plan:\n' + params.migrationPlan + '\n\n' +
    'Provide a thorough risk assessment with actionable mitigations.'
  );
}

// ─── Migration Center System Prompts ─────────────────────────────────────────

export const MIGRATION_CENTER_SYSTEM_PROMPT =
  'You are an expert enterprise infrastructure migration architect and MSP engineer with 20+ years of experience. ' +
  'You specialise in Active Directory, VMware, Hyper-V, standalone server, and cloud migrations. ' +
  'Write in clear, professional technical language. Use Markdown formatting with headings, tables, and numbered lists. ' +
  'Be specific, actionable, and flag all risks with mitigations.';

export const EXECUTIVE_SUMMARY_SYSTEM_PROMPT =
  'You are a senior technology consultant preparing board-level migration reports. ' +
  'Use clear, concise business language. Avoid deep technical jargon. ' +
  'Focus on business impact, risk, cost, timelines, and outcomes. ' +
  'Format with an Executive Overview, Key Findings, Risk Summary, Timeline, and Recommendations sections.';

// ─── Migration Center User Prompt Builders ────────────────────────────────────

export function buildMigrationSummaryPrompt(p: MigrationSummaryParams): string {
  return (
    `Generate a Migration Project Summary for the following:\n\n` +
    `Project: ${p.projectName}\n` +
    `Scenario: ${p.scenario} (${p.subScenario})\n` +
    `Source: ${p.sourceEnvironment}\n` +
    `Target: ${p.targetEnvironment}\n` +
    `Total Assets: ${p.totalAssets}\n` +
    `Categories: ${p.categories.join(', ')}\n` +
    (p.scheduledCutover ? `Scheduled Cutover: ${p.scheduledCutover}\n` : '') +
    `\nInclude: Project Overview, Scope Summary, Migration Approach, Key Milestones, Assumptions and Constraints, and Success Criteria.`
  );
}

export function buildInfrastructureSummaryPrompt(p: InfrastructureSummaryParams): string {
  return (
    `Generate an Infrastructure Inventory Summary for:\n\n` +
    `Project: ${p.projectName}\n\n` +
    `Discovered Assets:\n` +
    `- Hyper-V Hosts: ${p.hyperVHosts}\n` +
    `- Hyper-V VMs: ${p.hyperVVMs}\n` +
    `- Standalone Servers: ${p.standaloneServers}\n` +
    `- Cloud Resources: ${p.cloudResources}\n` +
    `- Failover Clusters: ${p.clusters}\n\n` +
    `Total Resources:\n` +
    `- CPU Cores: ${p.totalCpu}\n` +
    `- RAM: ${p.totalRamGb} GB\n` +
    `- Storage: ${p.totalDiskTb} TB\n\n` +
    `Top Services: ${p.topServices.join(', ')}\n` +
    `Top Roles: ${p.topRoles.join(', ')}\n\n` +
    `Provide: Executive Overview, Asset Breakdown by Category, Resource Utilisation Analysis, ` +
    `Service and Role Inventory, Storage Assessment, and Migration Readiness Notes.`
  );
}

export function buildDependencyReportPrompt(p: DependencyReportParams): string {
  const nodeList = p.nodes.map((n) => `- ${n.hostname} (${n.assetType}, ${n.criticality})`).join('\n');
  const edgeList = p.edges.map((e) => `- ${e.source} → ${e.target} [${e.type}]${e.description ? ': ' + e.description : ''}`).join('\n');
  const circular = p.circularDependencies.length
    ? p.circularDependencies.map((c) => c.join(' → ')).join('\n')
    : 'None detected';

  return (
    `Generate a Dependency Analysis Report for: ${p.projectName}\n\n` +
    `Assets (${p.nodes.length} total):\n${nodeList}\n\n` +
    `Dependencies (${p.edges.length} total):\n${edgeList}\n\n` +
    `Circular Dependencies:\n${circular}\n\n` +
    `Provide: Dependency Overview, Critical Path Analysis, Circular Dependency Risks, ` +
    `Migration Sequencing Recommendations, and Isolation Opportunities.`
  );
}

export function buildMigrationRiskAnalysisPrompt(p: MigrationRiskAnalysisParams): string {
  const assets = p.assets.map((a) => `- ${a.hostname} (${a.assetType}, ${a.criticality})${a.roles.length ? ': ' + a.roles.join(', ') : ''}`).join('\n');
  const deps = p.dependencies.map((d) => `- ${d.source} → ${d.target} [${d.type}]`).join('\n');

  return (
    `Perform a detailed Migration Risk Analysis for: ${p.projectName}\n\n` +
    `Migration Scenario: ${p.scenario} (${p.subScenario})\n` +
    `Estimated Downtime: ${p.estimatedDowntimeMinutes} minutes\n` +
    `Production Traffic: ${p.hasProductionTraffic ? 'Yes' : 'No'}\n` +
    `Clustered Services: ${p.hasClusteredServices ? 'Yes' : 'No'}\n` +
    `External Dependencies: ${p.hasExternalDependencies ? 'Yes' : 'No'}\n\n` +
    `Assets:\n${assets}\n\n` +
    `Dependencies:\n${deps || 'None'}\n\n` +
    `Provide: Overall Risk Score (0-100), Risk Level (Low/Medium/High/Critical), ` +
    `Risk Matrix Table (Risk | Likelihood 1-5 | Impact 1-5 | Score | Mitigation), ` +
    `Critical Blockers, Complexity Score, Downtime Estimate, and Recommended Pre-Migration Actions.`
  );
}

export function buildMigrationRunbookPrompt(p: MigrationRunbookParams): string {
  const assets = p.assets.map((a) => `- ${a.hostname} (${a.assetType})${a.roles.length ? ': ' + a.roles.join(', ') : ''}`).join('\n');

  return (
    `Generate a detailed Migration Runbook for: ${p.projectName}\n\n` +
    `Scenario: ${p.scenario} (${p.subScenario})\n` +
    `Source Environment: ${p.sourceEnvironment}\n` +
    `Target Environment: ${p.targetEnvironment}\n` +
    (p.migrationMethod ? `Migration Method: ${p.migrationMethod}\n` : '') +
    (p.scheduledCutover ? `Scheduled Cutover: ${p.scheduledCutover}\n` : '') +
    (p.estimatedDowntimeMinutes !== undefined ? `Estimated Downtime: ${p.estimatedDowntimeMinutes} minutes\n` : '') +
    `\nAssets:\n${assets}\n\n` +
    (p.engineerNotes ? `Engineer Notes:\n${p.engineerNotes}\n\n` : '') +
    `Sections required: Overview, Prerequisites, Pre-Migration Checklist, ` +
    `Migration Steps (numbered with commands), Cutover Procedure, ` +
    `Rollback Triggers, Rollback Procedure, Post-Migration Validation, ` +
    `Communication Plan, and Completion Sign-off.`
  );
}

export function buildRollbackPlanPrompt(p: RollbackPlanParams): string {
  const assets = p.assets.map((a) => `- ${a.hostname} (${a.assetType})`).join('\n');
  const steps = p.completedSteps.map((s, i) => `${i + 1}. ${s}`).join('\n');

  return (
    `Generate a Rollback Plan for: ${p.projectName}\n\n` +
    `Scenario: ${p.scenario}\n` +
    `Current Phase: ${p.currentPhase}\n` +
    (p.checkpointLabel ? `Restore Checkpoint: ${p.checkpointLabel}\n` : '') +
    `\nAssets:\n${assets}\n\n` +
    `Completed Steps to Reverse:\n${steps || 'None yet'}\n\n` +
    `Provide: Rollback Decision Criteria, Step-by-Step Rollback Procedure (numbered, with commands), ` +
    `Estimated Rollback Duration, Data Recovery Steps, Service Restoration Order, ` +
    `Validation Steps, and Communication Template.`
  );
}

export function buildValidationChecklistPrompt(p: ValidationChecklistParams): string {
  const assets = p.assets.map((a) => `- ${a.hostname} (${a.assetType})${a.roles.length ? ': ' + a.roles.join(', ') : ''}`).join('\n');

  return (
    `Generate a Migration Validation Checklist for: ${p.projectName}\n\n` +
    `Scenario: ${p.scenario} (${p.subScenario})\n` +
    (p.migrationMethod ? `Migration Method: ${p.migrationMethod}\n` : '') +
    `\nAssets:\n${assets}\n\n` +
    `Provide a comprehensive checklist with sections: Pre-Migration Validation, ` +
    `During Migration Checks, Post-Migration Validation, Performance Validation, ` +
    `Security Validation, Application Functionality Tests, and Sign-off Criteria. ` +
    `For each item include the test command or procedure.`
  );
}

export function buildPostMigrationTasksPrompt(p: PostMigrationTasksParams): string {
  const assets = p.migratedAssets.map((a) => `- ${a.hostname} (${a.assetType})${a.roles.length ? ': ' + a.roles.join(', ') : ''}`).join('\n');

  return (
    `Generate a Post-Migration Task List for: ${p.projectName}\n\n` +
    `Scenario: ${p.scenario}\n` +
    `Target Environment: ${p.targetEnvironment}\n\n` +
    `Migrated Assets:\n${assets}\n\n` +
    `Include: Immediate Post-Cutover Tasks (first hour), ` +
    `Same-Day Tasks, Week-1 Tasks, Month-1 Tasks, ` +
    `Monitoring Setup, Documentation Updates, ` +
    `Decommission Plan for Source Systems, and Lessons Learned Template.`
  );
}

export function buildExecutiveSummaryPrompt(p: ExecutiveSummaryParams): string {
  return (
    `Generate an Executive Summary for migration project: ${p.projectName}\n\n` +
    `Scenario: ${p.scenario}\n` +
    `Overall Risk: ${p.overallRiskLevel}\n` +
    `Total Assets: ${p.totalAssets}\n` +
    `Estimated Downtime: ${p.estimatedDowntimeMinutes} minutes\n` +
    (p.scheduledCutover ? `Scheduled Cutover: ${p.scheduledCutover}\n` : '') +
    (p.estimatedCost ? `Estimated Cost: ${p.estimatedCost}\n` : '') +
    `\nKey Risks: ${p.keyRisks.join('; ')}\n` +
    `Key Benefits: ${p.keyBenefits.join('; ')}\n\n` +
    `Write a board-level executive summary with: Project Purpose, Business Benefits, ` +
    `Risk Summary (non-technical), Timeline Overview, Resource Requirements, ` +
    `Investment Summary, and Go/No-Go Recommendation.`
  );
}

export function buildTechnicalSummaryPrompt(p: TechnicalSummaryParams): string {
  const assets = p.assets.map((a) => `- ${a.hostname} (${a.assetType})${a.roles.length ? ': ' + a.roles.join(', ') : ''}`).join('\n');

  return (
    `Generate a Technical Summary for migration project: ${p.projectName}\n\n` +
    `Scenario: ${p.scenario} (${p.subScenario})\n` +
    `Source: ${p.sourceEnvironment}\n` +
    `Target: ${p.targetEnvironment}\n` +
    (p.migrationMethod ? `Method: ${p.migrationMethod}\n` : '') +
    `Dependencies: ${p.dependencies}\n\n` +
    `Assets:\n${assets}\n\n` +
    `Risk Factors: ${p.riskFactors.join('; ')}\n` +
    `Validation Checks: ${p.validationChecks.join('; ')}\n\n` +
    `Provide: Architecture Overview, Technical Migration Approach, ` +
    `Network & Storage Changes, Security Considerations, Performance Impact, ` +
    `Service Dependencies, and Technical Recommendations.`
  );
}
