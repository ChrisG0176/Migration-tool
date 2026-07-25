import { Processor, Process, OnQueueFailed, OnQueueStalled } from '@nestjs/bull';
import { Logger } from '@nestjs/common';
import { Job } from 'bull';
import { MetricsService } from '@pwt-ms/metrics';
import { HyperVInventoryService } from './hyperv-inventory.service';
import { DiscoverHyperVDto } from './dto/discover-hyperv.dto';

@Processor('hyperv-discovery')
export class HyperVDiscoveryProcessor {
  private readonly logger = new Logger(HyperVDiscoveryProcessor.name);

  constructor(
    private readonly inventoryService: HyperVInventoryService,
    private readonly metrics: MetricsService,
  ) {}

  @Process('discover-host')
  async handleDiscover(job: Job<DiscoverHyperVDto>): Promise<{
    host: { id: string; hostname: string };
    vmsCount: number;
    clustersCount: number;
  }> {
    const startedAt = Date.now();
    this.logger.log(`Processing Hyper-V discovery job ${job.id} host=${job.data.host}`);
    await job.progress(10);

    const result = await this.inventoryService.discoverAndPersist(job.data);

    await job.progress(100);
    this.metrics.observeQueueJob('hyperv-discovery', 'completed', (Date.now() - startedAt) / 1000);
    return {
      host: { id: result.host.id, hostname: result.host.hostname },
      vmsCount: result.vmsCount,
      clustersCount: result.clustersCount,
    };
  }

  @OnQueueFailed()
  onFailed(job: Job<DiscoverHyperVDto>, error: Error): void {
    this.logger.error(
      `Hyper-V discovery job ${job.id} failed for host ${job.data?.host}: ${error.message}`,
    );
    this.metrics.observeQueueJob('hyperv-discovery', 'failed', 0, error.name || 'unknown');
  }

  @OnQueueStalled()
  onStalled(job: Job<DiscoverHyperVDto>): void {
    this.logger.warn(
      `Hyper-V discovery job ${job.id} for host ${job.data?.host} stalled and will be retried by Bull`,
    );
  }
}
