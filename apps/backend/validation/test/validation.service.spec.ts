// ProWinTech Migration Suite — validation service — unit tests
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { getQueueToken } from '@nestjs/bull';
import { NotFoundException } from '@nestjs/common';
import { ValidationService } from '../src/validation/validation.service';
import { MigrationValidationEntity } from '../src/validation/entities/migration-validation.entity';
import { ValidationAcceptanceEntity } from '../src/validation/entities/validation-acceptance.entity';

const mockEntity = (overrides = {}): Partial<MigrationValidationEntity> => ({
  id: 'vc-1',
  migrationProjectId: 'proj-1',
  validationType: 'connectivity',
  description: 'Source reachable',
  status: 'pending',
  result: undefined,
  actualValue: undefined,
  runAt: undefined,
  durationMs: undefined,
  ...overrides,
});

const mockRepo = {
  create: jest.fn((v: unknown) => ({ ...mockEntity(), ...(v as object) })),
  save: jest.fn((v: unknown) => Promise.resolve(v)),
  find: jest.fn(() => Promise.resolve([])),
  findOne: jest.fn(),
  update: jest.fn(),
};

const mockQueue = {
  add: jest.fn(() => Promise.resolve({ id: 'job-1' })),
};

const mockAcceptanceRepo = {
  create: jest.fn((v: unknown) => v),
  save: jest.fn((v: unknown) => Promise.resolve(v)),
};

describe('ValidationService', () => {
  let service: ValidationService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ValidationService,
        { provide: getRepositoryToken(MigrationValidationEntity), useValue: mockRepo },
        { provide: getRepositoryToken(ValidationAcceptanceEntity), useValue: mockAcceptanceRepo },
        { provide: getQueueToken('validation-jobs'), useValue: mockQueue },
      ],
    }).compile();
    service = module.get<ValidationService>(ValidationService);
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('createValidation', () => {
    it('creates a validation check with pending status', async () => {
      const data = { migrationProjectId: 'proj-1', validationType: 'resources', description: 'Disk space' };
      await service.createValidation(data);
      expect(mockRepo.create).toHaveBeenCalledWith(expect.objectContaining({ status: 'pending' }));
      expect(mockRepo.save).toHaveBeenCalled();
    });
  });

  describe('runValidation', () => {
    it('enqueues a job with validationId and returns jobId', async () => {
      mockRepo.findOne.mockResolvedValueOnce(mockEntity({ status: 'pending' }));
      const result = await service.runValidation('vc-1');
      expect(mockQueue.add).toHaveBeenCalledWith('run-check', { validationId: 'vc-1' }, { jobId: 'validation:vc-1', attempts: 2, backoff: 3000, removeOnComplete: { age: 86400, count: 1000 }, removeOnFail: { age: 604800 } });
      expect(result).toHaveProperty('jobId', 'job-1');
    });

    it('throws NotFoundException for unknown check', async () => {
      mockRepo.findOne.mockResolvedValueOnce(null);
      await expect(service.runValidation('unknown')).rejects.toThrow(NotFoundException);
    });
  });

  describe('getSummary', () => {
    it('returns aggregated counts from all validations', async () => {
      const checks = [
        mockEntity({ status: 'passed' }),
        mockEntity({ id: 'vc-2', status: 'passed' }),
        mockEntity({ id: 'vc-3', status: 'failed' }),
        mockEntity({ id: 'vc-4', status: 'pending' }),
        mockEntity({ id: 'vc-5', status: 'pending' }),
        mockEntity({ id: 'vc-6', status: 'running' }),
        mockEntity({ id: 'vc-7', status: 'skipped' }),
      ];
      (mockRepo.find as jest.Mock).mockResolvedValueOnce(checks);

      const summary = await service.getSummary('proj-1');
      expect(summary.total).toBe(7);
      expect(summary.skipped).toBe(1);
      expect(summary.passed).toBe(2);
      expect(summary.failed).toBe(1);
      expect(summary.pending).toBe(2);
      expect(summary.running).toBe(1);
    });
  });

  describe('acceptSuite', () => {
    it('persists an acceptance when every check passed', async () => {
      (mockRepo.find as jest.Mock).mockResolvedValueOnce([
        mockEntity({ id: 'vc-1', status: 'passed' }),
        mockEntity({ id: 'vc-2', status: 'passed' }),
      ]);
      const result = await service.acceptSuite('proj-1', {}, { sub: 'admin-1' } as any);
      expect(mockAcceptanceRepo.save).toHaveBeenCalledWith(expect.objectContaining({ migrationProjectId: 'proj-1', actorId: 'admin-1' }));
      expect(result.evidence).toMatchObject({ validationCount: 2 });
    });

    it('requires an explicit reason for every non-passed check', async () => {
      (mockRepo.find as jest.Mock).mockResolvedValueOnce([mockEntity({ id: 'vc-1', status: 'failed' })]);
      await expect(service.acceptSuite('proj-1', {}, { sub: 'admin-1' } as any)).rejects.toThrow(/require a pass/);
      await expect(service.acceptSuite('proj-1', { waivers: [{ validationId: 'vc-1', reason: ' ' }] }, { sub: 'admin-1' } as any)).rejects.toThrow(/requires a reason/);
    });

    it('accepts a failed check only with a project-local waiver', async () => {
      (mockRepo.find as jest.Mock).mockResolvedValueOnce([mockEntity({ id: 'vc-1', status: 'failed' })]);
      await expect(service.acceptSuite('proj-1', { waivers: [{ validationId: 'vc-1', reason: 'Approved exception recorded in change ticket' }] }, { sub: 'admin-1' } as any)).resolves.toBeDefined();
    });

    it('binds plan-scoped acceptance to the requested plan and phase', async () => {
      (mockRepo.find as jest.Mock).mockResolvedValueOnce([mockEntity({ id: 'vc-1', status: 'passed', migrationPlanId: 'plan-1', validationPhase: 'post' })]);
      await service.acceptSuite('proj-1', { migrationPlanId: 'plan-1', validationPhase: 'post' }, { sub: 'admin-1' } as any);
      expect(mockRepo.find).toHaveBeenCalledWith(expect.objectContaining({ where: { migrationProjectId: 'proj-1', migrationPlanId: 'plan-1', validationPhase: 'post' } }));
      expect(mockAcceptanceRepo.save).toHaveBeenCalledWith(expect.objectContaining({ migrationPlanId: 'plan-1', validationPhase: 'post' }));
    });

    it('fails closed when a requested plan has no bound validations', async () => {
      (mockRepo.find as jest.Mock).mockResolvedValueOnce([]);
      await expect(service.acceptSuite('proj-1', { migrationPlanId: 'missing-plan', validationPhase: 'pre' }, { sub: 'admin-1' } as any)).rejects.toThrow(/No validations are bound/);
    });
  });

  describe('bulkCreate', () => {
    it('creates multiple validation checks', async () => {
      const checks = [
        { validationType: 'connectivity', description: 'Ping test' },
        { validationType: 'resources', description: 'Disk check' },
      ];
      (mockRepo.save as jest.Mock).mockResolvedValueOnce(checks.map((c, i) => ({ ...mockEntity({ id: `vc-${i}` }), ...c })));
      await service.bulkCreate('proj-1', checks);
      expect(mockRepo.create).toHaveBeenCalledTimes(2);
    });
  });

  describe('runAll', () => {
    it('enqueues jobs for all pending validations and returns jobIds', async () => {
      const pending = [mockEntity({ id: 'vc-1', status: 'pending' }), mockEntity({ id: 'vc-2', status: 'pending' })];
      (mockRepo.find as jest.Mock).mockResolvedValueOnce(pending);
      mockQueue.add.mockResolvedValue({ id: 'job-x' });
      mockRepo.update.mockResolvedValue({});
      const result = await service.runAll('proj-1');
      expect(mockQueue.add).toHaveBeenCalledTimes(2);
      for (const call of mockQueue.add.mock.calls as unknown[][]) {
        expect(call[2]).toEqual({ jobId: `validation:${call[1] && (call[1] as { validationId: string }).validationId}`, attempts: 2, backoff: 3000, removeOnComplete: { age: 86400, count: 1000 }, removeOnFail: { age: 604800 } });
      }
      expect(result.jobIds).toHaveLength(2);
    });

    it('returns empty jobIds when no pending validations exist', async () => {
      (mockRepo.find as jest.Mock).mockResolvedValueOnce([mockEntity({ id: 'vc-1', status: 'passed' })]);
      const result = await service.runAll('proj-1');
      expect(mockQueue.add).not.toHaveBeenCalled();
      expect(result.jobIds).toHaveLength(0);
    });
  });

  describe('updateResult', () => {
    it('updates validation with status, result, and optional fields', async () => {
      const entity = mockEntity({ status: 'running' });
      mockRepo.findOne.mockResolvedValueOnce(entity);
      mockRepo.save.mockImplementation(async (e: unknown) => e);
      const result = await service.updateResult('vc-1', 'passed', 'All checks OK', '100ms', 350, { probe: 'tcp', observed: true });
      expect(result.status).toBe('passed');
      expect(result.result).toBe('All checks OK');
      expect(result.durationMs).toBe(350);
      expect(result.evidence).toEqual({ probe: 'tcp', observed: true });
    });

    it('rejects a passed result without evidence', async () => {
      mockRepo.findOne.mockResolvedValueOnce(mockEntity({ status: 'running' }));
      await expect(service.updateResult('vc-1', 'passed', 'All checks OK')).rejects.toThrow(/requires evidence/);
    });

    it('updates without optional actualValue and durationMs', async () => {
      const entity = mockEntity({ status: 'running' });
      mockRepo.findOne.mockResolvedValueOnce(entity);
      mockRepo.save.mockImplementation(async (e: unknown) => e);
      const result = await service.updateResult('vc-1', 'failed', 'Timeout');
      expect(result.status).toBe('failed');
      expect(result.actualValue).toBeUndefined();
    });
  });

  describe('getAll', () => {
    it('returns all validations without status filter', async () => {
      const checks = [mockEntity(), mockEntity({ id: 'vc-2' })];
      (mockRepo.find as jest.Mock).mockResolvedValueOnce(checks);
      const result = await service.getAll('proj-1');
      expect(mockRepo.find).toHaveBeenCalledWith(expect.objectContaining({ where: { migrationProjectId: 'proj-1' } }));
      expect(result).toHaveLength(2);
    });

    it('passes status filter when provided', async () => {
      (mockRepo.find as jest.Mock).mockResolvedValueOnce([mockEntity({ status: 'passed' })]);
      await service.getAll('proj-1', 'passed');
      expect(mockRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({ where: { migrationProjectId: 'proj-1', status: 'passed' } }),
      );
    });

    it('filters by migration plan and validation phase', async () => {
      (mockRepo.find as jest.Mock).mockResolvedValueOnce([]);
      await service.getAll('proj-1', undefined, 'plan-1', 'pre');
      expect(mockRepo.find).toHaveBeenCalledWith(expect.objectContaining({ where: { migrationProjectId: 'proj-1', migrationPlanId: 'plan-1', validationPhase: 'pre' } }));
    });
  });

  describe('findOne', () => {
    it('returns a validation by id', async () => {
      mockRepo.findOne.mockResolvedValueOnce(mockEntity());
      const result = await service.findOne('vc-1');
      expect(result.id).toBe('vc-1');
    });

    it('throws NotFoundException when not found', async () => {
      mockRepo.findOne.mockResolvedValueOnce(null);
      await expect(service.findOne('missing')).rejects.toThrow(NotFoundException);
    });
  });
});
