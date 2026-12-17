import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { MetricsService } from '@pwt-ms/metrics';
import { StandaloneMigrationProcessor } from '../src/standalone-migration/standalone-migration.processor';
import { StandaloneMigrationPlanEntity } from '../src/standalone-migration/entities/standalone-migration-plan.entity';
import { MigrationStepEntity } from '../src/standalone-migration/entities/migration-step.entity';

const makePlan = (overrides: Partial<StandaloneMigrationPlanEntity> = {}): StandaloneMigrationPlanEntity =>
  ({
    id: 'plan-1',
    sourceServerId: 'WIN-SRV-01',
    targetType: 'hyperv',
    targetSpec: { diskGb: 500, cpuCores: 4, ramGb: 16, osType: 'windows' } as any,
    storageRequiredGb: 200,
    status: 'in-progress',
    validationChecks: ['Source server is accessible'],
    rollbackPlan: [],
    migrationProjectId: 'proj-1',
    rolesToMigrate: [],
    applicationsToMigrate: [],
    estimatedDurationMinutes: 60,
    networkMapping: [],
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  } as StandaloneMigrationPlanEntity);

const makeJob = (data: { planId: string; executionId?: string; tenantId?: string }) => ({
  data: { executionId: 'execution-1', ...data },
  progress: jest.fn().mockResolvedValue(undefined),
  failedReason: null,
});

const mockRepo = {
  find: jest.fn(),
  findOne: jest.fn(),
  save: jest.fn(),
};
const mockStepRepo = {
  find: jest.fn(),
  findOne: jest.fn(),
  update: jest.fn(),
  save: jest.fn(),
  create: jest.fn((value: unknown) => value),
};

const mockMetrics = {
  observeQueueJob: jest.fn(),
};

describe('StandaloneMigrationProcessor', () => {
  let processor: StandaloneMigrationProcessor;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        StandaloneMigrationProcessor,
        { provide: getRepositoryToken(StandaloneMigrationPlanEntity), useValue: mockRepo },
        { provide: getRepositoryToken(MigrationStepEntity), useValue: mockStepRepo },
        { provide: MetricsService, useValue: mockMetrics },
      ],
    }).compile();
    processor = module.get<StandaloneMigrationProcessor>(StandaloneMigrationProcessor);
    jest.clearAllMocks();
    mockStepRepo.findOne.mockReset();
    mockStepRepo.findOne.mockResolvedValue(undefined);
  });

  // Stands in for real step implementations so the orchestration (progress,
  // status, metrics, per-step failure handling) stays covered.
  const mockAllStepsSucceed = () => {
    jest.spyOn(processor as any, 'stepSnapshot').mockResolvedValue(undefined);
    jest.spyOn(processor as any, 'stepTransfer').mockResolvedValue(undefined);
    jest.spyOn(processor as any, 'stepPostValidate').mockResolvedValue(undefined);
  };

  it('should be defined', () => expect(processor).toBeDefined());

  it('fails stale running plans during worker startup recovery', async () => {
    const plan = makePlan({ updatedAt: new Date(Date.now() - 10 * 60 * 1000), engineState: 'executing' as never });
    const step = { id: 'step-1', planId: plan.id, ordinal: 1, status: 'running' };
    mockRepo.find.mockResolvedValue([plan]);
    mockStepRepo.findOne.mockResolvedValue(step);
    mockStepRepo.update.mockResolvedValue({ affected: 1 });
    mockRepo.save.mockImplementation((value: unknown) => Promise.resolve(value));

    await expect((processor as any).recoverStalePlans()).resolves.toBe(1);
    expect(mockStepRepo.update).toHaveBeenCalledWith(
      { id: 'step-1', status: 'running' },
      expect.objectContaining({ status: 'failed' }),
    );
    expect(plan.status).toBe('failed');
  });

  describe('handleExecute()', () => {
    it('never reports completed while snapshot/transfer are unimplemented — fails honestly after pre-validation', async () => {
      const plan = makePlan();
      mockRepo.findOne.mockResolvedValue(plan);
      mockRepo.save.mockImplementation((v: unknown) => Promise.resolve(v));
      const job = makeJob({ planId: 'plan-1' });

      await expect(processor.handleExecute(job as any)).rejects.toThrow('snapshot is not implemented');

      expect(job.progress).toHaveBeenNthCalledWith(1, 0);
      expect(job.progress).toHaveBeenNthCalledWith(2, 25);
      expect(job.progress).not.toHaveBeenCalledWith(100);
      expect(plan.status).toBe('failed');
      expect(mockRepo.save).not.toHaveBeenCalledWith(expect.objectContaining({ status: 'completed' }));
      expect(mockMetrics.observeQueueJob).toHaveBeenCalledWith('standalone-migration', 'failed', expect.any(Number), 'Error');
    });

    it.each([
      ['stepSnapshot', 'snapshot is not implemented'],
      ['stepTransfer', 'transfer is not implemented'],
      ['stepPostValidate', 'validation is not implemented'],
    ])('%s is unimplemented and throws rather than succeeding silently', async (step, message) => {
      await expect((processor as any)[step](makePlan())).rejects.toThrow(message);
    });

    it('when every step succeeds — emits progress 0→25→50→75→100 and sets status to completed', async () => {
      const plan = makePlan();
      mockRepo.findOne.mockResolvedValue(plan);
      mockRepo.save.mockImplementation((v: unknown) => Promise.resolve(v));
      mockAllStepsSucceed();
      const job = makeJob({ planId: 'plan-1' });

      await processor.handleExecute(job as any);

      expect(job.progress).toHaveBeenNthCalledWith(1, 0);
      expect(job.progress).toHaveBeenNthCalledWith(2, 25);
      expect(job.progress).toHaveBeenNthCalledWith(3, 50);
      expect(job.progress).toHaveBeenNthCalledWith(4, 75);
      expect(job.progress).toHaveBeenNthCalledWith(5, 100);
      expect(plan.status).toBe('completed');
      expect(mockRepo.save).toHaveBeenCalledWith(expect.objectContaining({ status: 'completed' }));
      expect(mockMetrics.observeQueueJob).toHaveBeenCalledWith('standalone-migration', 'completed', expect.any(Number));
    });

    it('uses the tenant carried by the queue job when loading the plan', async () => {
      const plan = makePlan({ tenantId: 'tenant-a' });
      mockRepo.findOne.mockResolvedValue(plan);
      mockRepo.save.mockImplementation((v: unknown) => Promise.resolve(v));
      mockAllStepsSucceed();

      await processor.handleExecute(makeJob({ planId: 'plan-1', tenantId: 'tenant-a' }) as any);

      expect(mockRepo.findOne).toHaveBeenCalledWith({ where: { id: 'plan-1', tenantId: 'tenant-a' } });
    });

    it('ignores a duplicate delivery after the same execution completed', async () => {
      const plan = makePlan({ status: 'completed', executionId: 'execution-1' });
      mockRepo.findOne.mockResolvedValue(plan);

      await processor.handleExecute(makeJob({ planId: 'plan-1' }) as any);

      expect(mockStepRepo.save).not.toHaveBeenCalled();
      expect(mockRepo.save).not.toHaveBeenCalled();
      expect(mockMetrics.observeQueueJob).not.toHaveBeenCalled();
    });

    it('ignores a duplicate delivery recorded as a succeeded step', async () => {
      const plan = makePlan({ status: 'in-progress' });
      mockRepo.findOne.mockResolvedValue(plan);
      mockStepRepo.findOne.mockResolvedValueOnce({
        planId: 'plan-1', ordinal: 1, status: 'succeeded',
        evidence: { executionId: 'execution-1' }, checkpoint: { completed: true },
      });

      await processor.handleExecute(makeJob({ planId: 'plan-1' }) as any);

      expect(mockStepRepo.save).not.toHaveBeenCalled();
      expect(mockRepo.save).not.toHaveBeenCalled();
    });

    it('does not re-enter an execution already claimed by the same worker identity', async () => {
      const plan = makePlan();
      mockRepo.findOne.mockResolvedValue(plan);
      mockStepRepo.findOne.mockResolvedValueOnce({
        planId: 'plan-1', ordinal: 1, status: 'running',
        evidence: { executionId: 'execution-1' }, checkpoint: null,
      });

      await processor.handleExecute(makeJob({ planId: 'plan-1' }) as any);

      expect(mockStepRepo.save).not.toHaveBeenCalled();
      expect(mockRepo.save).not.toHaveBeenCalled();
    });

    it('treats a first-claim unique collision as duplicate delivery', async () => {
      const plan = makePlan();
      mockRepo.findOne.mockResolvedValue(plan);
      mockStepRepo.save.mockRejectedValueOnce({ code: '23505' });

      await processor.handleExecute(makeJob({ planId: 'plan-1' }) as any);

      expect(mockRepo.save).not.toHaveBeenCalled();
      expect(mockMetrics.observeQueueJob).not.toHaveBeenCalled();
    });

    it('throws without saving when plan is not found', async () => {
      mockRepo.findOne.mockResolvedValue(null);
      const job = makeJob({ planId: 'missing' });

      await expect(processor.handleExecute(job as any)).rejects.toThrow('Plan missing not found');
      expect(mockRepo.save).not.toHaveBeenCalled();
    });

    it('sets status to failed and rethrows when stepPreValidate fails', async () => {
      const plan = makePlan();
      mockRepo.findOne.mockResolvedValue(plan);
      mockRepo.save.mockImplementation((v: unknown) => Promise.resolve(v));
      jest.spyOn(processor as any, 'stepPreValidate').mockRejectedValue(new Error('Pre-validation failed: no connectivity'));

      await expect(processor.handleExecute(makeJob({ planId: 'plan-1' }) as any))
        .rejects.toThrow('Pre-validation failed: no connectivity');
      expect(plan.status).toBe('failed');
      expect(mockRepo.save).toHaveBeenCalledWith(expect.objectContaining({ status: 'failed' }));
    });

    it('sets status to failed and rethrows when stepSnapshot fails', async () => {
      const plan = makePlan();
      mockRepo.findOne.mockResolvedValue(plan);
      mockRepo.save.mockImplementation((v: unknown) => Promise.resolve(v));
      jest.spyOn(processor as any, 'stepSnapshot').mockRejectedValue(new Error('Snapshot failed: disk full'));

      await expect(processor.handleExecute(makeJob({ planId: 'plan-1' }) as any))
        .rejects.toThrow('Snapshot failed: disk full');
      expect(plan.status).toBe('failed');
    });

    it('sets status to failed and rethrows when stepTransfer fails', async () => {
      const plan = makePlan();
      mockRepo.findOne.mockResolvedValue(plan);
      mockRepo.save.mockImplementation((v: unknown) => Promise.resolve(v));
      mockAllStepsSucceed();
      jest.spyOn(processor as any, 'stepTransfer').mockRejectedValue(new Error('Transfer failed: connection reset'));

      await expect(processor.handleExecute(makeJob({ planId: 'plan-1' }) as any))
        .rejects.toThrow('Transfer failed: connection reset');
      expect(plan.status).toBe('failed');
    });

    it('sets status to failed and rethrows when stepPostValidate fails', async () => {
      const plan = makePlan();
      mockRepo.findOne.mockResolvedValue(plan);
      mockRepo.save.mockImplementation((v: unknown) => Promise.resolve(v));
      mockAllStepsSucceed();
      jest.spyOn(processor as any, 'stepPostValidate').mockRejectedValue(new Error('Post-validation failed: service not responding'));

      await expect(processor.handleExecute(makeJob({ planId: 'plan-1' }) as any))
        .rejects.toThrow('Post-validation failed');
      expect(plan.status).toBe('failed');
    });

    it('does not persist raw execution failure details in the failed step', async () => {
      const plan = makePlan();
      mockRepo.findOne.mockResolvedValue(plan);
      mockRepo.save.mockImplementation((v: unknown) => Promise.resolve(v));
      jest.spyOn(processor as any, 'stepSnapshot').mockRejectedValue(new Error('SSH password=super-secret at linux01.example.test'));

      await expect(processor.handleExecute(makeJob({ planId: 'plan-1' }) as any)).rejects.toThrow('super-secret');

      const failedStep = mockStepRepo.save.mock.calls.map((call: unknown[]) => call[0] as Record<string, unknown>)
        .find((value) => value.status === 'failed');
      expect(failedStep?.error).toBe('Migration execution failed; errorType=Error');
      expect(JSON.stringify(failedStep)).not.toContain('super-secret');
      expect(JSON.stringify(failedStep)).not.toContain('linux01.example.test');
    });

    it('saves only once (completed) when every step succeeds', async () => {
      const plan = makePlan();
      mockRepo.findOne.mockResolvedValue(plan);
      mockRepo.save.mockImplementation((v: unknown) => Promise.resolve(v));
      mockAllStepsSucceed();

      await processor.handleExecute(makeJob({ planId: 'plan-1' }) as any);

      expect(mockRepo.save).toHaveBeenCalledTimes(1);
    });
  });

  describe('onFailed()', () => {
    it('resets an in-progress plan to failed when the queue reports the job as failed', async () => {
      const plan = makePlan({ status: 'in-progress' });
      mockRepo.findOne.mockResolvedValue(plan);
      mockRepo.save.mockImplementation((v: unknown) => Promise.resolve(v));
      const job = makeJob({ planId: 'plan-1' });

      await processor.onFailed(job as any, new Error('worker crashed'));

      expect(plan.status).toBe('failed');
      expect(mockRepo.save).toHaveBeenCalledWith(expect.objectContaining({ status: 'failed' }));
    });

    it('fails a running step after queue attempts are exhausted and preserves its checkpoint', async () => {
      const plan = makePlan({ status: 'in-progress' });
      const step = { planId: 'plan-1', ordinal: 1, status: 'running', checkpoint: { captured: true }, error: null };
      mockRepo.findOne.mockResolvedValue(plan);
      mockRepo.save.mockImplementation((v: unknown) => Promise.resolve(v));
      mockStepRepo.findOne.mockResolvedValue(step);
      mockStepRepo.save.mockImplementation((v: unknown) => Promise.resolve(v));

      await processor.onFailed(makeJob({ planId: 'plan-1' }) as any, new Error('worker crashed'));

      expect(step).toMatchObject({ status: 'failed', checkpoint: { captured: true } });
      expect(step.error).toContain('checkpoint is available');
    });

    it('does nothing when the plan is not found', async () => {
      mockRepo.findOne.mockResolvedValue(null);
      const job = makeJob({ planId: 'missing' });

      await processor.onFailed(job as any, new Error('worker crashed'));

      expect(mockRepo.save).not.toHaveBeenCalled();
    });

    it('does nothing when the plan is already in a terminal state (avoids clobbering a completed/failed plan)', async () => {
      const plan = makePlan({ status: 'completed' });
      mockRepo.findOne.mockResolvedValue(plan);
      const job = makeJob({ planId: 'plan-1' });

      await processor.onFailed(job as any, new Error('worker crashed'));

      expect(mockRepo.save).not.toHaveBeenCalled();
    });

    it('does nothing when the job has no planId', async () => {
      const job = makeJob({ planId: undefined as unknown as string });

      await processor.onFailed(job as any, new Error('worker crashed'));

      expect(mockRepo.findOne).not.toHaveBeenCalled();
      expect(mockRepo.save).not.toHaveBeenCalled();
    });

    it('does not log the raw queue failure message', async () => {
      const logError = jest.spyOn((processor as any).logger, 'error');
      await processor.onFailed(makeJob({ planId: undefined as unknown as string }) as any, new Error('password=super-secret'));
      expect(logError).toHaveBeenCalledWith('Standalone migration job undefined failed: Error');
      expect(logError.mock.calls.flat().join(' ')).not.toContain('super-secret');
    });
  });

  describe('onStalled()', () => {
    it('fails the active plan and step while preserving its checkpoint', async () => {
      const job = makeJob({ planId: 'plan-1' });
      const plan = makePlan();
      const step = { planId: 'plan-1', ordinal: 1, status: 'running', checkpoint: { captured: true }, error: null };
      mockRepo.findOne.mockResolvedValue(plan);
      mockRepo.save.mockImplementation((value: unknown) => Promise.resolve(value));
      mockStepRepo.findOne.mockResolvedValue(step);
      mockStepRepo.save.mockImplementation((value: unknown) => Promise.resolve(value));

      await processor.onStalled(job as any);

      expect(plan.status).toBe('failed');
      expect(step).toMatchObject({ status: 'failed', checkpoint: { captured: true } });
      expect(step.error).toContain('checkpoint is available');
    });
  });

  describe('stepPreValidate()', () => {
    it('passes when sourceServerId is set and target disk is sufficient', async () => {
      const plan = makePlan({ targetSpec: { diskGb: 500, cpuCores: 4, ramGb: 16, osType: 'windows' } as any, storageRequiredGb: 200 });
      await expect((processor as any).stepPreValidate(plan)).resolves.toBeUndefined();
    });

    it('throws when sourceServerId is empty', async () => {
      const plan = makePlan({ sourceServerId: '' });
      await expect((processor as any).stepPreValidate(plan)).rejects.toThrow('sourceServerId is required');
    });

    it('throws when targetSpec.diskGb is missing', async () => {
      const plan = makePlan({ targetSpec: { cpuCores: 4, ramGb: 16, osType: 'windows' } as any });
      await expect((processor as any).stepPreValidate(plan)).rejects.toThrow('targetSpec must include diskGb');
    });

    it('throws when target disk is smaller than required storage', async () => {
      const plan = makePlan({
        targetSpec: { diskGb: 100, cpuCores: 4, ramGb: 16, osType: 'windows' } as any,
        storageRequiredGb: 500,
      });
      await expect((processor as any).stepPreValidate(plan)).rejects.toThrow('less than required storage');
    });

    it('passes when storageRequiredGb is 0 (not set)', async () => {
      const plan = makePlan({ targetSpec: { diskGb: 50, cpuCores: 2, ramGb: 8, osType: 'windows' } as any, storageRequiredGb: 0 });
      await expect((processor as any).stepPreValidate(plan)).resolves.toBeUndefined();
    });
  });
});
