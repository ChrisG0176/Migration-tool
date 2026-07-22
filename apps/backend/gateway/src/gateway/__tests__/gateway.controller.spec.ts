import { Test, TestingModule } from '@nestjs/testing';
import { GatewayController } from '../gateway.controller';
import { GatewayService } from '../gateway.service';

const mockGatewayService = {
  proxyRequest: jest.fn(),
};

describe('GatewayController', () => {
  let controller: GatewayController;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [GatewayController],
      providers: [{ provide: GatewayService, useValue: mockGatewayService }],
    }).compile();
    controller = module.get<GatewayController>(GatewayController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('health()', () => {
    it('should return status ok with service gateway', () => {
      const result = controller.health();
      expect(result.status).toBe('ok');
      expect(result.service).toBe('gateway');
      expect(result.version).toBe('1.0.0');
      expect(typeof result.uptime).toBe('number');
      expect(new Date(result.timestamp).toISOString()).toBe(result.timestamp);
    });
  });

  describe('proxy()', () => {
    it('should delegate to gatewayService.proxyRequest with service, req, res', async () => {
      const req = { method: 'GET', path: '/proxy/topology/snapshots' } as any;
      const res = { status: jest.fn() } as any;
      mockGatewayService.proxyRequest.mockResolvedValue(undefined);

      await controller.proxy('topology', req, res);

      expect(mockGatewayService.proxyRequest).toHaveBeenCalledWith('topology', req, res);
    });

    it('should pass through whatever the service resolves', async () => {
      const req = { method: 'POST', path: '/proxy/migration/start' } as any;
      const res = {} as any;
      mockGatewayService.proxyRequest.mockResolvedValue(undefined);

      const result = await controller.proxy('migration', req, res);

      expect(result).toBeUndefined();
    });
  });
});
