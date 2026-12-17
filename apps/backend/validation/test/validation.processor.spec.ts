import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { MetricsService } from '@pwt-ms/metrics';
import { ValidationProcessor } from '../src/validation/validation.processor';
import { MigrationValidationEntity } from '../src/validation/entities/migration-validation.entity';
import { ValidationProbeRegistry } from '../src/validation/probes/validation-probe.registry';

const mockRepo = {
  findOne: jest.fn(),
  save: jest.fn(),
};

const mockMetrics = {
  observeQueueJob: jest.fn(),
};

const makeJob = (validationId: string, tenantId?: string) => ({
  id: 'job-1',
  data: { validationId, ...(tenantId ? { tenantId } : {}) },
  progress: jest.fn().mockResolvedValue(undefined),
});

describe('ValidationProcessor', () => {
  let processor: ValidationProcessor;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ValidationProcessor,
        { provide: getRepositoryToken(MigrationValidationEntity), useValue: mockRepo },
        { provide: MetricsService, useValue: mockMetrics },
      ],
    }).compile();
    processor = module.get<ValidationProcessor>(ValidationProcessor);
    jest.clearAllMocks();
  });

  it('uses tenant scope from the queue job when loading a validation', async () => {
    mockRepo.findOne.mockResolvedValue({ id: 'val-tenant', tenantId: 'tenant-a', validationType: 'connectivity', description: 'Reach target', status: 'running' });
    mockRepo.save.mockImplementation(async (v) => v);

    await processor.handleRunCheck(makeJob('val-tenant', 'tenant-a') as any);

    expect(mockRepo.findOne).toHaveBeenCalledWith({ where: { id: 'val-tenant', tenantId: 'tenant-a' } });
  });

  it.each(['connectivity', 'dns', 'service-health', 'storage', 'network', 'hyperv-state', 'custom-warn-check'])(
    'never reports "%s" as passed without a real probe — marks it skipped with a not-performed reason',
    async (validationType) => {
      mockRepo.findOne.mockResolvedValue({
        id: 'val-1',
        validationType,
        description: 'Ping target host',
        status: 'running',
      });
      mockRepo.save.mockImplementation(async (v) => v);

      const result = await processor.handleRunCheck(makeJob('val-1') as any);
      expect(result.status).toBe('skipped');
      expect(mockRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'skipped', result: expect.stringContaining('Not performed') }),
      );
      expect(mockMetrics.observeQueueJob).toHaveBeenCalledWith('validation-jobs', 'completed', expect.any(Number), undefined);
    },
  );

  it('marks empty description as failed', async () => {
    mockRepo.findOne.mockResolvedValue({
      id: 'val-2',
      validationType: 'connectivity',
      description: '   ',
      status: 'running',
    });
    mockRepo.save.mockImplementation(async (v) => v);

    const result = await processor.handleRunCheck(makeJob('val-2') as any);
    expect(result.status).toBe('failed');
    expect(mockMetrics.observeQueueJob).toHaveBeenCalledWith('validation-jobs', 'failed', expect.any(Number), 'check_failed');
  });

  it('accepts a registered probe result only when it carries evidence', async () => {
    const registry = new ValidationProbeRegistry();
    registry.register('connectivity', async () => ({ status: 'passed', result: 'reachable', evidence: { observed: true }, actualValue: '200 OK' }));
    const guarded = new ValidationProcessor(mockRepo as never, mockMetrics as never, registry);
    mockRepo.findOne.mockResolvedValue({ id: 'val-registered', validationType: 'connectivity', description: 'Reach target', status: 'running' });
    mockRepo.save.mockImplementation(async (v) => v);

    await expect(guarded.handleRunCheck(makeJob('val-registered') as any)).resolves.toMatchObject({ status: 'passed' });
    expect(mockRepo.save).toHaveBeenCalledWith(expect.objectContaining({ status: 'passed', actualValue: '200 OK', evidence: expect.objectContaining({ observed: true }) }));
  });

  it('records probe infrastructure failures as skipped/unknown evidence instead of validation failure', async () => {
    const registry = new ValidationProbeRegistry();
    registry.register('connectivity', async () => { throw new Error('WinRM password must not be persisted'); });
    const guarded = new ValidationProcessor(mockRepo as never, mockMetrics as never, registry);
    mockRepo.findOne.mockResolvedValue({ id: 'val-infra', validationType: 'connectivity', description: 'Reach target', status: 'running' });
    mockRepo.save.mockImplementation(async (v) => v);

    await expect(guarded.handleRunCheck(makeJob('val-infra') as any)).resolves.toEqual({ validationId: 'val-infra', status: 'skipped' });
    expect(mockRepo.save).toHaveBeenCalledWith(expect.objectContaining({
      status: 'skipped',
      result: 'Validation probe infrastructure failed; result is unknown',
      evidence: expect.objectContaining({ reason: 'probe-infrastructure-error', errorType: 'Error' }),
    }));
  });

  it('does not rerun a terminal validation after a queue retry', async () => {
    mockRepo.findOne.mockResolvedValue({
      id: 'val-terminal', validationType: 'connectivity', description: 'Reach target',
      status: 'passed', runAt: new Date('2026-01-01'),
    });

    await expect(processor.handleRunCheck(makeJob('val-terminal') as any))
      .resolves.toEqual({ validationId: 'val-terminal', status: 'passed' });
    expect(mockRepo.save).not.toHaveBeenCalled();
  });

  describe('onFailed()', () => {
    it('records a failed metric and resets a running validation to failed', async () => {
      mockRepo.findOne.mockResolvedValue({ id: 'val-3', status: 'running' });
      mockRepo.save.mockImplementation(async (v) => v);
      const job = makeJob('val-3');

      await processor.onFailed(job as any, new Error('worker crashed'));

      expect(mockMetrics.observeQueueJob).toHaveBeenCalledWith('validation-jobs', 'failed', 0, 'Error');
      expect(mockRepo.save).toHaveBeenCalledWith(expect.objectContaining({
        status: 'failed',
        result: 'Validation worker failed; result is unknown',
        evidence: expect.objectContaining({ reason: 'worker-failure', errorType: 'Error' }),
      }));
    });

    it('does not persist or log the worker error message', async () => {
      mockRepo.findOne.mockResolvedValue({ id: 'val-secret', status: 'running' });
      mockRepo.save.mockImplementation(async (v) => v);
      const error = new Error('WinRM password=super-secret at hv01.example.test');

      await processor.onFailed(makeJob('val-secret') as any, error);

      expect(mockRepo.save).toHaveBeenCalledWith(expect.objectContaining({
        result: 'Validation worker failed; result is unknown',
        evidence: expect.not.objectContaining({ message: expect.anything() }),
      }));
      expect(JSON.stringify(mockRepo.save.mock.calls[0][0])).not.toContain('super-secret');
      expect(JSON.stringify(mockRepo.save.mock.calls[0][0])).not.toContain('hv01.example.test');
    });
  });

  describe('onStalled()', () => {
    it('logs without throwing', () => {
      const job = makeJob('val-4');
      expect(() => processor.onStalled(job as any)).not.toThrow();
    });
  });
});
