import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import type { Queue } from 'bull';
import { PHYSICAL_DISCOVERY_QUEUE, PHYSICAL_JOB_RESYNC_ALL, PHYSICAL_RESYNC_CRON_ENV } from './standalone-inventory.constants';

export const PHYSICAL_RESYNC_REPEAT_JOB_ID = 'physical-resync-all';

/**
 * Scheduled physical re-sync (IMPLEMENTATION_PLAN §4b). When `PWT_MS_PHYSICAL_RESYNC_CRON` is set,
 * a repeatable `resync-all` job is registered on the `physical-discovery` queue; the worker then
 * enqueues a `scheduled` discovery for every discoverable server except `auth-failed` (lockout) and
 * `host-key-mismatch` (ADR-013) ones. Unset/empty = off: a previously registered repeatable job is
 * removed on the next start. Redis errors are logged, never fatal at boot.
 */
@Injectable()
export class PhysicalResyncScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(PhysicalResyncScheduler.name);

  constructor(@InjectQueue(PHYSICAL_DISCOVERY_QUEUE) private readonly queue: Queue) {}

  onApplicationBootstrap(): void {
    // Not awaited: a slow or absent Redis must not block the HTTP server from starting.
    void this.configure().catch((err: Error) => this.logger.error(`Scheduled physical re-sync not configured: ${err?.message ?? err}`));
  }

  /** Reconciles the repeatable job with the env var. Returns the active cron, or null when off. */
  async configure(env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
    const cron = (env[PHYSICAL_RESYNC_CRON_ENV] ?? '').trim() || null;
    const existing = (await this.queue.getRepeatableJobs()).filter((j) => j.name === PHYSICAL_JOB_RESYNC_ALL);
    for (const j of existing) {
      if (j.cron !== cron) await this.queue.removeRepeatableByKey(j.key);
    }
    if (!cron) {
      this.logger.log(`Scheduled physical re-sync is off (${PHYSICAL_RESYNC_CRON_ENV} not set)`);
      return null;
    }
    if (!existing.some((j) => j.cron === cron)) {
      await this.queue.add(PHYSICAL_JOB_RESYNC_ALL, {}, {
        repeat: { cron },
        jobId: PHYSICAL_RESYNC_REPEAT_JOB_ID,
        attempts: 1,
        removeOnComplete: { age: 24 * 3600, count: 100 },
        removeOnFail: { age: 7 * 24 * 3600 },
      });
    }
    this.logger.log(`Scheduled physical re-sync active: '${cron}'`);
    return cron;
  }
}
