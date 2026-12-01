import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import type { Queue } from 'bull';
import { QueueHealthRegistry } from '@pwt-ms/health';
import { HYPERV_DISCOVERY_QUEUE } from './hyperv-inventory/hyperv-inventory.constants';
import { PHYSICAL_DISCOVERY_QUEUE } from './standalone-inventory/standalone-inventory.constants';

/** Registers the Hyper-V worker queue with the shared readiness probe. */
@Injectable()
export class HyperVQueueHealthRegistration implements OnModuleInit {
  constructor(
    @InjectQueue(HYPERV_DISCOVERY_QUEUE) private readonly hyperv: Queue,
    private readonly health: QueueHealthRegistry,
  ) {}

  onModuleInit(): void {
    this.health.register(HYPERV_DISCOVERY_QUEUE, async () => ({ ...await this.hyperv.getJobCounts() }));
  }
}

/** Registers the physical-discovery worker queue with the shared readiness probe. */
@Injectable()
export class PhysicalQueueHealthRegistration implements OnModuleInit {
  constructor(
    @InjectQueue(PHYSICAL_DISCOVERY_QUEUE) private readonly physical: Queue,
    private readonly health: QueueHealthRegistry,
  ) {}

  onModuleInit(): void {
    this.health.register(PHYSICAL_DISCOVERY_QUEUE, async () => ({ ...await this.physical.getJobCounts() }));
  }
}
