import { Processor, Process, OnQueueFailed, OnQueueStalled } from '@nestjs/bull';
import { Logger, type OnModuleInit } from '@nestjs/common';
import type { Job } from 'bull';
import { MetricsService } from '@pwt-ms/metrics';
import { StandaloneInventoryService, type PhysicalResyncSummary } from './standalone-inventory.service';
import {
  PHYSICAL_DISCOVERY_QUEUE, PHYSICAL_JOB_DISCOVER_SERVER, PHYSICAL_JOB_RESYNC_ALL, type PhysicalDiscoveryJobData,
} from './standalone-inventory.constants';

/**
 * Physical discovery worker. Job data contains run/server IDs and an optional tenant scope; the
 * service loads the server and its credentialId from the DB and resolves the secret in-process.
 * Discovery failures are recorded on the run (the job still completes); only infrastructure
 * errors (DB down) fail the job.
 */
@Processor(PHYSICAL_DISCOVERY_QUEUE)
export class PhysicalDiscoveryProcessor implements OnModuleInit {
  private readonly logger = new Logger(PhysicalDiscoveryProcessor.name);

  constructor(
    private readonly inventoryService: StandaloneInventoryService,
    private readonly metrics: MetricsService,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      const recovered = await this.inventoryService.recoverStaleRuns();
      if (recovered > 0) this.logger.warn(`Recovered ${recovered} stale physical discovery run(s) after worker startup`);
    } catch (error) {
      this.logger.error(`Could not recover stale physical discovery runs: ${(error as Error)?.name ?? 'error'}`);
    }
  }

  @Process(PHYSICAL_JOB_DISCOVER_SERVER)
  async handleDiscover(job: Job<PhysicalDiscoveryJobData>): Promise<{ runId: string; status: string | null }> {
    const startedAt = Date.now();
    const { runId, tenantId } = job.data ?? ({} as PhysicalDiscoveryJobData);
    this.logger.log(`Processing physical discovery job ${job.id} run=${runId}`);
    await job.progress(10);
    const run = tenantId
      ? await this.inventoryService.runDiscovery(runId, tenantId)
      : await this.inventoryService.runDiscovery(runId);
    await job.progress(100);
    this.metrics.observeQueueJob(PHYSICAL_DISCOVERY_QUEUE, run?.status === 'failed' ? 'failed' : 'completed', (Date.now() - startedAt) / 1000, run?.errorType ?? undefined);
    return { runId, status: run?.status ?? null };
  }

  @Process(PHYSICAL_JOB_RESYNC_ALL)
  async handleResync(): Promise<PhysicalResyncSummary> {
    return this.inventoryService.enqueueScheduledResync();
  }

  @OnQueueFailed()
  async onFailed(job: Job<Partial<PhysicalDiscoveryJobData>>, error: Error): Promise<void> {
    this.logger.error(`Physical job ${job.id} (${job.name}) failed run=${job.data?.runId ?? '-'}: ${error.name}`);
    if (job.data?.runId && typeof (this.inventoryService as { markRunFailedAfterWorkerLoss?: unknown }).markRunFailedAfterWorkerLoss === 'function') {
      if (job.data.tenantId) await this.inventoryService.markRunFailedAfterWorkerLoss(job.data.runId, job.data.tenantId);
      else await this.inventoryService.markRunFailedAfterWorkerLoss(job.data.runId);
    }
    this.metrics.observeQueueJob(PHYSICAL_DISCOVERY_QUEUE, 'failed', 0, error.name || 'unknown');
  }

  @OnQueueStalled()
  async onStalled(job: Job<Partial<PhysicalDiscoveryJobData>>): Promise<void> {
    this.logger.warn(`Physical job ${job.id} (${job.name}) run=${job.data?.runId ?? '-'} stalled and will be retried by Bull`);
    if (job.data?.runId && typeof (this.inventoryService as { markRunFailedAfterWorkerLoss?: unknown }).markRunFailedAfterWorkerLoss === 'function') {
      if (job.data.tenantId) await this.inventoryService.markRunFailedAfterWorkerLoss(job.data.runId, job.data.tenantId);
      else await this.inventoryService.markRunFailedAfterWorkerLoss(job.data.runId);
    }
  }
}
