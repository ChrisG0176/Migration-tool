import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ThrottlerStorage } from '@nestjs/throttler';
import Redis from 'ioredis';

@Injectable()
export class RedisThrottlerStorage implements ThrottlerStorage, OnModuleInit, OnModuleDestroy {
  private client!: Redis;

  constructor(private readonly config: ConfigService) {}

  onModuleInit(): void {
    const url = this.config.get<string>('PWT_MS_REDIS_URL') ?? 'redis://localhost:6379/0';
    this.client = new Redis(url, { maxRetriesPerRequest: 3, enableOfflineQueue: false });
    this.client.on('error', (err) => console.error('[RedisThrottler] error:', err.message));
  }

  async onModuleDestroy(): Promise<void> {
    await this.client.quit();
  }

  async increment(key: string, ttl: number, limit: number, blockDuration: number, throttlerName: string): Promise<{ totalHits: number; timeToExpire: number; isBlocked: boolean; timeToBlockExpire: number }> {
    const redisKey = `throttle:${throttlerName}:${key}`;
    const now = Date.now();
    const windowMs = ttl;

    const pipeline = this.client.pipeline();
    pipeline.zremrangebyscore(redisKey, 0, now - windowMs);
    pipeline.zadd(redisKey, now, `${now}-${Math.random()}`);
    pipeline.zcard(redisKey);
    pipeline.pexpire(redisKey, windowMs + 1000);
    const results = await pipeline.exec();

    const count = results?.[2]?.[1] as number ?? 0;
    const isBlocked = count > limit;

    let timeToExpire = 0;
    if (isBlocked && blockDuration > 0) {
      const blockKey = `throttle:block:${throttlerName}:${key}`;
      const existing = await this.client.get(blockKey);
      if (!existing) {
        await this.client.set(blockKey, '1', 'PX', blockDuration * 1000);
      }
      timeToExpire = blockDuration;
    } else {
      timeToExpire = Math.ceil(windowMs / 1000);
    }

    return {
      totalHits: count,
      timeToExpire,
      isBlocked,
      timeToBlockExpire: isBlocked ? timeToExpire : 0,
    };
  }
}
