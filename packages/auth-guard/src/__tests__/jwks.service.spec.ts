import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { UnauthorizedException } from '@nestjs/common';
import { JwksService } from '../services/jwks.service';
import * as jwt from 'jsonwebtoken';

const mockGetSigningKey = jest.fn();

jest.mock('jwks-rsa', () => ({
  __esModule: true,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  default: jest.fn().mockReturnValue({
    getSigningKey: (...args: unknown[]) => mockGetSigningKey(...args),
  }),
}));

const mockConfigGet = jest.fn();
const mockConfigGetOrThrow = jest.fn();

const mockConfigService = {
  get: mockConfigGet,
  getOrThrow: mockConfigGetOrThrow,
} as unknown as ConfigService;

const MOCK_JWKS_URI = 'https://keycloak.test/realms/pwt-migration/protocol/openid-connect/certs';
const MOCK_ISSUER = 'https://keycloak.test/realms/pwt-migration';
const MOCK_AUDIENCE = 'account';

describe('JwksService', () => {
  let service: JwksService;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockConfigGetOrThrow.mockReturnValue(MOCK_JWKS_URI);
    mockConfigGet.mockImplementation((key: string) => {
      const map: Record<string, string> = {
        PWT_MS_KEYCLOAK_ISSUER: MOCK_ISSUER,
        PWT_MS_KEYCLOAK_AUDIENCE: MOCK_AUDIENCE,
      };
      return map[key];
    });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        JwksService,
        { provide: ConfigService, useValue: mockConfigService },
      ],
    }).compile();

    service = module.get<JwksService>(JwksService);
    service.onModuleInit();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('should initialize JWKS client on module init', () => {
    const jwksRsa = require('jwks-rsa');
    expect(jwksRsa.default).toHaveBeenCalledWith(
      expect.objectContaining({
        jwksUri: MOCK_JWKS_URI,
        cache: true,
        cacheMaxAge: 10 * 60 * 1000,
        rateLimit: true,
        jwksRequestsPerMinute: 10,
      }),
    );
  });

  describe('verifyToken', () => {
    const mockPublicKey = 'mock-public-key';
    const mockKid = 'test-kid-1';

    beforeEach(() => {
      mockGetSigningKey.mockImplementation((_kid: string, cb: (err: Error | null, key?: { getPublicKey: () => string }) => void) => {
        cb(null, { getPublicKey: () => mockPublicKey });
      });
    });

    it('should throw UnauthorizedException for token missing kid header', async () => {
      const token = jwt.sign({ sub: 'user-1' }, 'secret', { algorithm: 'HS256' });
      await expect(service.verifyToken(token)).rejects.toThrow(UnauthorizedException);
    });

    it('should throw UnauthorizedException when JWKS key lookup fails', async () => {
      mockGetSigningKey.mockImplementation((_kid: string, cb: (err: Error | null) => void) => {
        cb(new Error('Key not found'));
      });

      const header = { alg: 'RS256', kid: mockKid };
      const token = Buffer.from(JSON.stringify(header)).toString('base64url') + '.payload.sig';

      await expect(service.verifyToken(`eyJ${token}`)).rejects.toThrow(UnauthorizedException);
    });

    it('should throw UnauthorizedException for malformed token', async () => {
      await expect(service.verifyToken('not.a.valid.jwt')).rejects.toThrow(UnauthorizedException);
    });

    it('should throw UnauthorizedException for empty token', async () => {
      await expect(service.verifyToken('')).rejects.toThrow();
    });

  });
});
