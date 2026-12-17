// M2-05: physical discovery worker. Job data is {runId, serverId} only; the service loads the server
// and its credentialId from the DB and resolves the secret in-process right before connecting.
jest.mock('@pwt-ms/logger', () => ({ NfLoggerService: class NfLoggerService {} }));
jest.mock('@pwt-ms/discovery-adapters', () => ({
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/errors'),
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/target-policy'),
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/adapters/windows-inventory.adapter'),
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/adapters/linux-inventory.adapter'),
}));

import { Test } from '@nestjs/testing';
import { MetricsService } from '@pwt-ms/metrics';
import { PhysicalDiscoveryProcessor } from '../src/standalone-inventory/physical-discovery.processor';
import { StandaloneInventoryService } from '../src/standalone-inventory/standalone-inventory.service';
import { ENGINEER, FAKE_SECRET, WIN_CRED, makeResult, makeStandaloneHarness } from './helpers/standalone-harness';

const makeJob = (data: unknown, name = 'discover-server') => ({ id: 'job-1', name, data, progress: jest.fn().mockResolvedValue(undefined) });

describe('PhysicalDiscoveryProcessor (M2-05)', () => {
  it('runs the queued run from {runId, serverId}; the secret is resolved in the worker, never carried by the job', async () => {
    const h = makeStandaloneHarness();
    h.adapters.discover.mockResolvedValue(makeResult('windows'));
    const metrics = { observeQueueJob: jest.fn() };
    const moduleRef = await Test.createTestingModule({
      providers: [PhysicalDiscoveryProcessor, { provide: StandaloneInventoryService, useValue: h.service }, { provide: MetricsService, useValue: metrics }],
    }).compile();
    const processor = moduleRef.get(PhysicalDiscoveryProcessor);

    const s = await h.register('windows');
    await h.service.enqueueDiscovery(s.id, 'manual', ENGINEER);
    const jobData = h.queue.add.mock.calls[0][1] as { runId: string; serverId: string };
    expect(Object.keys(jobData).sort()).toEqual(['runId', 'serverId']);
    expect(h.credentials.resolveSecret).not.toHaveBeenCalled();

    const job = makeJob(jobData);
    const out = await processor.handleDiscover(job as never);
    expect(out).toEqual({ runId: jobData.runId, status: 'succeeded' });
    expect(h.credentials.resolveSecret).toHaveBeenCalledTimes(1);
    expect(h.credentials.resolveSecret).toHaveBeenCalledWith(WIN_CRED, expect.objectContaining({ purpose: 'physical-discovery', correlationId: jobData.runId }), ['winrm']);
    expect(JSON.stringify(job.data) + JSON.stringify(out)).not.toContain(FAKE_SECRET);
    expect(job.progress).toHaveBeenCalledWith(100);
    expect(metrics.observeQueueJob).toHaveBeenCalledWith('physical-discovery', 'completed', expect.any(Number), undefined);
  });

  it('a failed discovery completes the job (failure is on the run) and is counted as failed', async () => {
    const service = { runDiscovery: jest.fn().mockResolvedValue({ status: 'failed', errorType: 'host-key-mismatch' }), enqueueScheduledResync: jest.fn() };
    const metrics = { observeQueueJob: jest.fn() };
    const processor = new PhysicalDiscoveryProcessor(service as never, metrics as never);
    await expect(processor.handleDiscover(makeJob({ runId: 'r1', serverId: 's1' }) as never)).resolves.toEqual({ runId: 'r1', status: 'failed' });
    expect(metrics.observeQueueJob).toHaveBeenCalledWith('physical-discovery', 'failed', expect.any(Number), 'host-key-mismatch');
    service.runDiscovery.mockResolvedValueOnce(null);
    await expect(processor.handleDiscover(makeJob({ runId: 'gone', serverId: 's1' }) as never)).resolves.toEqual({ runId: 'gone', status: null });
    await expect(processor.handleDiscover(makeJob(undefined) as never)).resolves.toMatchObject({ runId: undefined });
  });

  it('passes tenant scope from a scoped job to the worker service', async () => {
    const service = { runDiscovery: jest.fn().mockResolvedValue({ status: 'partial' }), enqueueScheduledResync: jest.fn() };
    const processor = new PhysicalDiscoveryProcessor(service as never, { observeQueueJob: jest.fn() } as never);
    await processor.handleDiscover(makeJob({ runId: 'r-scoped', serverId: 's1', tenantId: 'tenant-a' }) as never);
    expect(service.runDiscovery).toHaveBeenCalledWith('r-scoped', 'tenant-a');
  });

  it('resync-all delegates to enqueueScheduledResync; stalled hooks fail the running run', async () => {
    const summary = { enqueued: ['r'], skippedAuthFailed: 0, skippedHostKeyMismatch: 0, skippedNotDiscoverable: 0, skippedBusy: 0, failed: 0 };
    const service = { runDiscovery: jest.fn(), enqueueScheduledResync: jest.fn().mockResolvedValue(summary), markRunFailedAfterWorkerLoss: jest.fn().mockResolvedValue(undefined) };
    const metrics = { observeQueueJob: jest.fn() };
    const processor = new PhysicalDiscoveryProcessor(service as never, metrics as never);
    await expect(processor.handleResync()).resolves.toBe(summary);
    await processor.onFailed(makeJob({ runId: 'r1', serverId: 's1' }) as never, Object.assign(new Error('db down'), { name: 'QueryFailedError' }));
    expect(service.markRunFailedAfterWorkerLoss).toHaveBeenCalledWith('r1');
    expect(metrics.observeQueueJob).toHaveBeenCalledWith('physical-discovery', 'failed', 0, 'QueryFailedError');
    await processor.onFailed(makeJob(undefined) as never, Object.assign(new Error('x'), { name: '' }));
    expect(metrics.observeQueueJob).toHaveBeenLastCalledWith('physical-discovery', 'failed', 0, 'unknown');
    await expect(processor.onStalled(makeJob({ runId: 'r1' }) as never)).resolves.toBeUndefined();
    expect(service.markRunFailedAfterWorkerLoss).toHaveBeenCalledWith('r1');
    await expect(processor.onStalled(makeJob(undefined) as never)).resolves.toBeUndefined();
  });
});
