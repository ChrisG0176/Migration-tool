import { Test, TestingModule } from '@nestjs/testing';
import { VmMigrationController } from '../src/vm-migration/vm-migration.controller';
import { VmMigrationService } from '../src/vm-migration/vm-migration.service';

const mockService = {
  create: jest.fn(),
  findAll: jest.fn(),
  findOne: jest.fn(),
  updateStatus: jest.fn(),
  getStoragePlan: jest.fn(),
};

const makeJob = (overrides = {}) => ({
  id: 'job-1',
  projectId: 'proj-1',
  vmName: 'test-vm',
  status: 'pending',
  ...overrides,
});

describe('VmMigrationController', () => {
  let controller: VmMigrationController;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [VmMigrationController],
      providers: [{ provide: VmMigrationService, useValue: mockService }],
    }).compile();
    controller = module.get<VmMigrationController>(VmMigrationController);
  });

  it('should be defined', () => expect(controller).toBeDefined());

  describe('health()', () => {
    it('should return ok status for vm-migration service', () => {
      const result = controller.health();
      expect(result.status).toBe('ok');
      expect(result.service).toBe('vm-migration');
    });
  });

  describe('create()', () => {
    it('should create a VM migration job', async () => {
      const dto = { projectId: 'proj-1', vmName: 'test-vm', sourceHost: 'esxi-01' };
      mockService.create.mockResolvedValue(makeJob());
      const result = await controller.create(dto as any);
      expect(mockService.create).toHaveBeenCalledWith(dto);
      expect(result.id).toBe('job-1');
    });
  });

  describe('findAll()', () => {
    it('should list all VM migration jobs for a project', async () => {
      mockService.findAll.mockResolvedValue([makeJob(), makeJob({ id: 'job-2' })]);
      const result = await controller.findAll('proj-1');
      expect(mockService.findAll).toHaveBeenCalledWith('proj-1');
      expect(result).toHaveLength(2);
    });
  });

  describe('findOne()', () => {
    it('should return a VM migration job by ID', async () => {
      mockService.findOne.mockResolvedValue(makeJob());
      const result = await controller.findOne('job-1');
      expect(mockService.findOne).toHaveBeenCalledWith('job-1');
      expect(result.id).toBe('job-1');
    });
  });

  describe('updateStatus()', () => {
    it('should update the status of a VM migration job', async () => {
      mockService.updateStatus.mockResolvedValue(makeJob({ status: 'running' }));
      const result = await controller.updateStatus('job-1', { status: 'running' } as any);
      expect(mockService.updateStatus).toHaveBeenCalledWith('job-1', 'running');
      expect(result.status).toBe('running');
    });
  });

  describe('getStoragePlan()', () => {
    it('should return the storage plan for a VM migration job', async () => {
      const plan = {
        sourceDisks: [{ name: 'disk0', sizeGb: 100, type: 'HDD' }],
        targetDisks: [{ name: 'disk0', sizeGb: 100, type: 'SSD' }],
        estimatedTransferTimeHours: 2,
        notes: 'Standard migration',
      };
      mockService.getStoragePlan.mockResolvedValue(plan);
      const result = await controller.getStoragePlan('job-1');
      expect(mockService.getStoragePlan).toHaveBeenCalledWith('job-1');
      expect(result.estimatedTransferTimeHours).toBe(2);
    });
  });
});
