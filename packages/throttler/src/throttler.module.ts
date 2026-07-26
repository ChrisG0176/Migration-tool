import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ThrottlerModule, ThrottlerGuard, ThrottlerStorage } from '@nestjs/throttler';
import { APP_GUARD } from '@nestjs/core';
import { RedisThrottlerStorage } from './redis-throttler.storage';

@Module({
  imports: [
    ConfigModule,
    // A second named tier ("auth": 10 req/60s, 300s block) used to be
    // registered here unconditionally. @nestjs/throttler applies every
    // registered named tier to every route by default unless a route opts
    // out with @SkipThrottle() - and nothing in this codebase ever opted
    // in to "auth" via @Throttle() (grepped: zero matches). Actual login/
    // token issuance is handled entirely by Keycloak, external to every
    // service here, so there was never a real endpoint for "auth" to
    // protect. Its only observed effect was to make it the binding,
    // 10-req/minute limit for ALL traffic reaching ANY endpoint on ANY
    // service - including requests already proxied through the gateway,
    // which enforces its own copy of the same limit independently.
    // Reproduced live: a handful of ordinary sequential requests through
    // the gateway to real business endpoints (not just health/metrics)
    // returned 429 within seconds. Removed; "global" (200 req/60s,
    // configurable via PWT_MS_THROTTLE_LIMIT) remains as the only tier. If
    // a real login-type endpoint is ever added directly to a service, it
    // should register its own scoped @Throttle() limit rather than a
    // second unconditional global tier.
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
