// ProWinTech Migration Suite — gateway service — minimal smoke test
import { Test, TestingModule } from '@nestjs/testing';
import { GatewayService } from '../src/gateway/gateway.service';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { InternalAuthService } from '@pwt-ms/internal-auth';

jest.mock('jwks-rsa', () => {
  const client = jest.fn().mockReturnValue({ getSigningKey: jest.fn() });
  (client as any).default = client;
  return { __esModule: true, default: client };
});

describe('GatewayService (smoke)', () => {
  it('should be defined when all dependencies are provided', async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        GatewayService,
        { provide: ConfigService, useValue: { get: jest.fn(), getOrThrow: jest.fn().mockReturnValue('http://localhost/jwks') } },
        { provide: HttpService, useValue: { axiosRef: { request: jest.fn() } } },
        { provide: InternalAuthService, useValue: { signRequest: jest.fn().mockReturnValue({}) } },
      ],
    }).compile();
    const svc = module.get<GatewayService>(GatewayService);
    expect(svc).toBeDefined();
  });
});

describe('GatewayService.proxyRequest()', () => {
  // Regression test: gateway and every backend service run in separate
  // containers in any real deployment, so `localhost` inside gateway's
  // container can never reach another service - only the Docker Compose
  // service name (SERVICE_PORTS' key) resolves correctly via the shared
  // `backend` network's embedded DNS. Confirmed via a real docker compose
  // run: with `localhost`, every proxied request 502'd.
  it('targets the service name as the hostname, not localhost', async () => {
    const axiosRequest = jest.fn().mockResolvedValue({
      status: 200,
      headers: {},
      data: { pipe: jest.fn() },
    });
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        GatewayService,
        { provide: ConfigService, useValue: { get: jest.fn(), getOrThrow: jest.fn().mockReturnValue('http://localhost/jwks') } },
        { provide: HttpService, useValue: { axiosRef: { request: axiosRequest } } },
        { provide: InternalAuthService, useValue: { signRequest: jest.fn().mockReturnValue({}) } },
      ],
    }).compile();
    const svc = module.get<GatewayService>(GatewayService);

    const req: any = {
      method: 'GET',
      path: '/proxy/discovery/health',
      headers: {},
      query: {},
    };
    const res: any = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
      setHeader: jest.fn(),
    };

    await svc.proxyRequest('discovery', req, res);

    expect(axiosRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'http://discovery:3101/health',
        headers: expect.objectContaining({ host: 'discovery:3101' }),
      }),
    );
  });
});
