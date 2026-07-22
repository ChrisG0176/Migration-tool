import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ThrottlerModule, ThrottlerGuard, ThrottlerStorage } from '@nestjs/throttler';
import { APP_GUARD } from '@nestjs/core';
import { RedisThrottlerStorage } from './redis-throttler.storage';

@Module({
  imports: [
    ConfigModule,
    ThrottlerModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (cfg: ConfigService) => ([
        {
          name: 'global',
          ttl: cfg.get<number>('PWT_MS_THROTTLE_TTL') ?? 60000,
          limit: cfg.get<number>('PWT_MS_THROTTLE_LIMIT') ?? 200,
          blockDuration: cfg.get<number>('PWT_MS_THROTTLE_BLOCK_DURATION') ?? 0,
        },
        {
          name: 'auth',
          ttl: 60000,
          limit: cfg.get<number>('PWT_MS_THROTTLE_AUTH_LIMIT') ?? 10,
          blockDuration: 300,
        },
      ]),
    }),
  ],
  providers: [
    RedisThrottlerStorage,
    { provide: ThrottlerStorage, useClass: RedisThrottlerStorage },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
  ],
  exports: [ThrottlerModule, RedisThrottlerStorage],
})
export class NfThrottlerModule {}
