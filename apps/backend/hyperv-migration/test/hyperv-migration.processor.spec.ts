import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { MetricsService } from '@pwt-ms/metrics';
import { HyperVMigrationProcessor } from '../src/hyperv-migration/hyperv-migration.processor';
import { HyperVMigrationPlanEntity } from '../src/hyperv-migration/entities/hyperv-migration-plan.entity';
import { MigrationStepEntity } from '../src/hyperv-migration/entities/migration-step.entity';
import { createHyperVInventorySnapshot } from '../src/hyperv-migration/hyperv-inventory-snapshot';

const TEST_SNAPSHOT = createHyperVInventorySnapshot({
  sourceHost: { host: { id: 'host-src' }, switches: [] },
  targetHost: { host: { id: 'host-tgt' }, switches: [] },
  vms: [{ host: { id: 'host-src' }, vm: { id: 'vm-1', hostId: 'host-src', presence: 'present' } }],
});

const makePlan = (overrides: Partial<HyperVMigrationPlanEntity> = {}): HyperVMigrationPlanEntity =>
  ({
    id: 'plan-1',
    migrationProjectId: 'proj-1',
    sourceHostId: 'host-src',
    targetHostId: 'host-tgt',
    vmIds: ['vm-1'],
    method: 'live-migration',
    estimatedDurationMinutes: 30,
    storageMapping: [],
    networkMapping: [],
    inventorySnapshot: TEST_SNAPSHOT,
    validationChecks: [],
    rollbackPlan: [],
    status: 'in-progress',
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  } as HyperVMigrationPlanEntity);

const makeJob = (data: { planId: string; executionId?: string; tenantId?: string }) => ({
  id: 'job-1',
  data: { executionId: 'execution-1', ...data },
  progress: jest.fn().mockResolvedValue(undefined),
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

describe('HyperVMigrationProcessor', () => {
  let processor: HyperVMigrationProcessor;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        HyperVMigrationProcessor,
        { provide: getRepositoryToken(HyperVMigrationPlanEntity), useValue: mockRepo },
        { provide: getRepositoryToken(MigrationStepEntity), useValue: mockStepRepo },
        { provide: MetricsService, useValue: mockMetrics },
      ],
    }).compile();
    processor = module.get<HyperVMigrationProcessor>(HyperVMigrationProcessor);
    jest.clearAllMocks();
    mockStepRepo.findOne.mockReset();
    mockStepRepo.findOne.mockResolvedValue(undefined);
  });

  it('should be defined', () => expect(processor).toBeDefined());

  it('fails stale running plans during worker startup recovery', async () => {
    const plan = makePlan({ updatedAt: new Date(Date.now() - 10 * 60 * 1000), engineState: 'executing' as never });
    const step = { id: 'step-1', planId: plan.id, ordinal: 1, status: 'running' };
    mockRepo.find.mockResolvedValue([plan]);
    mockStepRepo.findOne.mockResolvedValue(step);
    mockStepRepo.update.mockResolvedValue({ affected: 1 });
    mockRepo.save.mockImplementation((value: unknown) => Promise.resolve(value));

    await expect((processor as any).recoverStalePlans()).resolves.toBe(1);
    expect(step.status).toBe('running');
    expect(mockStepRepo.update).toHaveBeenCalledWith(
      { id: 'step-1', status: 'running' },
      expect.objectContaining({ status: 'failed' }),
    );
    expect(plan.status).toBe('failed');
  });

  describe('handleExecute()', () => {
    it('never reports completed while execution is unimplemented — fails honestly after pre-validation', async () => {
      const plan = makePlan();
      mockRepo.findOne.mockResolvedValue(plan);
      mockRepo.save.mockImplementation((v: unknown) => Promise.resolve(v));
      const job = makeJob({ planId: 'plan-1' });

      await expect(processor.handleExecute(job as any)).rejects.toThrow('migration execution is not implemented; no VMs were migrated');

      expect(job.progress).toHaveBeenNthCalledWith(1, 0);
      expect(job.progress).toHaveBeenNthCalledWith(2, 25);
      expect(job.progress).not.toHaveBeenCalledWith(100);
      expect(plan.status).toBe('failed');
      expect(mockRepo.save).not.toHaveBeenCalledWith(expect.objectContaining({ status: 'completed' }));
      expect(mockMetrics.observeQueueJob).toHaveBeenCalledWith('hyperv-migration', 'failed', expect.any(Number), 'Error');
    });

    it('post-validation is unimplemented and fails rather than passing silently', async () => {
      await expect((processor as any).stepPostValidate(makePlan())).rejects.toThrow('post-migration validation is not implemented');
    });

    it('when every step succeeds — emits progress 0→25→75→100 and sets status to completed', async () => {
      const plan = makePlan();
      mockRepo.findOne.mockResolvedValue(plan);
      mockRepo.save.mockImplementation((v: unknown) => Promise.resolve(v));
      jest.spyOn(processor as any, 'stepExecuteMigration').mockResolvedValue({ evidence: { importedVmIds: ['vm-1'] }, checkpoint: { phase: 'imported', vmId: 'vm-1', completedVmIds: ['vm-1'] } });
      jest.spyOn(processor as any, 'stepPostValidate').mockResolvedValue({ status: 'passed' });
      const job = makeJob({ planId: 'plan-1' });

      await processor.handleExecute(job as any);

      expect(job.progress).toHaveBeenNthCalledWith(1, 0);
      expect(job.progress).toHaveBeenNthCalledWith(2, 25);
      expect(job.progress).toHaveBeenNthCalledWith(3, 75);
      expect(job.progress).toHaveBeenNthCalledWith(4, 100);
      expect(plan.status).toBe('completed');
      expect(mockStepRepo.save).toHaveBeenCalledWith(expect.objectContaining({ evidence: expect.objectContaining({ importedVmIds: ['vm-1'], inventorySnapshotFingerprint: TEST_SNAPSHOT.fingerprint }) }));
      expect(mockMetrics.observeQueueJob).toHaveBeenCalledWith('hyperv-migration', 'completed', expect.any(Number));
    });

    it('uses the tenant carried by the queue job when loading the plan', async () => {
      const plan = makePlan({ tenantId: 'tenant-a' });
      mockRepo.findOne.mockResolvedValue(plan);
      mockRepo.save.mockImplementation((v: unknown) => Promise.resolve(v));
      jest.spyOn(processor as any, 'stepExecuteMigration').mockResolvedValue({ evidence: { importedVmIds: ['vm-1'] } });
      jest.spyOn(processor as any, 'stepPostValidate').mockResolvedValue({ status: 'passed' });

      await processor.handleExecute(makeJob({ planId: 'plan-1', tenantId: 'tenant-a' }) as any);

      expect(mockRepo.findOne).toHaveBeenCalledWith({ where: { id: 'plan-1', tenantId: 'tenant-a' } });
    });

    it('advances the shared engine through validating before completing', async () => {
      const plan = makePlan({ engineState: 'executing' });
      mockRepo.findOne.mockResolvedValue(plan);
      mockRepo.save.mockImplementation((v: unknown) => Promise.resolve(v));
      jest.spyOn(processor as any, 'stepExecuteMigration').mockResolvedValue({ evidence: { importedVmIds: ['vm-1'] } });
      jest.spyOn(processor as any, 'stepPostValidate').mockResolvedValue({ status: 'passed' });

      await processor.handleExecute(makeJob({ planId: 'plan-1' }) as any);

      expect(plan.engineState).toBe('completed');
      expect(mockRepo.save).toHaveBeenCalledWith(expect.objectContaining({ engineState: 'completed', status: 'completed' }));
    });

    it('throws without saving when plan is not found', async () => {
      mockRepo.findOne.mockResolvedValue(null);
      const job = makeJob({ planId: 'missing' });

      await expect(processor.handleExecute(job as any)).rejects.toThrow('Hyper-V migration plan missing not found');
      expect(mockRepo.save).not.toHaveBeenCalled();
    });

    it('sets status to failed, records a failed metric, and rethrows when pre-validation fails (no VMs selected)', async () => {
      const plan = makePlan({ vmIds: [] });
      mockRepo.findOne.mockResolvedValue(plan);
      mockRepo.save.mockImplementation((v: unknown) => Promise.resolve(v));

      await expect(processor.handleExecute(makeJob({ planId: 'plan-1' }) as any))
        .rejects.toThrow('at least one VM must be selected');
      expect(plan.status).toBe('failed');
      expect(mockMetrics.observeQueueJob).toHaveBeenCalledWith('hyperv-migration', 'failed', expect.any(Number), 'validation_failed');
    });

    it('sets status to failed when source/target hosts are missing', async () => {
      const plan = makePlan({ sourceHostId: '' });
      mockRepo.findOne.mockResolvedValue(plan);
      mockRepo.save.mockImplementation((v: unknown) => Promise.resolve(v));

      await expect(processor.handleExecute(makeJob({ planId: 'plan-1' }) as any))
        .rejects.toThrow('source and target hosts are required');
      expect(plan.status).toBe('failed');
    });

    it('does not persist raw execution failure details in the failed step', async () => {
      const plan = makePlan();
      mockRepo.findOne.mockResolvedValue(plan);
      mockRepo.save.mockImplementation((v: unknown) => Promise.resolve(v));
      jest.spyOn(processor as any, 'stepExecuteMigration').mockRejectedValue(new Error('WinRM password=super-secret at hv01.example.test'));

      await expect(processor.handleExecute(makeJob({ planId: 'plan-1' }) as any)).rejects.toThrow('super-secret');

      const failedStep = mockStepRepo.save.mock.calls.map((call: unknown[]) => call[0] as Record<string, unknown>)
        .find((value) => value.status === 'failed');
      expect(failedStep?.error).toBe('Migration execution failed; errorType=Error');
      expect(JSON.stringify(failedStep)).not.toContain('super-secret');
      expect(JSON.stringify(failedStep)).not.toContain('hv01.example.test');
    });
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

  describe('onFailed()', () => {
    it('resets an in-progress plan to failed', async () => {
      const plan = makePlan({ status: 'in-progress' });
      mockRepo.findOne.mockResolvedValue(plan);
      mockRepo.save.mockImplementation((v: unknown) => Promise.resolve(v));

      await processor.onFailed(makeJob({ planId: 'plan-1' }) as any, new Error('worker crashed'));

      expect(plan.status).toBe('failed');
      expect(mockRepo.save).toHaveBeenCalledWith(expect.objectContaining({ status: 'failed' }));
    });

    it('fails a running step after queue attempts are exhausted and preserves its checkpoint', async () => {
      const plan = makePlan({ status: 'in-progress' });
      const step = { planId: 'plan-1', ordinal: 1, status: 'running', checkpoint: { copied: 42 }, error: null };
      mockRepo.findOne.mockResolvedValue(plan);
      mockRepo.save.mockImplementation((v: unknown) => Promise.resolve(v));
      mockStepRepo.findOne.mockResolvedValue(step);
      mockStepRepo.save.mockImplementation((v: unknown) => Promise.resolve(v));

      await processor.onFailed(makeJob({ planId: 'plan-1' }) as any, new Error('worker crashed'));

      expect(step).toMatchObject({ status: 'failed', checkpoint: { copied: 42 } });
      expect(step.error).toContain('checkpoint is available');
    });

    it('does nothing when the plan is already in a terminal state', async () => {
      const plan = makePlan({ status: 'completed' });
      mockRepo.findOne.mockResolvedValue(plan);

      await processor.onFailed(makeJob({ planId: 'plan-1' }) as any, new Error('worker crashed'));

      expect(mockRepo.save).not.toHaveBeenCalled();
    });

    it('does nothing when the job has no planId', async () => {
      await processor.onFailed(makeJob({ planId: undefined as unknown as string }) as any, new Error('worker crashed'));

      expect(mockRepo.findOne).not.toHaveBeenCalled();
    });

    it('does not log the raw queue failure message', async () => {
      const logError = jest.spyOn((processor as any).logger, 'error');
      await processor.onFailed(makeJob({ planId: undefined as unknown as string }) as any, new Error('password=super-secret'));
      expect(logError).toHaveBeenCalledWith('Hyper-V migration job job-1 failed: Error');
      expect(logError.mock.calls.flat().join(' ')).not.toContain('super-secret');
    });
  });

  describe('onStalled()', () => {
    it('fails the active plan and step while preserving its checkpoint', async () => {
      const plan = makePlan();
      const step = { planId: 'plan-1', ordinal: 1, status: 'running', checkpoint: { copied: 42 }, error: null };
      mockRepo.findOne.mockResolvedValue(plan);
      mockRepo.save.mockImplementation((value: unknown) => Promise.resolve(value));
      mockStepRepo.findOne.mockResolvedValue(step);
      mockStepRepo.save.mockImplementation((value: unknown) => Promise.resolve(value));

      await processor.onStalled(makeJob({ planId: 'plan-1' }) as any);

      expect(plan.status).toBe('failed');
      expect(step).toMatchObject({ status: 'failed', checkpoint: { copied: 42 } });
      expect(step.error).toContain('checkpoint is available');
    });
  });
});
