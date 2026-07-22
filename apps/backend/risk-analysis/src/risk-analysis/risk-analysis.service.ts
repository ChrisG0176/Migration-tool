// ProWinTech Migration Suite — risk-analysis service
import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { RiskAssessmentEntity } from './entities/risk-assessment.entity';
import { AiAdapterFactory } from '@pwt-ms/ai-adapters';
import type { MigrationRiskAnalysisParams } from '@pwt-ms/ai-adapters';
import type { RiskLevel } from '@pwt-ms/types';

@Injectable()
export class RiskAnalysisService {
  private readonly logger = new Logger(RiskAnalysisService.name);

  constructor(
    @InjectRepository(RiskAssessmentEntity)
    private readonly repo: Repository<RiskAssessmentEntity>,
    private readonly config: ConfigService,
  ) {}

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
}
