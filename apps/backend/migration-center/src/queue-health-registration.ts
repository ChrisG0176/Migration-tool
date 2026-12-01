import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import type { Queue } from 'bull';
import { QueueHealthRegistry } from '@pwt-ms/health';
import { MetricsService } from '@pwt-ms/metrics';
import { HYPERV_DISCOVERY_QUEUE } from './hyperv-inventory/hyperv-inventory.constants';
import { PHYSICAL_DISCOVERY_QUEUE } from './standalone-inventory/standalone-inventory.constants';

/** Registers the Hyper-V worker queue with the shared readiness probe. */
@Injectable()
export class HyperVQueueHealthRegistration implements OnModuleInit, OnModuleDestroy {
  private refreshTimer?: NodeJS.Timeout;

  constructor(
    @InjectQueue(HYPERV_DISCOVERY_QUEUE) private readonly hyperv: Queue,
    private readonly health: QueueHealthRegistry,
    private readonly metrics: MetricsService,
  ) {}

  onModuleInit(): void {
    this.health.register(HYPERV_DISCOVERY_QUEUE, () => this.readCounts());
    this.refreshTimer = setInterval(() => { void this.readCounts().catch(() => undefined); }, 15_000);
    this.refreshTimer.unref();
  }

  onModuleDestroy(): void {
    if (this.refreshTimer) clearInterval(this.refreshTimer);
  }

  private async readCounts(): Promise<Record<string, number>> {
    const counts = { ...await this.hyperv.getJobCounts() };
    this.metrics.observeQueueCounts(HYPERV_DISCOVERY_QUEUE, counts);
    return counts;
  }
}

/** Registers the physical-discovery worker queue with the shared readiness probe. */
@Injectable()
export class PhysicalQueueHealthRegistration implements OnModuleInit, OnModuleDestroy {
  private refreshTimer?: NodeJS.Timeout;

  constructor(
    @InjectQueue(PHYSICAL_DISCOVERY_QUEUE) private readonly physical: Queue,
    private readonly health: QueueHealthRegistry,
    private readonly metrics: MetricsService,
  ) {}

  onModuleInit(): void {
    this.health.register(PHYSICAL_DISCOVERY_QUEUE, () => this.readCounts());
    this.refreshTimer = setInterval(() => { void this.readCounts().catch(() => undefined); }, 15_000);
    this.refreshTimer.unref();
  }

  onModuleDestroy(): void {
    if (this.refreshTimer) clearInterval(this.refreshTimer);
  }

  private async readCounts(): Promise<Record<string, number>> {
    const counts = { ...await this.physical.getJobCounts() };
    this.metrics.observeQueueCounts(PHYSICAL_DISCOVERY_QUEUE, counts);
    return counts;
  }
}
