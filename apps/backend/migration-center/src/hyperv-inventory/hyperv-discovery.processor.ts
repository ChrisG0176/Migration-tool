import { Processor, Process, OnQueueFailed, OnQueueStalled } from '@nestjs/bull';
import { Logger, type OnModuleInit } from '@nestjs/common';
import type { Job } from 'bull';
import { MetricsService } from '@pwt-ms/metrics';
import { HyperVInventoryService, type ResyncSummary } from './hyperv-inventory.service';
import {
  HYPERV_DISCOVERY_QUEUE, HYPERV_JOB_DISCOVER_HOST, HYPERV_JOB_RESYNC_ALL, type HyperVDiscoveryJobData,
} from './hyperv-inventory.constants';

/**
 * Discovery worker. Job data contains run/host IDs and an optional tenant scope; the service loads
 * the host and its credentialId from the DB and resolves the secret in-process.
 * Discovery failures are recorded on the run (the job still completes); only infrastructure
 * errors (DB down) fail the job.
 */
@Processor(HYPERV_DISCOVERY_QUEUE)
export class HyperVDiscoveryProcessor implements OnModuleInit {
  private readonly logger = new Logger(HyperVDiscoveryProcessor.name);

  constructor(
    private readonly inventoryService: HyperVInventoryService,
    private readonly metrics: MetricsService,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      const recovered = await this.inventoryService.recoverStaleRuns();
      if (recovered > 0) this.logger.warn(`Recovered ${recovered} stale Hyper-V discovery run(s) after worker startup`);
    } catch (error) {
      this.logger.error(`Could not recover stale Hyper-V discovery runs: ${(error as Error)?.name ?? 'error'}`);
    }
  }

  @Process(HYPERV_JOB_DISCOVER_HOST)
  async handleDiscover(job: Job<HyperVDiscoveryJobData>): Promise<{ runId: string; status: string | null }> {
    const startedAt = Date.now();
    const { runId, tenantId } = job.data ?? ({} as HyperVDiscoveryJobData);
    this.logger.log(`Processing Hyper-V discovery job ${job.id} run=${runId}`);
    await job.progress(10);
    const run = tenantId
      ? await this.inventoryService.runDiscovery(runId, tenantId)
      : await this.inventoryService.runDiscovery(runId);
    await job.progress(100);
    this.metrics.observeQueueJob(HYPERV_DISCOVERY_QUEUE, run?.status === 'failed' ? 'failed' : 'completed', (Date.now() - startedAt) / 1000, run?.errorType ?? undefined);
    return { runId, status: run?.status ?? null };
  }

  @Process(HYPERV_JOB_RESYNC_ALL)
  async handleResync(): Promise<ResyncSummary> {
    return this.inventoryService.enqueueScheduledResync();
  }

  @OnQueueFailed()
  async onFailed(job: Job<Partial<HyperVDiscoveryJobData>>, error: Error): Promise<void> {
    this.logger.error(`Hyper-V job ${job.id} (${job.name}) failed run=${job.data?.runId ?? '-'}: ${error.name}`);
    if (job.data?.runId && typeof (this.inventoryService as { markRunFailedAfterWorkerLoss?: unknown }).markRunFailedAfterWorkerLoss === 'function') {
      if (job.data.tenantId) await this.inventoryService.markRunFailedAfterWorkerLoss(job.data.runId, job.data.tenantId);
      else await this.inventoryService.markRunFailedAfterWorkerLoss(job.data.runId);
    }
    this.metrics.observeQueueJob(HYPERV_DISCOVERY_QUEUE, 'failed', 0, error.name || 'unknown');
  }

  @OnQueueStalled()
  async onStalled(job: Job<Partial<HyperVDiscoveryJobData>>): Promise<void> {
    this.logger.warn(`Hyper-V job ${job.id} (${job.name}) run=${job.data?.runId ?? '-'} stalled and will be retried by Bull`);
    if (job.data?.runId && typeof (this.inventoryService as { markRunFailedAfterWorkerLoss?: unknown }).markRunFailedAfterWorkerLoss === 'function') {
      if (job.data.tenantId) await this.inventoryService.markRunFailedAfterWorkerLoss(job.data.runId, job.data.tenantId);
      else await this.inventoryService.markRunFailedAfterWorkerLoss(job.data.runId);
    }
  }
}
