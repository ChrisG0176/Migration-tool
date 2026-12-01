import { Injectable } from '@nestjs/common';
import { HealthIndicator, HealthIndicatorResult, HealthCheckError } from '@nestjs/terminus';

export type QueueCounts = Record<string, number>;
export type QueueCountsReader = () => Promise<QueueCounts>;

/** Registry for Bull queue readers owned by the consuming service. */
@Injectable()
export class QueueHealthRegistry extends HealthIndicator {
  private readonly readers = new Map<string, QueueCountsReader>();

  register(name: string, reader: QueueCountsReader): void {
    const normalized = name.trim();
    if (!normalized) throw new Error('Queue health name must not be empty');
    this.readers.set(normalized, reader);
  }

  hasReaders(): boolean {
    return this.readers.size > 0;
  }

  async check(key = 'queues'): Promise<HealthIndicatorResult> {
    const counts: Record<string, QueueCounts> = {};
    try {
      for (const [name, reader] of this.readers) counts[name] = await reader();
      return this.getStatus(key, true, { queues: counts });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      throw new HealthCheckError('Queue health check failed', this.getStatus(key, false, {
        queues: counts,
        error: message.slice(0, 256),
      }));
    }
  }
}
