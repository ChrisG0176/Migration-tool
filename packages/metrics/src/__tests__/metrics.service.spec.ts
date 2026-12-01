import { Test, TestingModule } from '@nestjs/testing';
import { MetricsService } from '../metrics.service';

jest.mock('prom-client', () => {
  const mockMetrics = jest.fn().mockResolvedValue('# metrics output');
  const mockClear = jest.fn();

  const Counter = jest.fn().mockImplementation(() => ({ inc: jest.fn() }));
  const Histogram = jest.fn().mockImplementation(() => ({ observe: jest.fn() }));
  const Gauge = jest.fn().mockImplementation(() => ({ inc: jest.fn(), dec: jest.fn(), set: jest.fn() }));
  const Registry = jest.fn().mockImplementation(() => ({
    metrics: mockMetrics,
    clear: mockClear,
    contentType: 'text/plain; version=0.0.4; charset=utf-8',
  }));

  return {
    __esModule: true,
    Registry,
    Counter,
    Histogram,
    Gauge,
    collectDefaultMetrics: jest.fn(),
  };
});

describe('MetricsService', () => {
  let service: MetricsService;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [MetricsService],
    }).compile();
    service = module.get<MetricsService>(MetricsService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('should have all metric instances', () => {
    expect(service.httpRequestsTotal).toBeDefined();
    expect(service.httpRequestDuration).toBeDefined();
    expect(service.httpRequestErrors).toBeDefined();
    expect(service.httpRequestsInFlight).toBeDefined();
    expect(service.dbQueryDuration).toBeDefined();
    expect(service.dbQueryErrors).toBeDefined();
    expect(service.queueJobsTotal).toBeDefined();
    expect(service.queueJobDuration).toBeDefined();
    expect(service.queueJobFailures).toBeDefined();
    expect(service.queueJobCounts).toBeDefined();
    expect(service.businessOperations).toBeDefined();
  });

  it('should call collectDefaultMetrics on init', () => {
    service.onModuleInit();
    const { collectDefaultMetrics } = require('prom-client');
    expect(collectDefaultMetrics).toHaveBeenCalledWith(
      expect.objectContaining({ register: service.registry }),
    );
  });

  it('should clear registry on destroy', () => {
    service.onModuleDestroy();
    expect(service.registry.clear).toHaveBeenCalled();
  });

  it('getMetrics() should return metrics string', async () => {
    const result = await service.getMetrics();
    expect(result).toBe('# metrics output');
  });

  it('getContentType() should return content type', () => {
    expect(service.getContentType()).toContain('text/plain');
  });

  describe('observeHttpRequest()', () => {
    it('should increment request counter and observe duration', () => {
      service.observeHttpRequest('GET', '/api/test', 200, 0.1);
      expect(service.httpRequestsTotal.inc).toHaveBeenCalledWith({ method: 'GET', route: '/api/test', status_code: '200' });
      expect(service.httpRequestDuration.observe).toHaveBeenCalledWith({ method: 'GET', route: '/api/test', status_code: '200' }, 0.1);
    });

    it('should increment error counter for 5xx responses', () => {
      service.observeHttpRequest('POST', '/api/fail', 500, 0.5);
      expect(service.httpRequestErrors.inc).toHaveBeenCalledWith({ method: 'POST', route: '/api/fail', status_code: '500' });
    });

    it('should NOT increment error counter for 4xx responses', () => {
      service.observeHttpRequest('GET', '/api/notfound', 404, 0.02);
      expect(service.httpRequestErrors.inc).not.toHaveBeenCalled();
    });
  });

  describe('observeDbQuery()', () => {
    it('should observe query duration', () => {
      service.observeDbQuery('SELECT', 'User', 0.005);
      expect(service.dbQueryDuration.observe).toHaveBeenCalledWith({ operation: 'SELECT', entity: 'User' }, 0.005);
    });

    it('should increment error counter when failed=true', () => {
      service.observeDbQuery('INSERT', 'Job', 0.1, true);
      expect(service.dbQueryErrors.inc).toHaveBeenCalledWith({ operation: 'INSERT', entity: 'Job' });
    });
  });

  describe('observeQueueJob()', () => {
    it('should increment completed job counter', () => {
      service.observeQueueJob('migration-queue', 'completed', 5.0);
      expect(service.queueJobsTotal.inc).toHaveBeenCalledWith({ queue: 'migration-queue', status: 'completed' });
      expect(service.queueJobDuration.observe).toHaveBeenCalledWith({ queue: 'migration-queue' }, 5.0);
    });

    it('should increment failure counter for failed jobs', () => {
      service.observeQueueJob('migration-queue', 'failed', 2.0, 'timeout');
      expect(service.queueJobFailures.inc).toHaveBeenCalledWith({ queue: 'migration-queue', reason: 'timeout' });
    });

    it('should use "unknown" reason when none provided for failed job', () => {
      service.observeQueueJob('sync-queue', 'failed', 1.0);
      expect(service.queueJobFailures.inc).toHaveBeenCalledWith({ queue: 'sync-queue', reason: 'unknown' });
    });
  });

  describe('observeQueueCounts()', () => {
    it('sets bounded values for each queue state', () => {
      service.observeQueueCounts('physical-discovery', { waiting: 4, active: 1, failed: -2 });
      expect(service.queueJobCounts.set).toHaveBeenCalledWith({ queue: 'physical-discovery', status: 'waiting' }, 4);
      expect(service.queueJobCounts.set).toHaveBeenCalledWith({ queue: 'physical-discovery', status: 'active' }, 1);
      expect(service.queueJobCounts.set).toHaveBeenCalledWith({ queue: 'physical-discovery', status: 'failed' }, 0);
      expect(service.queueJobCounts.set).toHaveBeenCalledWith({ queue: 'physical-discovery', status: 'completed' }, 0);
    });
  });

  describe('recordBusinessOperation()', () => {
    it('should increment business operations counter', () => {
      service.recordBusinessOperation('vm-migrate', 'success');
      expect(service.businessOperations.inc).toHaveBeenCalledWith({ operation: 'vm-migrate', result: 'success' });
    });
  });
});
