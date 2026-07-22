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
