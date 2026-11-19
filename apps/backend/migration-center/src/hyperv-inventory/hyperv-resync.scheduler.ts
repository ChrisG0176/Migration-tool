import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import type { Queue } from 'bull';
import { HYPERV_DISCOVERY_QUEUE, HYPERV_JOB_RESYNC_ALL, RESYNC_CRON_ENV } from './hyperv-inventory.constants';

export const RESYNC_REPEAT_JOB_ID = 'hyperv-resync-all';

/**
 * Scheduled Hyper-V re-sync (IMPLEMENTATION_PLAN §4a). When `PWT_MS_HYPERV_RESYNC_CRON` is set,
 * a repeatable `resync-all` job is registered on the discovery queue; the worker then enqueues a
 * `scheduled` discovery for every host whose connectionStatus is not `auth-failed`.
 * Unset/empty = off: any previously registered repeatable job is removed, so turning the
 * variable off takes effect on the next start. Redis errors are logged, never fatal at boot.
 */
@Injectable()
export class HyperVResyncScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(HyperVResyncScheduler.name);

  constructor(@InjectQueue(HYPERV_DISCOVERY_QUEUE) private readonly queue: Queue) {}

  onApplicationBootstrap(): void {
    // Not awaited: a slow or absent Redis must not block the HTTP server from starting.
    void this.configure().catch((err: Error) => this.logger.error(`Scheduled re-sync not configured: ${err?.message ?? err}`));
  }

  /** Reconciles the repeatable job with the env var. Returns the active cron, or null when off. */
  async configure(env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
    const cron = (env[RESYNC_CRON_ENV] ?? '').trim() || null;
    const existing = (await this.queue.getRepeatableJobs()).filter((j) => j.name === HYPERV_JOB_RESYNC_ALL);
    for (const j of existing) {
      if (j.cron !== cron) await this.queue.removeRepeatableByKey(j.key);
    }
    if (!cron) {
      this.logger.log(`Scheduled Hyper-V re-sync is off (${RESYNC_CRON_ENV} not set)`);
      return null;
    }
    if (!existing.some((j) => j.cron === cron)) {
      await this.queue.add(HYPERV_JOB_RESYNC_ALL, {}, {
        repeat: { cron },
        jobId: RESYNC_REPEAT_JOB_ID,
        attempts: 1,
        removeOnComplete: { age: 24 * 3600, count: 100 },
        removeOnFail: { age: 7 * 24 * 3600 },
      });
    }
    this.logger.log(`Scheduled Hyper-V re-sync active: '${cron}'`);
    return cron;
  }
}
