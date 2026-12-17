import { Test, TestingModule } from '@nestjs/testing';
import { PlanningController } from '../src/planning/planning.controller';
import { PlanningService } from '../src/planning/planning.service';

const mockService = {
  generateRecommendation: jest.fn(),
  getRecommendations: jest.fn(),
  getLatestRecommendation: jest.fn(),
  createPlan: jest.fn(),
  getPlans: jest.fn(),
};

describe('PlanningController', () => {
  let controller: PlanningController;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [PlanningController],
      providers: [{ provide: PlanningService, useValue: mockService }],
    }).compile();
    controller = module.get<PlanningController>(PlanningController);
  });

  it('should be defined', () => expect(controller).toBeDefined());

  it('propagates the authenticated tenant across planning operations', async () => {
    await controller.generate('proj-1', { type: 'migration-runbook', params: {} }, 'tenant-a');
    await controller.getRecommendations('proj-1', 'migration-runbook', 'tenant-a');
    await controller.getLatest('proj-1', 'migration-runbook', 'tenant-a');
    await controller.createPlan('proj-1', { name: 'Wave 1' } as any, 'tenant-a');
    await controller.getPlans('proj-1', 'tenant-a');

    expect(mockService.generateRecommendation).toHaveBeenCalledWith('proj-1', 'migration-runbook', {}, 'tenant-a');
    expect(mockService.getRecommendations).toHaveBeenCalledWith('proj-1', 'migration-runbook', 'tenant-a');
    expect(mockService.getLatestRecommendation).toHaveBeenCalledWith('proj-1', 'migration-runbook', 'tenant-a');
    expect(mockService.createPlan).toHaveBeenCalledWith({ name: 'Wave 1', migrationProjectId: 'proj-1' }, 'tenant-a');
    expect(mockService.getPlans).toHaveBeenCalledWith('proj-1', 'tenant-a');
  });

  describe('generate()', () => {
    it('should delegate to service.generateRecommendation', async () => {
      const rec = { id: 'rec-1', type: 'migration-runbook', contentMd: '## Steps' };
      mockService.generateRecommendation.mockResolvedValue(rec);
      const result = await controller.generate('proj-1', { type: 'migration-runbook', params: {} });
      expect(mockService.generateRecommendation).toHaveBeenCalledWith('proj-1', 'migration-runbook', {});
      expect(result.id).toBe('rec-1');
    });
  });

  describe('getRecommendations()', () => {
    it('should return all recommendations without type filter', async () => {
      const recs = [{ id: 'rec-1' }, { id: 'rec-2' }];
      mockService.getRecommendations.mockResolvedValue(recs);
      const result = await controller.getRecommendations('proj-1');
      expect(mockService.getRecommendations).toHaveBeenCalledWith('proj-1', undefined);
      expect(result).toHaveLength(2);
    });

    it('should pass type filter to service', async () => {
      mockService.getRecommendations.mockResolvedValue([{ id: 'rec-1' }]);
      await controller.getRecommendations('proj-1', 'runbook');
      expect(mockService.getRecommendations).toHaveBeenCalledWith('proj-1', 'runbook');
    });
  });

  describe('getLatest()', () => {
    it('should return the latest recommendation of a given type', async () => {
      const rec = { id: 'rec-1', type: 'checklist' };
      mockService.getLatestRecommendation.mockResolvedValue(rec);
      const result = await controller.getLatest('proj-1', 'checklist');
      expect(mockService.getLatestRecommendation).toHaveBeenCalledWith('proj-1', 'checklist');
      expect(result).toMatchObject({ id: 'rec-1' });
    });
  });

  describe('createPlan()', () => {
    it('should create a migration plan for a project', async () => {
      const plan = { id: 'plan-1', migrationProjectId: 'proj-1', name: 'Wave 1' };
      mockService.createPlan.mockResolvedValue(plan);
      const result = await controller.createPlan('proj-1', { name: 'Wave 1' } as any);
      expect(mockService.createPlan).toHaveBeenCalledWith({ name: 'Wave 1', migrationProjectId: 'proj-1' });
      expect(result.id).toBe('plan-1');
    });
  });

  describe('getPlans()', () => {
    it('should return all plans for a project', async () => {
      const plans = [{ id: 'plan-1' }, { id: 'plan-2' }];
      mockService.getPlans.mockResolvedValue(plans);
      const result = await controller.getPlans('proj-1');
      expect(mockService.getPlans).toHaveBeenCalledWith('proj-1');
      expect(result).toHaveLength(2);
    });
  });
});
