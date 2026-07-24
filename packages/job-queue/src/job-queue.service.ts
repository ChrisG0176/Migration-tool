import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

interface JobData {
  id: string;
  name: string;
  data: Record<string, unknown>;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  createdAt: Date;
  startedAt?: Date;
  completedAt?: Date;
  error?: string;
}

@Injectable()
export class JobQueueService implements OnModuleInit, OnModuleDestroy {
  private readonly redis: Redis;
  private readonly jobPrefix = 'job:';

  constructor(private readonly configService: ConfigService) {
    this.redis = new Redis({
      host: this.configService.get<string>('PWT_MS_REDIS_HOST') ?? 'localhost',
      port: this.configService.get<number>('PWT_MS_REDIS_PORT') ?? 6379,
      password: this.configService.get<string>('PWT_MS_REDIS_PASSWORD') || undefined,
      db: 2,
    });
  }

  async onModuleInit(): Promise<void> {
    await this.redis.connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.redis.quit();
  }

  async addJob<T = unknown>(
    name: string,
    data: T,
    options?: {
      delay?: number;
    },
  ): Promise<string> {
    const jobId = `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    const job: JobData = {
      id: jobId,
      name,
      data: data as Record<string, unknown>,
      status: 'pending',
      createdAt: new Date(),
    };

    await this.redis.hset(`${this.jobPrefix}${jobId}`, job as unknown as Record<string, unknown>);
    
    if (options?.delay) {
      await this.redis.zadd('job:scheduled', Date.now() + options.delay, jobId);
    } else {
      await this.redis.lpush('job:queue', jobId);
    }

    return jobId;
  }

  async getJob(jobId: string): Promise<JobData | null> {
    const jobData = await this.redis.hgetall(`${this.jobPrefix}${jobId}`);
    if (!jobData || Object.keys(jobData).length === 0) {
      return null;
    }
    return jobData as unknown as JobData;
  }

  async removeJob(jobId: string): Promise<boolean> {
    const job = await this.getJob(jobId);
    if (!job) return false;
    await this.redis.del(`${this.jobPrefix}${jobId}`);
    await this.redis.lrem('job:queue', 0, jobId);
    await this.redis.zrem('job:scheduled', jobId);
    return true;
  }

  async getNextJob(): Promise<JobData | null> {
    const jobId = await this.redis.rpop('job:queue');
    if (!jobId) {
      const scheduledJobs = await this.redis.zrangebyscore('job:scheduled', 0, Date.now());
      if (scheduledJobs.length > 0) {
        const scheduledId = scheduledJobs[0];
        await this.redis.zrem('job:scheduled', scheduledId);
        return this.getJob(scheduledId);
      }
      return null;
    }
    return this.getJob(jobId);
  }

  async updateJobStatus(jobId: string, status: JobData['status'], error?: string): Promise<void> {
    const updates: Record<string, unknown> = { status };
    if (status === 'processing') {
      updates.startedAt = new Date();
    } else if (status === 'completed' || status === 'failed') {
      updates.completedAt = new Date();
    }
    if (error) {
      updates.error = error;
    }
    await this.redis.hset(`${this.jobPrefix}${jobId}`, updates);
  }
}
