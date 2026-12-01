import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import type { Job, Queue } from 'bull';
import { AuditService, auditActorFromJwt, type AuditJwtLike } from '@pwt-ms/audit';

const QUEUE_NAMES = ['hyperv-discovery', 'physical-discovery'] as const;
export type OperationsQueueName = (typeof QUEUE_NAMES)[number];

export interface FailedJobView {
  id: string;
  name: string;
  attemptsMade: number;
  failedReason: string;
  timestamp: number;
  relatedIds: Record<string, string>;
}

function queueName(value: string): OperationsQueueName {
  if ((QUEUE_NAMES as readonly string[]).includes(value)) return value as OperationsQueueName;
  throw new BadRequestException(`Unsupported queue '${value}'`);
}

function safeRelatedIds(data: unknown): Record<string, string> {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
  return Object.fromEntries(Object.entries(data as Record<string, unknown>)
    .filter(([key, value]) => /Id$/i.test(key) && typeof value === 'string')
    .map(([key, value]) => [key, String(value).slice(0, 128)]));
}

@Injectable()
export class QueueOperationsService {
  constructor(
    @InjectQueue('hyperv-discovery') private readonly hyperv: Queue,
    @InjectQueue('physical-discovery') private readonly physical: Queue,
    private readonly audit: AuditService,
  ) {}

  private queue(name: string): Queue {
    switch (queueName(name)) {
      case 'hyperv-discovery': return this.hyperv;
      case 'physical-discovery': return this.physical;
    }
  }

  async failed(name: string, limit = 50): Promise<FailedJobView[]> {
    const bounded = Number.isFinite(limit) ? Math.min(Math.max(Math.trunc(limit), 1), 200) : 50;
    const jobs = await this.queue(name).getFailed(0, bounded - 1);
    return jobs.map((job: Job) => ({
      id: String(job.id),
      name: job.name,
      attemptsMade: job.attemptsMade,
      failedReason: String(job.failedReason ?? 'unknown').slice(0, 512),
      timestamp: job.timestamp,
      relatedIds: safeRelatedIds(job.data),
    }));
  }

  async retry(name: string, id: string, user: AuditJwtLike, correlationId?: string): Promise<{ id: string; queue: OperationsQueueName; retried: true }> {
    const normalized = queueName(name);
    const job = await this.queue(normalized).getJob(id);
    if (!job) throw new NotFoundException(`Failed job ${id} not found`);
    const failed = await job.isFailed();
    if (!failed) throw new BadRequestException(`Job ${id} is not in the failed state`);
    await job.retry();
    await this.audit.record({
      actor: auditActorFromJwt(user),
      action: 'queue.failed-job.retry',
      target: { type: 'queue-job', id },
      outcome: 'success',
      correlationId,
      details: { queue: normalized, relatedIds: safeRelatedIds(job.data) },
    });
    return { id, queue: normalized, retried: true };
  }
}
