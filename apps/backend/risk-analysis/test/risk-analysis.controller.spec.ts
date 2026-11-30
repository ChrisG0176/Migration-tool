import { Test, TestingModule } from '@nestjs/testing';
import { RiskAnalysisController } from '../src/risk-analysis/risk-analysis.controller';
import { RiskAnalysisService } from '../src/risk-analysis/risk-analysis.service';
import { RiskAssessmentEntity } from '../src/risk-analysis/entities/risk-assessment.entity';

const mockRiskAnalysisService = {
  analyzeRisk: jest.fn(),
  assessDeterministically: jest.fn(),
  assessFromInventory: jest.fn(),
  getLatest: jest.fn(),
  getAll: jest.fn(),
  getLatestFindings: jest.fn(),
};

describe('RiskAnalysisController', () => {
  let controller: RiskAnalysisController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [RiskAnalysisController],
      providers: [{ provide: RiskAnalysisService, useValue: mockRiskAnalysisService }],
    }).compile();
    controller = module.get<RiskAnalysisController>(RiskAnalysisController);
    jest.clearAllMocks();
  });

  it('should be defined', () => expect(controller).toBeDefined());

  describe('analyze()', () => {
    it('calls service.analyzeRisk with projectId and params, returns entity', async () => {
      const params = { assets: [], estimatedDowntimeMinutes: 60 } as any;
      const entity = { id: 'risk-1', migrationProjectId: 'proj-1', overallScore: 72 } as RiskAssessmentEntity;
      mockRiskAnalysisService.analyzeRisk.mockResolvedValue(entity);

      const result = await controller.analyze('proj-1', params);

      expect(mockRiskAnalysisService.analyzeRisk).toHaveBeenCalledWith('proj-1', params);
      expect(result).toBe(entity);
    });
  });

  describe('getLatest()', () => {
    it('returns the latest assessment for a project', async () => {
      const entity = { id: 'risk-1', overallScore: 55 } as RiskAssessmentEntity;
      mockRiskAnalysisService.getLatest.mockResolvedValue(entity);

      const result = await controller.getLatest('proj-1');

      expect(mockRiskAnalysisService.getLatest).toHaveBeenCalledWith('proj-1');
      expect(result).toBe(entity);
    });

    it('returns null when no assessment found', async () => {
      mockRiskAnalysisService.getLatest.mockResolvedValue(null);
      expect(await controller.getLatest('proj-none')).toBeNull();
    });
  });

  describe('assessInventory()', () => {
    it('runs the deterministic inventory assessment with the project and input', async () => {
      const input = { sourceServerId: 'source-1', targetHostId: 'host-1' } as any;
      const entity = { id: 'risk-1', migrationProjectId: 'proj-1', overallScore: 0 } as RiskAssessmentEntity;
      mockRiskAnalysisService.assessFromInventory.mockResolvedValue(entity);

      const result = await controller.assessInventory('proj-1', input);

      expect(mockRiskAnalysisService.assessFromInventory).toHaveBeenCalledWith('proj-1', input);
      expect(result).toBe(entity);
    });
  });

  describe('getAll()', () => {
    it('returns all assessments for a project', async () => {
      const entities = [
        { id: 'r1', overallScore: 70 },
        { id: 'r2', overallScore: 45 },
      ] as RiskAssessmentEntity[];
      mockRiskAnalysisService.getAll.mockResolvedValue(entities);

      const result = await controller.getAll('proj-1');

      expect(mockRiskAnalysisService.getAll).toHaveBeenCalledWith('proj-1');
      expect(result).toBe(entities);
    });

    it('returns empty array when project has no assessments', async () => {
      mockRiskAnalysisService.getAll.mockResolvedValue([]);
      expect(await controller.getAll('proj-new')).toEqual([]);
    });
  });

  describe('getLatestFindings()', () => {
    it('returns normalized findings for the latest assessment', async () => {
      const findings = [{ id: 'f1', ruleId: 'target.cpu.capacity' }];
      mockRiskAnalysisService.getLatestFindings.mockResolvedValue(findings);

      await expect(controller.getLatestFindings('proj-1')).resolves.toBe(findings);
      expect(mockRiskAnalysisService.getLatestFindings).toHaveBeenCalledWith('proj-1');
    });
  });
});
