import { Test, TestingModule } from '@nestjs/testing';
import { HyperVMigrationController } from '../src/hyperv-migration/hyperv-migration.controller';
import { HyperVMigrationService } from '../src/hyperv-migration/hyperv-migration.service';

const mockService = {
  createPlan: jest.fn(),
  findAll: jest.fn(),
  findOne: jest.fn(),
  getStatus: jest.fn(),
  executePlan: jest.fn(),
  pausePlan: jest.fn(),
  rollbackPlan: jest.fn(),
};

const makePlan = (overrides = {}) => ({
  id: 'plan-1',
  migrationProjectId: 'proj-1',
  vmName: 'vm-server-01',
  status: 'planned',
  ...overrides,
});

describe('HyperVMigrationController', () => {
  let controller: HyperVMigrationController;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [HyperVMigrationController],
      providers: [{ provide: HyperVMigrationService, useValue: mockService }],
    }).compile();
    controller = module.get<HyperVMigrationController>(HyperVMigrationController);
  });

  it('should be defined', () => expect(controller).toBeDefined());

  describe('createPlan()', () => {
    it('should create a Hyper-V migration plan', async () => {
      const dto = { migrationProjectId: 'proj-1', vmName: 'vm-server-01' };
      mockService.createPlan.mockResolvedValue(makePlan());
      const result = await controller.createPlan(dto as any);
      expect(mockService.createPlan).toHaveBeenCalledWith(dto);
      expect(result.id).toBe('plan-1');
    });
  });

  describe('findAll()', () => {
    it('should list all plans for a project', async () => {
      mockService.findAll.mockResolvedValue([makePlan()]);
      const result = await controller.findAll('proj-1');
      expect(mockService.findAll).toHaveBeenCalledWith('proj-1');
      expect(result).toHaveLength(1);
    });
  });

  describe('findOne()', () => {
    it('should return a plan by ID', async () => {
      mockService.findOne.mockResolvedValue(makePlan());
      const result = await controller.findOne('plan-1');
      expect(mockService.findOne).toHaveBeenCalledWith('plan-1');
      expect(result.id).toBe('plan-1');
    });
  });

  describe('execute()', () => {
    it('should execute a migration plan and return a job ID', async () => {
      mockService.executePlan.mockResolvedValue({ jobId: 'job-123' });
      const result = await controller.execute('plan-1');
      expect(mockService.executePlan).toHaveBeenCalledWith('plan-1');
      expect(result.jobId).toBe('job-123');
    });
  });

  describe('status()', () => {
    it('returns persisted execution status', async () => {
      mockService.getStatus.mockResolvedValue({ id: 'plan-1', status: 'pending', steps: [], events: [] });
      const result = await controller.status('plan-1');
      expect(mockService.getStatus).toHaveBeenCalledWith('plan-1');
      expect(result.id).toBe('plan-1');
    });
  });

  describe('pause()', () => {
    it('should pause a migration plan', async () => {
      mockService.pausePlan.mockResolvedValue(makePlan({ status: 'paused' }));
      const result = await controller.pause('plan-1');
      expect(mockService.pausePlan).toHaveBeenCalledWith('plan-1');
      expect(result.status).toBe('paused');
    });
  });

  describe('rollback()', () => {
    it('should rollback a migration plan', async () => {
      mockService.rollbackPlan.mockResolvedValue(makePlan({ status: 'rolled-back' }));
      const result = await controller.rollback('plan-1');
      expect(mockService.rollbackPlan).toHaveBeenCalledWith('plan-1');
      expect(result.status).toBe('rolled-back');
    });
  });
});
