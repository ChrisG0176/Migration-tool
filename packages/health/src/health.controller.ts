import { Controller, Get, Inject, Optional } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  HealthCheckService,
  HealthCheck,
  HealthIndicatorFunction,
  TypeOrmHealthIndicator,
  MemoryHealthIndicator,
  DiskHealthIndicator,
} from '@nestjs/terminus';
import { Public } from '@pwt-ms/auth-guard';
import { SkipThrottle } from '@nestjs/throttler';
import { RedisHealthIndicator } from './redis.health';
import { HEALTH_MODULE_OPTIONS, HealthModuleOptions } from './health.options';
import { QueueHealthRegistry } from './queue.health';

// Flags a runaway leak, not routine GC pressure - these are deliberately
// generous relative to the 512MB/1G container memory limits in
// docker-compose.prod.yml (x-resources-api / x-resources-heavy).
const HEAP_THRESHOLD_BYTES = 300 * 1024 * 1024;
const RSS_THRESHOLD_BYTES = 500 * 1024 * 1024;
const DISK_THRESHOLD_PERCENT = 0.9;
const DB_PING_TIMEOUT_MS = 3000;

@ApiTags('health')
@Controller()
// The global ThrottlerGuard (see @pwt-ms/throttler) applies every registered
// named throttler tier - including "auth" (limit: 10/60s, meant for actual
// login/token endpoints) - to every route by default; nothing scopes "auth"
// to auth-specific paths. That meant Docker's own healthcheck (every 30s)
// and Prometheus's /metrics scraping could exceed 10 requests/60s on their
// own and get blocked with 429 for 5 minutes (blockDuration: 300) - a
// service would then fail its own liveness/readiness checks under
// completely normal operation. Confirmed live: this was invisible until a
// separate fix (redis-env wiring) made the throttler's Redis connection
// actually succeed - previously it silently failed open in most services.
// Bare @SkipThrottle() only skips a tier literally named "default" - it
// must name each configured tier ("global", "auth" - see throttler.module.ts)
// explicitly, or it's a silent no-op that skips nothing.
@SkipThrottle({ global: true, auth: true })
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly db: TypeOrmHealthIndicator,
    private readonly memory: MemoryHealthIndicator,
    private readonly disk: DiskHealthIndicator,
    private readonly redis: RedisHealthIndicator,
    @Inject(HEALTH_MODULE_OPTIONS) private readonly options: HealthModuleOptions,
    @Optional() private readonly queues?: QueueHealthRegistry,
  ) {}

  // Liveness: is this process itself in good shape? Deliberately does not
  // check external dependencies - a transient Postgres/Redis outage should
  // mark the instance not-ready, not "dead" (which would otherwise cause an
  // orchestrator to restart a perfectly healthy process for a downstream
  // outage it can't fix by restarting).
  @Get('health')
  @Public()
  @HealthCheck()
  @ApiOperation({ summary: 'Liveness probe: process memory and disk only' })
  liveness() {
    return this.health.check([
      () => this.memory.checkHeap('memory_heap', HEAP_THRESHOLD_BYTES),
      () => this.memory.checkRSS('memory_rss', RSS_THRESHOLD_BYTES),
      () => this.disk.checkStorage('disk', { path: '/', thresholdPercent: DISK_THRESHOLD_PERCENT }),
    ]);
  }

  // Readiness: can this instance actually serve requests right now?
  @Get('readiness')
  @Public()
  @HealthCheck()
  @ApiOperation({ summary: 'Readiness probe: database and redis connectivity' })
  readiness() {
    const checks: HealthIndicatorFunction[] = [() => this.redis.check('redis')];
    if (this.options.database !== false) {
      checks.unshift(() => this.db.pingCheck('database', { timeout: DB_PING_TIMEOUT_MS }));
    }
    if (this.queues?.hasReaders()) checks.push(() => this.queues!.check('queues'));
    return this.health.check(checks);
  }
}
