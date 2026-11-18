import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { UnauthorizedException } from '@nestjs/common';
import { GatewayService } from '../gateway.service';
import { InternalAuthService } from '@pwt-ms/internal-auth';

jest.mock('jwks-rsa', () => {
  const mockGetSigningKey = jest.fn();
  const client = jest.fn().mockReturnValue({ getSigningKey: mockGetSigningKey });
  (client as any).default = client;
  return { __esModule: true, default: client, mockGetSigningKey };
});

jest.mock('jsonwebtoken', () => ({
  verify: jest.fn(),
}));

const mockConfigGet = jest.fn();
const mockConfigGetOrThrow = jest.fn().mockReturnValue('http://keycloak/jwks');
const mockAxiosRef = { request: jest.fn() };
const mockInternalAuth = { signRequest: jest.fn().mockReturnValue({}) };

describe('GatewayService', () => {
  let service: GatewayService;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockInternalAuth.signRequest.mockReturnValue({});
    mockConfigGet.mockImplementation((key: string) => {
      if (key === 'PWT_MS_KEYCLOAK_ISSUER') return 'http://keycloak/realms/pwt-migration';
      if (key === 'PWT_MS_KEYCLOAK_AUDIENCE') return 'pwt-migration-api';
      return undefined;
    });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        GatewayService,
        { provide: ConfigService, useValue: { get: mockConfigGet, getOrThrow: mockConfigGetOrThrow } },
        { provide: HttpService, useValue: { axiosRef: mockAxiosRef } },
        { provide: InternalAuthService, useValue: mockInternalAuth },
      ],
    }).compile();

    service = module.get<GatewayService>(GatewayService);
    service.onModuleInit();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('should initialize JWKS client on module init', () => {
    expect(mockConfigGetOrThrow).toHaveBeenCalledWith('PWT_MS_KEYCLOAK_JWKS_URI');
  });

  describe('proxyRequest()', () => {
    function makeReqRes(options: {
      service?: string;
      path?: string;
      authHeader?: string;
      method?: string;
    } = {}) {
      const jsonFn = jest.fn();
      const statusChain = { json: jsonFn };
      const resMock = {
        status: jest.fn().mockReturnValue(statusChain),
        setHeader: jest.fn(),
        json: jsonFn,
      };
      const reqMock = {
        method: options.method ?? 'GET',
        path: options.path ?? `/proxy/${options.service ?? 'topology'}/snapshots`,
        headers: options.authHeader ? { authorization: options.authHeader } : {},
        body: {},
        query: {},
      };
      return { req: reqMock as any, res: resMock as any, statusMock: resMock.status, jsonFn };
    }

    it('should return 404 for unknown service', async () => {
      const { req, res, statusMock, jsonFn } = makeReqRes({ service: 'unknown-service' });
      req.path = '/proxy/unknown-service/test';
      await service.proxyRequest('unknown-service', req, res);
      expect(statusMock).toHaveBeenCalledWith(404);
      expect(jsonFn).toHaveBeenCalledWith(expect.objectContaining({ error: expect.stringContaining('Unknown service') }));
    });

    it('should return 401 when Authorization header is missing', async () => {
      const { req, res, statusMock, jsonFn } = makeReqRes({ service: 'topology' });
      await service.proxyRequest('topology', req, res);
      expect(statusMock).toHaveBeenCalledWith(401);
      expect(jsonFn).toHaveBeenCalledWith(expect.objectContaining({ error: 'Missing Authorization header' }));
    });

    it('should return 401 for non-Bearer auth scheme', async () => {
      const { req, res, statusMock } = makeReqRes({ service: 'topology', authHeader: 'Basic abc123' });
      await service.proxyRequest('topology', req, res);
      expect(statusMock).toHaveBeenCalledWith(401);
    });

    it('should skip auth check for public paths like /health', async () => {
      const req = {
        method: 'GET',
        path: '/proxy/topology/health',
        headers: {},
        body: {},
        query: {},
      } as any;
      const resMock = {
        status: jest.fn().mockReturnThis(),
        setHeader: jest.fn(),
      };
      const streamMock = { pipe: jest.fn() };
      mockAxiosRef.request.mockResolvedValue({
        status: 200,
        headers: { 'content-type': 'application/json' },
        data: streamMock,
      });

      await service.proxyRequest('topology', req, resMock as any);

      expect(mockAxiosRef.request).toHaveBeenCalled();
      expect(resMock.status).toHaveBeenCalledWith(200);
    });

    it('should return 502 on proxy connection error', async () => {
      const { req, res, statusMock, jsonFn } = makeReqRes({ service: 'topology' });
      // Make validateJwt succeed by mocking jwt.verify
      const jwt = require('jsonwebtoken');
      jwt.verify.mockImplementation((_t: string, _g: unknown, _o: unknown, cb: (err: null, decoded: object) => void) => {
        cb(null, { sub: 'user-1', email: 'test@test.com', realm_access: { roles: ['user'] } });
      });
      req.headers.authorization = 'Bearer valid.token.here';
      mockAxiosRef.request.mockRejectedValue(new Error('ECONNREFUSED'));

      await service.proxyRequest('topology', req, res);

      expect(statusMock).toHaveBeenCalledWith(502);
      expect(jsonFn).toHaveBeenCalledWith(expect.objectContaining({ error: 'Bad Gateway', service: 'topology' }));
    });

    it('should return upstream status code on proxy HTTP error', async () => {
      const { req, res, statusMock } = makeReqRes({ service: 'topology' });
      const jwt = require('jsonwebtoken');
      jwt.verify.mockImplementation((_t: string, _g: unknown, _o: unknown, cb: (err: null, decoded: object) => void) => {
        cb(null, { sub: 'user-1', email: 'test@test.com', realm_access: { roles: [] } });
      });
      req.headers.authorization = 'Bearer valid.token.here';
      // The real request uses responseType: 'stream', so axios's error
      // response.data is a stream (has .pipe()), never a plain parsed
      // object - a plain-object mock here would hide the real bug this
      // test exists to catch (calling res.json() on a stream throws
      // "Converting circular structure to JSON" on any real 4xx/5xx from
      // any backend service, turning it into an unhandled 500).
      const errorStream = { pipe: jest.fn() };
      mockAxiosRef.request.mockRejectedValue({ response: { status: 503, data: errorStream } });

      await service.proxyRequest('topology', req, res);

      expect(statusMock).toHaveBeenCalledWith(503);
      expect(errorStream.pipe).toHaveBeenCalledWith(res);
    });

    it('should return 401 when Bearer token fails validateJwt validation', async () => {
      const { req, res, statusMock, jsonFn } = makeReqRes({ service: 'topology', authHeader: 'Bearer invalid.token' });
      const jwt = require('jsonwebtoken');
      jwt.verify.mockImplementation((_t: string, _g: unknown, _o: unknown, cb: (err: Error, d: null) => void) => {
        cb(new Error('invalid signature'), null);
      });

      await service.proxyRequest('topology', req, res);

      expect(statusMock).toHaveBeenCalledWith(401);
      expect(jsonFn).toHaveBeenCalledWith(expect.objectContaining({ error: 'Unauthorized' }));
    });

    it('should handle null sub/email/realm_access in payload and null body', async () => {
      // req.path exactly equals /proxy/topology — forwarded as /topology (ADR-010)
      // payload.sub/email/realm_access all null → covers ?? '' and ?.roles ?? [] branches
      // body: null → covers req.body ? ... : '' branch
      const req = {
        method: 'GET',
        path: '/proxy/topology',
        headers: { authorization: 'Bearer valid.token' },
        body: null,
        query: {},
      } as any;
      const resMock = {
        status: jest.fn().mockReturnThis(),
        setHeader: jest.fn(),
      };
      const streamMock = { pipe: jest.fn() };

      const jwt = require('jsonwebtoken');
      jwt.verify.mockImplementation((_t: string, _g: unknown, _o: unknown, cb: Function) => {
        cb(null, { sub: null, email: null, realm_access: null });
      });
      mockAxiosRef.request.mockResolvedValue({
        status: 200,
        headers: { 'x-custom': 123 },
        data: streamMock,
      });

      await service.proxyRequest('topology', req, resMock as any);

      // ADR-010: the service segment is kept (/proxy/topology -> /topology)
      expect(mockAxiosRef.request).toHaveBeenCalledWith(
        expect.objectContaining({ url: 'http://topology:3102/topology' }),
      );
      expect(req.headers['x-nf-user-id']).toBe('');
      expect(req.headers['x-nf-user-email']).toBe('');
      expect(req.headers['x-nf-user-roles']).toBe('[]');
    });
  });

  describe('validateJwt()', () => {
    it('should throw UnauthorizedException on JWT verification error', async () => {
      const jwt = require('jsonwebtoken');
      jwt.verify.mockImplementation((_t: string, _g: unknown, _o: unknown, cb: (err: Error) => void) => {
        cb(new Error('invalid signature'));
      });

      await expect(service.validateJwt('bad.token.here')).rejects.toThrow(UnauthorizedException);
    });

    it('should resolve with payload on valid JWT', async () => {
      const jwt = require('jsonwebtoken');
      const payload = { sub: 'user-123', email: 'user@example.com' };
      jwt.verify.mockImplementation((_t: string, _g: unknown, _o: unknown, cb: (err: null, d: object) => void) => {
        cb(null, payload);
      });

      const result = await service.validateJwt('valid.token');

      expect(result).toBe(payload);
    });

    it('should throw UnauthorizedException when payload is a string', async () => {
      const jwt = require('jsonwebtoken');
      jwt.verify.mockImplementation((_t: string, _g: unknown, _o: unknown, cb: (err: null, d: string) => void) => {
        cb(null, 'string-payload');
      });

      await expect(service.validateJwt('weird.token')).rejects.toThrow(UnauthorizedException);
    });

    it('should default audience to "account" when PWT_MS_KEYCLOAK_AUDIENCE config is not set', async () => {
      mockConfigGet.mockImplementation((key: string) => {
        if (key === 'PWT_MS_KEYCLOAK_ISSUER') return 'http://keycloak/realms/pwt-migration';
        return undefined; // PWT_MS_KEYCLOAK_AUDIENCE not configured → ?? 'account'
      });
      const jwt = require('jsonwebtoken');
      const payload = { sub: 'user-1', email: 'test@test.com' };
      jwt.verify.mockImplementation((_t: string, _g: unknown, opts: { audience: string }, cb: Function) => {
        expect(opts.audience).toBe('account');
        cb(null, payload);
      });

      const result = await service.validateJwt('any.token');
      expect(result).toEqual(payload);
    });

    it('should throw UnauthorizedException when token header has no kid', async () => {
      const jwt = require('jsonwebtoken');
      jwt.verify.mockImplementation(
        (_t: string, getKeyFn: Function, _o: unknown, mainCb: Function) => {
          getKeyFn({ alg: 'RS256' }, (err: Error | null) => mainCb(err, null));
        },
      );

      await expect(service.validateJwt('no.kid.token')).rejects.toThrow(UnauthorizedException);
    });

    it('should throw UnauthorizedException when getSigningKey returns an error', async () => {
      const { mockGetSigningKey } = require('jwks-rsa');
      mockGetSigningKey.mockImplementation((_kid: string, cb: Function) => cb(new Error('JWKS fetch failed'), null));
      const jwt = require('jsonwebtoken');
      jwt.verify.mockImplementation(
        (_t: string, getKeyFn: Function, _o: unknown, mainCb: Function) => {
          getKeyFn({ alg: 'RS256', kid: 'key-1' }, (err: Error | null) => mainCb(err, null));
        },
      );

      await expect(service.validateJwt('signing.key.error')).rejects.toThrow(UnauthorizedException);
    });

    it('should resolve with payload when getSigningKey returns a valid key', async () => {
      const { mockGetSigningKey } = require('jwks-rsa');
      const mockKey = { getPublicKey: jest.fn().mockReturnValue('PEM-public-key') };
      mockGetSigningKey.mockImplementation((_kid: string, cb: Function) => cb(null, mockKey));
      const jwt = require('jsonwebtoken');
      const payload = { sub: 'user-1', email: 'alice@example.com' };
      jwt.verify.mockImplementation(
        (_t: string, getKeyFn: Function, _o: unknown, mainCb: Function) => {
          getKeyFn({ alg: 'RS256', kid: 'key-1' }, () => mainCb(null, payload));
        },
      );

      const result = await service.validateJwt('valid.full.token');

      expect(result).toEqual(payload);
      expect(mockKey.getPublicKey).toHaveBeenCalled();
    });
  });
});
