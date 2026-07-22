import { Processor, Process, OnQueueFailed } from '@nestjs/bull';
import { Logger } from '@nestjs/common';
import { Job } from 'bull';
import { HyperVInventoryService } from './hyperv-inventory.service';
import { DiscoverHyperVDto } from './dto/discover-hyperv.dto';

@Processor('hyperv-discovery')
export class HyperVDiscoveryProcessor {
  private readonly logger = new Logger(HyperVDiscoveryProcessor.name);

  constructor(private readonly inventoryService: HyperVInventoryService) {}

  @Process('discover-host')
  async handleDiscover(job: Job<DiscoverHyperVDto>): Promise<{
    host: { id: string; hostname: string };
    vmsCount: number;
    clustersCount: number;
  }> {
    this.logger.log(`Processing Hyper-V discovery job ${job.id} host=${job.data.host}`);
    await job.progress(10);

    const result = await this.inventoryService.discoverAndPersist(job.data);

    await job.progress(100);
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
  }
}
