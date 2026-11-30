// ProWinTech Migration Suite — risk-analysis service
import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { RiskAssessmentEntity } from './entities/risk-assessment.entity';
import { AssessmentFindingEntity } from './entities/assessment-finding.entity';
import { AiAdapterFactory } from '@pwt-ms/ai-adapters';
import type { MigrationRiskAnalysisParams } from '@pwt-ms/ai-adapters';
import type { RiskFactor, RiskLevel } from '@pwt-ms/types';

@Injectable()
export class RiskAnalysisService {
  private readonly logger = new Logger(RiskAnalysisService.name);

  constructor(
    @InjectRepository(RiskAssessmentEntity)
    private readonly repo: Repository<RiskAssessmentEntity>,
    private readonly config: ConfigService,
    @InjectRepository(AssessmentFindingEntity)
    private readonly findingsRepo: Repository<AssessmentFindingEntity>,
  ) {}

  /**
   * Produce a reproducible assessment from the supplied migration facts.
   *
   * This path deliberately does not call an AI provider.  AI-generated prose can
   * be added later as narrative, but it must not change the score or the release
   * decision.  Factors are persisted in the existing JSONB column until the
   * dedicated assessment_findings table is introduced by the next schema step.
   */
  async assessDeterministically(
    migrationProjectId: string,
    params: MigrationRiskAnalysisParams,
  ): Promise<RiskAssessmentEntity> {
    const factors = this.buildDeterministicFactors(params);
    const score = Math.min(100, factors.reduce((total, factor) => total + factor.score, 0) * 5);
    const level = this.scoreToLevel(score);
    const blockers = factors
      .filter((factor) => factor.level === 'critical')
      .map((factor) => factor.title);

    const entity = this.repo.create({
      migrationProjectId,
      overallScore: score,
      overallLevel: level,
      factors,
      criticalBlockers: blockers,
      recommendations: factors.flatMap((factor) => factor.mitigations),
      complexityScore: Math.min(100, score * 0.8),
      estimatedDowntimeMinutes: params.estimatedDowntimeMinutes,
      generatedBy: 'deterministic-rules',
    });
    const saved = await this.repo.save(entity);
    if (this.findingsRepo && saved.id) {
      await this.findingsRepo.save(factors.map((factor) => ({
        assessmentId: saved.id,
        ruleId: factor.id,
        ruleVersion: 1,
        result: factor.level === 'critical' || factor.level === 'high' ? 'fail' : 'warn',
        severity: factor.level === 'critical' ? 'blocker' : factor.level === 'high' ? 'warning' : 'info',
        title: factor.title,
        explanation: factor.description,
        evidence: { likelihood: factor.likelihood, impact: factor.impact, score: factor.score },
        correctiveActions: factor.mitigations,
        ref: null,
      })));
    }
    return saved;
  }

  async analyzeRisk(
    migrationProjectId: string,
    params: MigrationRiskAnalysisParams,
  ): Promise<RiskAssessmentEntity> {
    this.logger.log(`Analyzing risk for migration project ${migrationProjectId}`);

    const provider = this.config.get('PWT_MS_AI_PROVIDER') ?? 'claude';
    const adapter = AiAdapterFactory.create({
      provider: provider as 'claude' | 'openai' | 'ollama' | 'azure-openai',
      apiKey: this.config.get('PWT_MS_AI_API_KEY'),
      model: this.config.get('PWT_MS_AI_MODEL'),
    });

    const output = await adapter.generateMigrationRiskAnalysis(params);
    const score = this.extractScoreFromMarkdown(output.contentMd);
    const level = this.scoreToLevel(score);
    const factors = this.extractFactorsFromMarkdown(output.contentMd);
    const blockers = this.extractBlockersFromMarkdown(output.contentMd);

    const entity = this.repo.create({
      migrationProjectId,
      overallScore: score,
      overallLevel: level,
      factors,
      criticalBlockers: blockers,
      recommendations: [],
      complexityScore: score * 0.8,
      estimatedDowntimeMinutes: params.estimatedDowntimeMinutes,
      generatedBy: provider,
    });

    return this.repo.save(entity);
  }

  async getLatest(migrationProjectId: string): Promise<RiskAssessmentEntity | null> {
    return this.repo.findOne({
      where: { migrationProjectId },
      order: { createdAt: 'DESC' },
    });
  }

  async getAll(migrationProjectId: string): Promise<RiskAssessmentEntity[]> {
    return this.repo.find({ where: { migrationProjectId }, order: { createdAt: 'DESC' } });
  }

  private extractScoreFromMarkdown(md: string): number {
    const match = /(?:overall risk score|risk score)[:\s]+(\d+)/i.exec(md);
    if (match) return Math.min(100, parseInt(match[1], 10));
    if (/critical/i.test(md)) return 85;
    if (/high/i.test(md)) return 70;
    if (/medium/i.test(md)) return 50;
    return 25;
  }

  private scoreToLevel(score: number): RiskLevel {
    if (score >= 80) return 'critical';
    if (score >= 60) return 'high';
    if (score >= 40) return 'medium';
    return 'low';
  }

  private extractFactorsFromMarkdown(_md: string): Array<{ id: string; category: string; title: string; description: string; likelihood: 1 | 2 | 3 | 4 | 5; impact: 1 | 2 | 3 | 4 | 5; score: number; level: RiskLevel; mitigations: string[]; affectedAssets: string[] }> {
    return [];
  }

  private extractBlockersFromMarkdown(md: string): string[] {
    const lines = md.split('\n');
    const blockers: string[] = [];
    let inBlockerSection = false;
    for (const line of lines) {
      if (/critical blocker/i.test(line)) { inBlockerSection = true; continue; }
      if (inBlockerSection && /^#{1,3}\s/.test(line)) { inBlockerSection = false; }
      if (inBlockerSection && /^[\-*]\s+(.+)/.exec(line)) {
        const m = /^[\-*]\s+(.+)/.exec(line);
        if (m) blockers.push(m[1].trim());
      }
    }
    return blockers;
  }

  private buildDeterministicFactors(params: MigrationRiskAnalysisParams): RiskFactor[] {
    const factors: RiskFactor[] = [];
    const add = (
      id: string,
      category: string,
      title: string,
      description: string,
      likelihood: 1 | 2 | 3 | 4 | 5,
      impact: 1 | 2 | 3 | 4 | 5,
      mitigations: string[],
      affectedAssets: string[],
    ) => {
      const score = likelihood * impact;
      const level: RiskLevel = score >= 20 ? 'critical' : score >= 12 ? 'high' : score >= 6 ? 'medium' : 'low';
      factors.push({ id, category, title, description, likelihood, impact, score, level, mitigations, affectedAssets });
    };

    if (params.hasProductionTraffic) {
      add('traffic.production', 'availability', 'Production traffic is in scope', 'The migration can affect live users or workloads.', 4, 5,
        ['Use a tested maintenance window and an approved rollback plan.'], params.assets.map((asset) => asset.hostname));
    }
    if (params.hasClusteredServices) {
      add('services.clustered', 'application', 'Clustered services require coordinated cutover', 'Cluster membership and quorum can make partial migration unsafe.', 3, 5,
        ['Validate quorum, failover ownership, and recovery order before execution.'], params.assets.map((asset) => asset.hostname));
    }
    if (params.hasExternalDependencies) {
      add('dependencies.external', 'dependency', 'External dependencies are present', 'External systems may not be available or reversible during the migration window.', 3, 4,
        ['Inventory dependency endpoints and confirm an owner and test path for each.'], params.dependencies.map((edge) => edge.target));
    }
    if (params.assets.length > 50) {
      add('scope.asset-volume', 'complexity', 'Large asset scope increases coordination risk', `The assessment contains ${params.assets.length} assets.`, 4, 4,
        ['Split execution into bounded waves with explicit acceptance gates.'], params.assets.map((asset) => asset.hostname));
    }
    if (params.dependencies.length > 100) {
      add('scope.dependency-volume', 'dependency', 'Large dependency graph needs staged validation', `The assessment contains ${params.dependencies.length} dependency edges.`, 4, 4,
        ['Validate dependency graph completeness and test each wave before cutover.'], params.dependencies.map((edge) => edge.source));
    }
    if (params.estimatedDowntimeMinutes > 240) {
      add('downtime.duration', 'availability', 'Estimated downtime exceeds four hours', `Estimated downtime is ${params.estimatedDowntimeMinutes} minutes.`, 3, 4,
        ['Reduce the cutover window or obtain explicit business-owner approval.'], []);
    }
    return factors.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  }
}
