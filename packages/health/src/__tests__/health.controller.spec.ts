import { Test, TestingModule } from '@nestjs/testing';
import {
  HealthCheckService,
  TypeOrmHealthIndicator,
  MemoryHealthIndicator,
  DiskHealthIndicator,
  HealthIndicatorResult,
} from '@nestjs/terminus';
import { HealthController } from '../health.controller';
import { RedisHealthIndicator } from '../redis.health';
import { HEALTH_MODULE_OPTIONS } from '../health.options';

jest.mock('@pwt-ms/auth-guard', () => ({
  Public: () => (_t: unknown, _k: unknown, d: unknown) => d,
}), { virtual: true });

describe('HealthController', () => {
  let controller: HealthController;
  let health: { check: jest.Mock };
  let db: { pingCheck: jest.Mock };
  let memory: { checkHeap: jest.Mock; checkRSS: jest.Mock };
  let disk: { checkStorage: jest.Mock };
  let redis: { check: jest.Mock };

  beforeEach(async () => {
    health = { check: jest.fn(async (indicators: Array<() => Promise<HealthIndicatorResult>>) => {
      const results = await Promise.all(indicators.map((fn) => fn()));
      return { status: 'ok', info: Object.assign({}, ...results), error: {}, details: Object.assign({}, ...results) };
    }) };
    db = { pingCheck: jest.fn().mockResolvedValue({ database: { status: 'up' } }) };
    memory = {
      checkHeap: jest.fn().mockResolvedValue({ memory_heap: { status: 'up' } }),
      checkRSS: jest.fn().mockResolvedValue({ memory_rss: { status: 'up' } }),
    };
    disk = { checkStorage: jest.fn().mockResolvedValue({ disk: { status: 'up' } }) };
    redis = { check: jest.fn().mockResolvedValue({ redis: { status: 'up' } }) };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [
        { provide: HealthCheckService, useValue: health },
        { provide: TypeOrmHealthIndicator, useValue: db },
        { provide: MemoryHealthIndicator, useValue: memory },
        { provide: DiskHealthIndicator, useValue: disk },
        { provide: RedisHealthIndicator, useValue: redis },
        { provide: HEALTH_MODULE_OPTIONS, useValue: { database: true } },
      ],
    }).compile();

    controller = module.get<HealthController>(HealthController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('skips both configured throttler tiers ("global" and "auth")', () => {
    // Regression test: the global ThrottlerGuard checks
    // THROTTLER_SKIP + <tier-name> for every configured named tier - a bare
    // @SkipThrottle() only sets the "default" key and would silently skip
    // nothing here, letting Docker's own healthcheck get rate-limited and
    // fail (confirmed live before this fix).
    expect(Reflect.getMetadata('THROTTLER:SKIPglobal', HealthController)).toBe(true);
    expect(Reflect.getMetadata('THROTTLER:SKIPauth', HealthController)).toBe(true);
  });

  describe('liveness()', () => {
    it('checks memory heap, memory RSS, and disk - not database or redis', async () => {
      await controller.liveness();

      expect(health.check).toHaveBeenCalledTimes(1);
      const indicators = health.check.mock.calls[0][0];
      expect(indicators).toHaveLength(3);

      await Promise.all(indicators.map((fn: () => Promise<unknown>) => fn()));
      expect(memory.checkHeap).toHaveBeenCalledWith('memory_heap', expect.any(Number));
      expect(memory.checkRSS).toHaveBeenCalledWith('memory_rss', expect.any(Number));
      expect(disk.checkStorage).toHaveBeenCalledWith('disk', expect.objectContaining({ path: '/', thresholdPercent: expect.any(Number) }));
      expect(db.pingCheck).not.toHaveBeenCalled();
      expect(redis.check).not.toHaveBeenCalled();
    });

    it('returns the aggregated result from HealthCheckService', async () => {
      const result = await controller.liveness();
      expect(result.status).toBe('ok');
    });
  });

  describe('readiness()', () => {
    it('checks database and redis - not memory or disk', async () => {
      await controller.readiness();

      expect(health.check).toHaveBeenCalledTimes(1);
      const indicators = health.check.mock.calls[0][0];
      expect(indicators).toHaveLength(2);

      await Promise.all(indicators.map((fn: () => Promise<unknown>) => fn()));
      expect(db.pingCheck).toHaveBeenCalledWith('database', expect.objectContaining({ timeout: expect.any(Number) }));
      expect(redis.check).toHaveBeenCalledWith('redis');
      expect(memory.checkHeap).not.toHaveBeenCalled();
      expect(disk.checkStorage).not.toHaveBeenCalled();
    });

    it('returns the aggregated result from HealthCheckService', async () => {
      const result = await controller.readiness();
      expect(result.status).toBe('ok');
    });

    it('propagates a failure when a dependency check throws (e.g. database down)', async () => {
      health.check.mockRejectedValueOnce(new Error('Service Unavailable'));
      await expect(controller.readiness()).rejects.toThrow('Service Unavailable');
    });
  });

  describe('readiness() with { database: false } (e.g. gateway, which has no TypeORM connection)', () => {
    let noDbController: HealthController;

    beforeEach(async () => {
      const module: TestingModule = await Test.createTestingModule({
        controllers: [HealthController],
        providers: [
          { provide: HealthCheckService, useValue: health },
          { provide: TypeOrmHealthIndicator, useValue: db },
          { provide: MemoryHealthIndicator, useValue: memory },
          { provide: DiskHealthIndicator, useValue: disk },
          { provide: RedisHealthIndicator, useValue: redis },
          { provide: HEALTH_MODULE_OPTIONS, useValue: { database: false } },
        ],
      }).compile();
      noDbController = module.get<HealthController>(HealthController);
    });

    it('checks only redis - never touches the database indicator', async () => {
      await noDbController.readiness();

      expect(health.check).toHaveBeenCalledTimes(1);
      const indicators = health.check.mock.calls[0][0];
      expect(indicators).toHaveLength(1);

      await Promise.all(indicators.map((fn: () => Promise<unknown>) => fn()));
      expect(redis.check).toHaveBeenCalledWith('redis');
      expect(db.pingCheck).not.toHaveBeenCalled();
    });
  });
});
