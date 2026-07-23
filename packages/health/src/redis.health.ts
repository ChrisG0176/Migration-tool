import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HealthIndicator, HealthIndicatorResult, HealthCheckError } from '@nestjs/terminus';
import Redis from 'ioredis';

@Injectable()
export class RedisHealthIndicator extends HealthIndicator {
  constructor(private readonly config: ConfigService) {
    super();
  }

  async check(key: string): Promise<HealthIndicatorResult> {
    const url = this.config.get<string>('PWT_MS_REDIS_URL') ?? 'redis://localhost:6379/0';
    const client = new Redis(url, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      connectTimeout: 2000,
      enableOfflineQueue: false,
    });

    try {
      await client.connect();
      const pong = await client.ping();
      const isHealthy = pong === 'PONG';
      const status = this.getStatus(key, isHealthy);
      if (!isHealthy) {
        throw new HealthCheckError('Redis check failed', status);
      }
      return status;
    } catch (err) {
      if (err instanceof HealthCheckError) {
        throw err;
      }
      const message = err instanceof Error ? err.message : 'unknown redis error';
      const status = this.getStatus(key, false, { message });
      throw new HealthCheckError('Redis check failed', status);
    } finally {
      client.disconnect();
    }
  }
}
