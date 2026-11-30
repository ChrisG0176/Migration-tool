jest.mock('@pwt-ms/ai-adapters', () => ({
  AiAdapterFactory: {
    create: jest.fn(),
  },
}));

import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { AiAdapterFactory } from '@pwt-ms/ai-adapters';
import { RiskAnalysisService } from '../src/risk-analysis/risk-analysis.service';
import { RiskAssessmentEntity } from '../src/risk-analysis/entities/risk-assessment.entity';
import { AssessmentFindingEntity } from '../src/risk-analysis/entities/assessment-finding.entity';

const mockRepo = {
  create: jest.fn(),
  save: jest.fn(),
  find: jest.fn(),
  findOne: jest.fn(),
};
const mockFindingsRepo = { save: jest.fn((value: unknown) => Promise.resolve(value)) };

const mockConfig = {
  get: jest.fn((key: string) => {
    const m: Record<string, string> = {
      PWT_MS_AI_PROVIDER: 'claude',
      PWT_MS_AI_API_KEY: 'test-key',
      PWT_MS_AI_MODEL: 'claude-sonnet-4-6',
    };
    return m[key] ?? undefined;
  }),
};

describe('RiskAnalysisService (extended)', () => {
  let service: RiskAnalysisService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RiskAnalysisService,
        { provide: getRepositoryToken(RiskAssessmentEntity), useValue: mockRepo },
        { provide: getRepositoryToken(AssessmentFindingEntity), useValue: mockFindingsRepo },
        { provide: ConfigService, useValue: mockConfig },
      ],
    }).compile();
    service = module.get<RiskAnalysisService>(RiskAnalysisService);
    jest.clearAllMocks();
  });

  // ---------------------------------------------------------------------------
  // analyzeRisk
  // ---------------------------------------------------------------------------

  describe('analyzeRisk()', () => {
    const baseParams = {
      assets: [],
      estimatedDowntimeMinutes: 60,
      migrationMethod: 'lift-and-shift',
      targetEnvironment: 'azure',
    } as any;

    it('creates and saves a risk entity from AI output with explicit score', async () => {
      const mockAdapter = {
        generateMigrationRiskAnalysis: jest.fn().mockResolvedValue({
          contentMd: '## Analysis\nOverall Risk Score: 72\nDetails here.',
        }),
      };
      (AiAdapterFactory.create as jest.Mock).mockReturnValue(mockAdapter);
      mockRepo.create.mockReturnValue({ id: 'risk-1', overallScore: 72, overallLevel: 'high' } as any);
      mockRepo.save.mockResolvedValue({ id: 'risk-1', overallScore: 72, overallLevel: 'high' } as any);

      const result = await service.analyzeRisk('proj-1', baseParams);

      expect(AiAdapterFactory.create).toHaveBeenCalledWith(
        expect.objectContaining({ provider: 'claude', apiKey: 'test-key' }),
      );
      expect(mockAdapter.generateMigrationRiskAnalysis).toHaveBeenCalledWith(baseParams);
      expect(mockRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          migrationProjectId: 'proj-1',
          overallScore: 72,
          overallLevel: 'high',
          generatedBy: 'claude',
        }),
      );
      expect(mockRepo.save).toHaveBeenCalled();
      expect(result).toBeDefined();
    });

    it('falls back to keyword scoring when no explicit score in markdown', async () => {
      const mockAdapter = {
        generateMigrationRiskAnalysis: jest.fn().mockResolvedValue({
          contentMd: 'This migration has CRITICAL risks that must be addressed.',
        }),
      };
      (AiAdapterFactory.create as jest.Mock).mockReturnValue(mockAdapter);
      mockRepo.create.mockImplementation((v) => v);
      mockRepo.save.mockImplementation((v) => Promise.resolve(v));

      await service.analyzeRisk('proj-1', baseParams);

      const created = mockRepo.create.mock.calls[0][0] as { overallScore: number; overallLevel: string };
      expect(created.overallScore).toBe(85);
      expect(created.overallLevel).toBe('critical');
    });

    it('extracts blocker lines from markdown under "Critical Blocker" heading', async () => {
      const md = [
        '## Critical Blockers',
        '- License incompatibility with target OS',
        '- Insufficient storage on target',
        '## Other Notes',
        '- Some other note',
      ].join('\n');
      const mockAdapter = {
        generateMigrationRiskAnalysis: jest.fn().mockResolvedValue({ contentMd: md }),
      };
      (AiAdapterFactory.create as jest.Mock).mockReturnValue(mockAdapter);
      mockRepo.create.mockImplementation((v) => v);
      mockRepo.save.mockImplementation((v) => Promise.resolve(v));

      await service.analyzeRisk('proj-1', baseParams);

      const created = mockRepo.create.mock.calls[0][0] as { criticalBlockers: string[] };
      expect(created.criticalBlockers).toContain('License incompatibility with target OS');
      expect(created.criticalBlockers).toContain('Insufficient storage on target');
      expect(created.criticalBlockers).not.toContain('Some other note');
    });

    it('computes complexityScore as 80% of overallScore', async () => {
      const mockAdapter = {
        generateMigrationRiskAnalysis: jest.fn().mockResolvedValue({
          contentMd: 'Risk Score: 50\n',
        }),
      };
      (AiAdapterFactory.create as jest.Mock).mockReturnValue(mockAdapter);
      mockRepo.create.mockImplementation((v) => v);
      mockRepo.save.mockImplementation((v) => Promise.resolve(v));

      await service.analyzeRisk('proj-1', baseParams);

      const created = mockRepo.create.mock.calls[0][0] as { overallScore: number; complexityScore: number };
      expect(created.complexityScore).toBe(created.overallScore * 0.8);
    });
  });

  // ---------------------------------------------------------------------------
  // getAll
  // ---------------------------------------------------------------------------

  describe('getAll()', () => {
    it('returns all assessments for a project ordered by createdAt DESC', async () => {
      const assessments = [
        { id: 'r2', migrationProjectId: 'proj-1' },
        { id: 'r1', migrationProjectId: 'proj-1' },
      ] as RiskAssessmentEntity[];
      mockRepo.find.mockResolvedValue(assessments);

      const result = await service.getAll('proj-1');

      expect(mockRepo.find).toHaveBeenCalledWith({
        where: { migrationProjectId: 'proj-1' },
        order: { createdAt: 'DESC' },
      });
      expect(result).toBe(assessments);
    });

    it('returns empty array when no assessments exist', async () => {
      mockRepo.find.mockResolvedValue([]);
      expect(await service.getAll('proj-empty')).toEqual([]);
    });
  });

  // ---------------------------------------------------------------------------
  // extractBlockersFromMarkdown (private — tested via cast)
  // ---------------------------------------------------------------------------

  describe('extractBlockersFromMarkdown() private', () => {
    const svc = () => service as any;

    it('returns empty array when no blocker section exists', () => {
      expect(svc().extractBlockersFromMarkdown('No blockers here.')).toEqual([]);
    });

    it('captures bullet items under critical blocker heading and stops at next heading', () => {
      const md = '## Critical Blockers\n- Item A\n- Item B\n## Next Section\n- Not a blocker';
      const result = svc().extractBlockersFromMarkdown(md);
      expect(result).toContain('Item A');
      expect(result).toContain('Item B');
      expect(result).not.toContain('Not a blocker');
    });

    it('captures asterisk-prefixed bullets as well', () => {
      const md = '# Critical Blocker\n* Disk quota exceeded\n* Network latency';
      const result = svc().extractBlockersFromMarkdown(md);
      expect(result).toContain('Disk quota exceeded');
      expect(result).toContain('Network latency');
    });
  });
});
