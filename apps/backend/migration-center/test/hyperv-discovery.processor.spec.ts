// M1-06: discovery worker. Job data is {runId, hostId} only; the worker (service) loads the host
// and its credentialId from the DB and resolves the secret in-process right before connecting.
jest.mock('@pwt-ms/logger', () => ({ NfLoggerService: class NfLoggerService {} }));
jest.mock('@pwt-ms/discovery-adapters', () => ({
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/errors'),
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/target-policy'),
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/adapters/hyperv.adapter'),
}));

import { Test } from '@nestjs/testing';
import { MetricsService } from '@pwt-ms/metrics';
import { HyperVDiscoveryProcessor } from '../src/hyperv-inventory/hyperv-discovery.processor';
import { HyperVInventoryService } from '../src/hyperv-inventory/hyperv-inventory.service';
import { CRED_ID, FAKE_SECRET, USER, fixtureResult, makeHarness } from './helpers/hyperv-harness';

const makeJob = (data: unknown, name = 'discover-host') => ({ id: 'job-1', name, data, progress: jest.fn().mockResolvedValue(undefined) });

describe('HyperVDiscoveryProcessor (M1-06)', () => {
  it('runs the queued run from {runId, hostId}; the secret is resolved in the worker, never carried by the job', async () => {
    const h = makeHarness({ discover: jest.fn().mockResolvedValue(fixtureResult('cluster-node-2019-csv')), testConnection: jest.fn() });
    const metrics = { observeQueueJob: jest.fn() };
    const moduleRef = await Test.createTestingModule({
      providers: [HyperVDiscoveryProcessor, { provide: HyperVInventoryService, useValue: h.service }, { provide: MetricsService, useValue: metrics }],
    }).compile();
    const processor = moduleRef.get(HyperVDiscoveryProcessor);

    const host = await h.register();
    await h.service.enqueueDiscovery(host.id, 'manual', USER);
    const jobData = h.queue.add.mock.calls[0][1] as { runId: string; hostId: string };
    expect(Object.keys(jobData).sort()).toEqual(['hostId', 'runId']);
    expect(h.credentials.resolveSecret).not.toHaveBeenCalled(); // nothing resolved at enqueue time

    const job = makeJob(jobData);
    const out = await processor.handleDiscover(job as never);

    expect(out).toEqual({ runId: jobData.runId, status: 'partial' });
    expect(h.credentials.resolveSecret).toHaveBeenCalledTimes(1);
    expect(h.credentials.resolveSecret).toHaveBeenCalledWith(CRED_ID, expect.objectContaining({ purpose: 'hyperv-discovery', correlationId: jobData.runId }), ['winrm']);
    // The adapter received the secret (in-process) …
    expect(h.adapter.discover).toHaveBeenCalledWith('hv01.lab.local', expect.objectContaining({ username: 'svc-discovery' }));
    // … but neither the job nor its result carries it.
    expect(JSON.stringify(job.data) + JSON.stringify(out)).not.toContain(FAKE_SECRET);
    expect(job.progress).toHaveBeenCalledWith(100);
    expect(metrics.observeQueueJob).toHaveBeenCalledWith('hyperv-discovery', 'completed', expect.any(Number), undefined);
  });

  it('a failed discovery completes the job (failure is on the run) and is counted as failed', async () => {
    const service = { runDiscovery: jest.fn().mockResolvedValue({ status: 'failed', errorType: 'auth' }), enqueueScheduledResync: jest.fn() };
    const metrics = { observeQueueJob: jest.fn() };
    const processor = new HyperVDiscoveryProcessor(service as never, metrics as never);
    await expect(processor.handleDiscover(makeJob({ runId: 'r1', hostId: 'h1' }) as never)).resolves.toEqual({ runId: 'r1', status: 'failed' });
    expect(metrics.observeQueueJob).toHaveBeenCalledWith('hyperv-discovery', 'failed', expect.any(Number), 'auth');
    service.runDiscovery.mockResolvedValueOnce(null);
    await expect(processor.handleDiscover(makeJob({ runId: 'gone', hostId: 'h1' }) as never)).resolves.toEqual({ runId: 'gone', status: null });
  });

  it('passes tenant scope from a scoped job to the worker service', async () => {
    const service = { runDiscovery: jest.fn().mockResolvedValue({ status: 'partial' }), enqueueScheduledResync: jest.fn() };
    const processor = new HyperVDiscoveryProcessor(service as never, { observeQueueJob: jest.fn() } as never);
    await processor.handleDiscover(makeJob({ runId: 'r-scoped', hostId: 'h1', tenantId: 'tenant-a' }) as never);
    expect(service.runDiscovery).toHaveBeenCalledWith('r-scoped', 'tenant-a');
  });

  it('resync-all job delegates to enqueueScheduledResync; stalled hooks fail the running run', async () => {
    const summary = { enqueued: ['r'], skippedAuthFailed: 0, skippedNoCredential: 0, skippedBusy: 0, failed: 0 };
    const service = { runDiscovery: jest.fn(), enqueueScheduledResync: jest.fn().mockResolvedValue(summary), markRunFailedAfterWorkerLoss: jest.fn().mockResolvedValue(undefined) };
    const metrics = { observeQueueJob: jest.fn() };
    const processor = new HyperVDiscoveryProcessor(service as never, metrics as never);
    await expect(processor.handleResync()).resolves.toBe(summary);
    await processor.onFailed(makeJob({ runId: 'r1', hostId: 'h1' }) as never, Object.assign(new Error('db down'), { name: 'QueryFailedError' }));
    expect(service.markRunFailedAfterWorkerLoss).toHaveBeenCalledWith('r1');
    expect(metrics.observeQueueJob).toHaveBeenCalledWith('hyperv-discovery', 'failed', 0, 'QueryFailedError');
    await processor.onFailed(makeJob(undefined) as never, Object.assign(new Error('x'), { name: '' }));
    expect(metrics.observeQueueJob).toHaveBeenLastCalledWith('hyperv-discovery', 'failed', 0, 'unknown');
    await expect(processor.onStalled(makeJob({ runId: 'r1' }) as never)).resolves.toBeUndefined();
    expect(service.markRunFailedAfterWorkerLoss).toHaveBeenCalledWith('r1');
    await expect(processor.onStalled(makeJob(undefined) as never)).resolves.toBeUndefined();
  });
});
