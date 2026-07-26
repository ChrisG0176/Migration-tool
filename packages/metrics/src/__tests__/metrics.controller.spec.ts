import { Test, TestingModule } from '@nestjs/testing';
import { MetricsController } from '../metrics.controller';
import { MetricsService } from '../metrics.service';

const mockMetricsService = {
  getMetrics: jest.fn().mockResolvedValue('# HELP http_requests_total\nhttp_requests_total 42'),
  getContentType: jest.fn().mockReturnValue('text/plain; version=0.0.4; charset=utf-8'),
};

function makeRes() {
  const send = jest.fn();
  const header = jest.fn().mockReturnThis();
  const status = jest.fn().mockReturnValue({ header, send });
  return { res: { status, header, send } as any, status, header, send };
}

describe('MetricsController', () => {
  let controller: MetricsController;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [MetricsController],
      providers: [{ provide: MetricsService, useValue: mockMetricsService }],
    }).compile();
    controller = module.get<MetricsController>(MetricsController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('skips both configured throttler tiers ("global" and "auth")', () => {
    // Regression test: the global ThrottlerGuard checks
    // THROTTLER_SKIP + <tier-name> for every configured named tier - a bare
    // @SkipThrottle() only sets the "default" key and would silently skip
    // nothing here, letting Prometheus's scrape requests get rate-limited
    // and blocked for 5 minutes (confirmed live before this fix).
    expect(Reflect.getMetadata('THROTTLER:SKIPglobal', MetricsController)).toBe(true);
    expect(Reflect.getMetadata('THROTTLER:SKIPauth', MetricsController)).toBe(true);
  });

  it('should call getMetrics() and send the output', async () => {
    const { res, status, header, send } = makeRes();
    await controller.getMetricsEndpoint(res);
    expect(mockMetricsService.getMetrics).toHaveBeenCalled();
    expect(status).toHaveBeenCalledWith(200);
    expect(header).toHaveBeenCalledWith(
      'Content-Type',
      'text/plain; version=0.0.4; charset=utf-8',
    );
    expect(send).toHaveBeenCalledWith('# HELP http_requests_total\nhttp_requests_total 42');
  });

  it('should call getContentType() for the response Content-Type header', async () => {
    const { res } = makeRes();
    await controller.getMetricsEndpoint(res);
    expect(mockMetricsService.getContentType).toHaveBeenCalled();
  });

  it('should respond with 200 status code', async () => {
    const { res, status } = makeRes();
    await controller.getMetricsEndpoint(res);
    expect(status).toHaveBeenCalledWith(200);
  });
});
