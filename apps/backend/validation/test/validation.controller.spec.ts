import { Test, TestingModule } from '@nestjs/testing';
import { ValidationController } from '../src/validation/validation.controller';
import { ValidationService } from '../src/validation/validation.service';
import { MigrationValidationEntity } from '../src/validation/entities/migration-validation.entity';

const mockService = {
  createValidation: jest.fn(),
  bulkCreate: jest.fn(),
  getAll: jest.fn(),
  getSummary: jest.fn(),
  findOne: jest.fn(),
  runValidation: jest.fn(),
  runAll: jest.fn(),
  updateResult: jest.fn(),
};

const makeValidation = (overrides: Partial<MigrationValidationEntity> = {}): MigrationValidationEntity =>
  ({
    id: 'val-1',
    migrationProjectId: 'proj-1',
    validationType: 'connectivity',
    status: 'pending',
    description: 'Check network connectivity',
    ...overrides,
  } as unknown as MigrationValidationEntity);

describe('ValidationController', () => {
  let controller: ValidationController;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [ValidationController],
      providers: [{ provide: ValidationService, useValue: mockService }],
    }).compile();
    controller = module.get<ValidationController>(ValidationController);
  });

  it('should be defined', () => expect(controller).toBeDefined());

  describe('create()', () => {
    it('should delegate to service.createValidation', async () => {
      const data = { migrationProjectId: 'proj-1', validationType: 'connectivity' };
      const val = makeValidation();
      mockService.createValidation.mockResolvedValue(val);
      const result = await controller.create(data as any);
      expect(mockService.createValidation).toHaveBeenCalledWith(data);
      expect(result.id).toBe('val-1');
    });
  });

  describe('bulkCreate()', () => {
    it('should delegate to service.bulkCreate', async () => {
      const checks = [{ validationType: 'dns', description: 'DNS check' }];
      mockService.bulkCreate.mockResolvedValue([makeValidation()]);
      const result = await controller.bulkCreate('proj-1', checks);
      expect(mockService.bulkCreate).toHaveBeenCalledWith('proj-1', checks);
      expect(result).toHaveLength(1);
    });
  });

  describe('getAll()', () => {
    it('should return all validations for a project', async () => {
      mockService.getAll.mockResolvedValue([makeValidation()]);
      const result = await controller.getAll('proj-1');
      expect(mockService.getAll).toHaveBeenCalledWith('proj-1', undefined);
      expect(result).toHaveLength(1);
    });

    it('should pass status filter when provided', async () => {
      mockService.getAll.mockResolvedValue([]);
      await controller.getAll('proj-1', 'passed');
      expect(mockService.getAll).toHaveBeenCalledWith('proj-1', 'passed');
    });
  });

  describe('getSummary()', () => {
    it('should return validation summary', async () => {
      const summary = { total: 5, passed: 3, failed: 1, pending: 1 };
      mockService.getSummary.mockResolvedValue(summary);
      const result = await controller.getSummary('proj-1');
      expect(mockService.getSummary).toHaveBeenCalledWith('proj-1');
      expect(result.total).toBe(5);
    });
  });

  describe('findOne()', () => {
    it('should return a validation by ID', async () => {
      mockService.findOne.mockResolvedValue(makeValidation());
      const result = await controller.findOne('val-1');
      expect(mockService.findOne).toHaveBeenCalledWith('val-1');
      expect(result.id).toBe('val-1');
    });
  });

  describe('run()', () => {
    it('should run a single validation and return jobId', async () => {
      mockService.runValidation.mockResolvedValue({ jobId: 'job-123' });
      const result = await controller.run('val-1');
      expect(mockService.runValidation).toHaveBeenCalledWith('val-1');
      expect(result.jobId).toBe('job-123');
    });
  });

  describe('runAll()', () => {
    it('should run all validations for a project and return jobIds', async () => {
      mockService.runAll.mockResolvedValue({ jobIds: ['job-1', 'job-2'] });
      const result = await controller.runAll('proj-1');
      expect(mockService.runAll).toHaveBeenCalledWith('proj-1');
      expect(result.jobIds).toHaveLength(2);
    });
  });

  describe('updateResult()', () => {
    it('should update a validation result', async () => {
      const updated = makeValidation({ status: 'failed' as any });
      mockService.updateResult.mockResolvedValue(updated);
      const body = { status: 'failed' as const, result: 'Connection timeout', actualValue: 'timeout', durationMs: 5000 };
      const result = await controller.updateResult('val-1', body as any);
      expect(mockService.updateResult).toHaveBeenCalledWith('val-1', 'failed', 'Connection timeout', 'timeout', 5000, undefined);
      expect(result.status).toBe('failed');
    });
  });
});
