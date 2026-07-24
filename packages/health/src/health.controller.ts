import { Controller, Get, Inject } from '@nestjs/common';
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
import { RedisHealthIndicator } from './redis.health';
import { HEALTH_MODULE_OPTIONS, HealthModuleOptions } from './health.options';

// Flags a runaway leak, not routine GC pressure - these are deliberately
// generous relative to the 512MB/1G container memory limits in
// docker-compose.prod.yml (x-resources-api / x-resources-heavy).
const HEAP_THRESHOLD_BYTES = 300 * 1024 * 1024;
const RSS_THRESHOLD_BYTES = 500 * 1024 * 1024;
const DISK_THRESHOLD_PERCENT = 0.9;
const DB_PING_TIMEOUT_MS = 3000;

@ApiTags('health')
@Controller()
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly db: TypeOrmHealthIndicator,
    private readonly memory: MemoryHealthIndicator,
    private readonly disk: DiskHealthIndicator,
    private readonly redis: RedisHealthIndicator,
    @Inject(HEALTH_MODULE_OPTIONS) private readonly options: HealthModuleOptions,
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
    return this.health.check(checks);
  }
}
