import { Test, TestingModule } from '@nestjs/testing';
import { CloudMigrationController } from '../src/cloud-migration/cloud-migration.controller';
import { CloudMigrationService } from '../src/cloud-migration/cloud-migration.service';

const mockService = {
  create: jest.fn(),
  findAll: jest.fn(),
  findOne: jest.fn(),
  updateStatus: jest.fn(),
  getCostEstimate: jest.fn(),
};

const makePlan = (overrides = {}) => ({
  id: 'plan-1',
  projectId: 'proj-1',
  cloudProvider: 'aws',
  migrationStrategy: 'lift-and-shift',
  status: 'planned',
  estimatedMonthlyCost: 1200,
  ...overrides,
});

describe('CloudMigrationController', () => {
  let controller: CloudMigrationController;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [CloudMigrationController],
      providers: [{ provide: CloudMigrationService, useValue: mockService }],
    }).compile();
    controller = module.get<CloudMigrationController>(CloudMigrationController);
  });

  it('should be defined', () => expect(controller).toBeDefined());

  describe('health()', () => {
    it('should return ok status for cloud-migration service', () => {
      const result = controller.health();
      expect(result.status).toBe('ok');
      expect(result.service).toBe('cloud-migration');
    });
  });

  describe('create()', () => {
    it('should create a cloud migration plan', async () => {
      const dto = { projectId: 'proj-1', cloudProvider: 'aws', migrationStrategy: 'lift-and-shift', resourceGroups: [] };
      mockService.create.mockResolvedValue(makePlan());
      const result = await controller.create(dto as any);
      expect(mockService.create).toHaveBeenCalledWith(dto);
      expect(result.id).toBe('plan-1');
    });
  });

  describe('findAll()', () => {
    it('should return all migration plans for a project', async () => {
      mockService.findAll.mockResolvedValue([makePlan(), makePlan({ id: 'plan-2' })]);
      const result = await controller.findAll('proj-1');
      expect(mockService.findAll).toHaveBeenCalledWith('proj-1');
      expect(result).toHaveLength(2);
    });
  });

  describe('findOne()', () => {
    it('should return a single migration plan by ID', async () => {
      mockService.findOne.mockResolvedValue(makePlan());
      const result = await controller.findOne('plan-1');
      expect(mockService.findOne).toHaveBeenCalledWith('plan-1');
      expect(result.id).toBe('plan-1');
    });
  });

  describe('updateStatus()', () => {
    it('should update the status of a migration plan', async () => {
      const updated = makePlan({ status: 'in-progress' });
      mockService.updateStatus.mockResolvedValue(updated);
      const dto = { status: 'in-progress' };
      const result = await controller.updateStatus('plan-1', dto as any);
      expect(mockService.updateStatus).toHaveBeenCalledWith('plan-1', dto);
      expect(result.status).toBe('in-progress');
    });
  });

  describe('getCostEstimate()', () => {
    it('should return a cost estimate for a migration plan', async () => {
      const estimate = {
        provider: 'aws',
        strategy: 'lift-and-shift',
        estimatedMonthlyCost: 1200,
        breakdown: [
          { service: 'Compute', monthlyCost: 720 },
          { service: 'Storage', monthlyCost: 300 },
          { service: 'Networking', monthlyCost: 180 },
        ],
        currency: 'USD',
        note: 'Stub estimate',
      };
      mockService.getCostEstimate.mockResolvedValue(estimate);
      const result = await controller.getCostEstimate('plan-1');
      expect(mockService.getCostEstimate).toHaveBeenCalledWith('plan-1');
      expect(result.estimatedMonthlyCost).toBe(1200);
      expect(result.breakdown).toHaveLength(3);
    });
  });
});
