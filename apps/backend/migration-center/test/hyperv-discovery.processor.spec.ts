// packages/logger pulls uuid (incomplete local install); only the DI token is needed here (via @pwt-ms/audit).
jest.mock('@pwt-ms/logger', () => ({ NfLoggerService: class NfLoggerService {} }));
jest.mock('@pwt-ms/discovery-adapters', () => ({
  HyperVAdapter: jest.fn(() => ({ inventory: jest.fn() })),
}));

import { Test, TestingModule } from '@nestjs/testing';
import { MetricsService } from '@pwt-ms/metrics';
import { HyperVDiscoveryProcessor } from '../src/hyperv-inventory/hyperv-discovery.processor';
import { HyperVInventoryService } from '../src/hyperv-inventory/hyperv-inventory.service';

const makeInventoryService = () => ({
  discoverAndPersist: jest.fn(),
});

const makeMetrics = () => ({
  observeQueueJob: jest.fn(),
});

const makeJob = (id: string, data: unknown) => ({
  id,
  data,
  progress: jest.fn().mockResolvedValue(undefined),
});

describe('HyperVDiscoveryProcessor', () => {
  let processor: HyperVDiscoveryProcessor;
  let inventoryService: ReturnType<typeof makeInventoryService>;
  let metrics: ReturnType<typeof makeMetrics>;

  beforeEach(async () => {
    inventoryService = makeInventoryService();
    metrics = makeMetrics();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        HyperVDiscoveryProcessor,
        { provide: HyperVInventoryService, useValue: inventoryService },
        { provide: MetricsService, useValue: metrics },
      ],
    }).compile();
    processor = module.get<HyperVDiscoveryProcessor>(HyperVDiscoveryProcessor);
    jest.clearAllMocks();
  });

  it('should be defined', () => expect(processor).toBeDefined());

  describe('handleDiscover()', () => {
    it('persists discovery results and reports progress to completion', async () => {
      inventoryService.discoverAndPersist.mockResolvedValue({
        host: { id: 'host-1', hostname: 'hv-01' },
        vmsCount: 3,
        clustersCount: 1,
      });
      const job = makeJob('job-1', { host: 'hv-01', migrationProjectId: 'proj-1' });

      const result = await processor.handleDiscover(job as any);

      expect(result).toEqual({ host: { id: 'host-1', hostname: 'hv-01' }, vmsCount: 3, clustersCount: 1 });
      expect(job.progress).toHaveBeenCalledWith(10);
      expect(job.progress).toHaveBeenCalledWith(100);
    });

    it('records a completed metric on success', async () => {
      inventoryService.discoverAndPersist.mockResolvedValue({
        host: { id: 'host-1', hostname: 'hv-01' },
        vmsCount: 0,
        clustersCount: 0,
      });
      const job = makeJob('job-2', { host: 'hv-01', migrationProjectId: 'proj-1' });

      await processor.handleDiscover(job as any);

      expect(metrics.observeQueueJob).toHaveBeenCalledWith('hyperv-discovery', 'completed', expect.any(Number));
    });

    it('propagates discovery failures without swallowing them', async () => {
      inventoryService.discoverAndPersist.mockRejectedValue(new Error('WinRM unreachable'));
      const job = makeJob('job-3', { host: 'hv-02', migrationProjectId: 'proj-1' });

      await expect(processor.handleDiscover(job as any)).rejects.toThrow('WinRM unreachable');
    });
  });

  describe('onFailed()', () => {
    it('logs and records a failed metric', () => {
      const job = makeJob('job-4', { host: 'hv-03' });
      expect(() => processor.onFailed(job as any, new Error('timeout'))).not.toThrow();
      expect(metrics.observeQueueJob).toHaveBeenCalledWith('hyperv-discovery', 'failed', 0, 'Error');
    });
  });

  describe('onStalled()', () => {
    it('logs without throwing', () => {
      const job = makeJob('job-5', { host: 'hv-04' });
      expect(() => processor.onStalled(job as any)).not.toThrow();
    });
  });
});
