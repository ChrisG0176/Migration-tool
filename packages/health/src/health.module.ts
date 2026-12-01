import { DynamicModule, Global, Module } from '@nestjs/common';
import { TerminusModule } from '@nestjs/terminus';
import { HealthController } from './health.controller';
import { RedisHealthIndicator } from './redis.health';
import { HEALTH_MODULE_OPTIONS, HealthModuleOptions } from './health.options';
import { QueueHealthRegistry } from './queue.health';

const DEFAULT_OPTIONS: HealthModuleOptions = { database: true };

@Global()
@Module({
  imports: [TerminusModule],
  controllers: [HealthController],
  providers: [RedisHealthIndicator, QueueHealthRegistry, { provide: HEALTH_MODULE_OPTIONS, useValue: DEFAULT_OPTIONS }],
  exports: [RedisHealthIndicator, QueueHealthRegistry],
})
export class HealthModule {
  /**
   * Use for services with no TypeORM connection at all (currently: gateway)
   * to exclude the database check from the readiness probe. Every other
   * service should keep using the bare `HealthModule` import, which is
   * unaffected by this and keeps checking the database as it always has.
   */
  static forRoot(options: HealthModuleOptions = {}): DynamicModule {
    return {
      module: HealthModule,
      global: true,
      imports: [TerminusModule],
      controllers: [HealthController],
      providers: [
        RedisHealthIndicator, QueueHealthRegistry,
        { provide: HEALTH_MODULE_OPTIONS, useValue: { ...DEFAULT_OPTIONS, ...options } },
      ],
      exports: [RedisHealthIndicator, QueueHealthRegistry],
    };
  }
}
