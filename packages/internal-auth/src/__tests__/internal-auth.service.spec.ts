import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { InternalAuthService } from '../internal-auth.service';
import Redis from 'ioredis';
import {
  INTERNAL_HEADER_SIGNATURE,
  INTERNAL_HEADER_TIMESTAMP,
  INTERNAL_HEADER_SERVICE,
  INTERNAL_HEADER_NONCE,
  SIGNATURE_MAX_AGE_MS,
  INTERNAL_AUTH_VERIFIED,
} from '../internal-auth.constants';

const TEST_SECRET = 'test-secret-32-chars-minimum-len';

const mockConfig = {
  getOrThrow: jest.fn().mockReturnValue(TEST_SECRET),
  // No PWT_MS_REDIS_URL configured - exercises the documented fail-open
  // path (nonce-replay checking is skipped, not the whole auth check).
  get: jest.fn().mockReturnValue(undefined),
};

describe('InternalAuthService', () => {
  let service: InternalAuthService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        InternalAuthService,
        { provide: ConfigService, useValue: mockConfig },
      ],
    }).compile();
    service = module.get<InternalAuthService>(InternalAuthService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('signRequest()', () => {
    it('should return all required headers', () => {
      const headers = service.signRequest('GET', '/api/topology', '', 'gateway');
      expect(headers[INTERNAL_HEADER_SIGNATURE]).toBeDefined();
      expect(headers[INTERNAL_HEADER_TIMESTAMP]).toBeDefined();
      expect(headers[INTERNAL_HEADER_SERVICE]).toBe('gateway');
      expect(headers[INTERNAL_HEADER_NONCE]).toBeDefined();
    });

    it('should return a hex signature', () => {
      const headers = service.signRequest('POST', '/api/test', '{"key":"value"}', 'topology');
      expect(headers[INTERNAL_HEADER_SIGNATURE]).toMatch(/^[0-9a-f]{64}$/);
    });

    it('should return current timestamp', () => {
      const before = Date.now();
      const headers = service.signRequest('GET', '/health', '', 'service-a');
      const after = Date.now();
      const ts = Number(headers[INTERNAL_HEADER_TIMESTAMP]);
      expect(ts).toBeGreaterThanOrEqual(before);
      expect(ts).toBeLessThanOrEqual(after);
    });

    it('should return a 32-char hex nonce', () => {
      const headers = service.signRequest('GET', '/test', '', 'svc');
      expect(headers[INTERNAL_HEADER_NONCE]).toMatch(/^[0-9a-f]{32}$/);
    });

    it('should produce different signatures for different bodies', () => {
      const h1 = service.signRequest('POST', '/api/test', '{"a":1}', 'svc');
      const h2 = service.signRequest('POST', '/api/test', '{"a":2}', 'svc');
      expect(h1[INTERNAL_HEADER_SIGNATURE]).not.toBe(h2[INTERNAL_HEADER_SIGNATURE]);
    });
  });

  describe('verifyRequest()', () => {
    it('should verify a freshly signed request', async () => {
      const headers = service.signRequest('GET', '/api/test', '', 'gateway');
      const result = await service.verifyRequest('GET', '/api/test', '', headers as unknown as Record<string, string>);
      expect(result).toBe(true);
    });

    it('should reject when signature header is missing', async () => {
      const headers = service.signRequest('GET', '/test', '', 'svc');
      const { [INTERNAL_HEADER_SIGNATURE]: _sig, ...rest } = headers;
      expect(await service.verifyRequest('GET', '/test', '', rest as Record<string, string>)).toBe(false);
    });

    it('should reject when timestamp header is missing', async () => {
      const headers = service.signRequest('GET', '/test', '', 'svc');
      const { [INTERNAL_HEADER_TIMESTAMP]: _ts, ...rest } = headers;
      expect(await service.verifyRequest('GET', '/test', '', rest as Record<string, string>)).toBe(false);
    });

    it('should reject when service header is missing', async () => {
      const headers = service.signRequest('GET', '/test', '', 'svc');
      const { [INTERNAL_HEADER_SERVICE]: _svc, ...rest } = headers;
      expect(await service.verifyRequest('GET', '/test', '', rest as Record<string, string>)).toBe(false);
    });

    it('should reject when nonce header is missing', async () => {
      const headers = service.signRequest('GET', '/test', '', 'svc');
      const { [INTERNAL_HEADER_NONCE]: _nonce, ...rest } = headers;
      expect(await service.verifyRequest('GET', '/test', '', rest as Record<string, string>)).toBe(false);
    });

    it('should reject a tampered signature', async () => {
      const headers = service.signRequest('GET', '/api/test', '', 'gateway');
      headers[INTERNAL_HEADER_SIGNATURE] = 'a'.repeat(64);
      expect(await service.verifyRequest('GET', '/api/test', '', headers as unknown as Record<string, string>)).toBe(false);
    });

    it('should reject an expired timestamp', async () => {
      const headers = service.signRequest('POST', '/api/migrate', '{}', 'gateway');
      // Override timestamp to be older than SIGNATURE_MAX_AGE_MS
      headers[INTERNAL_HEADER_TIMESTAMP] = String(Date.now() - SIGNATURE_MAX_AGE_MS - 1000);
      expect(await service.verifyRequest('POST', '/api/migrate', '{}', headers as unknown as Record<string, string>)).toBe(false);
    });

    it('should reject a future timestamp (clock skew attack)', async () => {
      const headers = service.signRequest('GET', '/test', '', 'svc');
      headers[INTERNAL_HEADER_TIMESTAMP] = String(Date.now() + SIGNATURE_MAX_AGE_MS + 1000);
      expect(await service.verifyRequest('GET', '/test', '', headers as unknown as Record<string, string>)).toBe(false);
    });

    it('should reject when body is different from signed body', async () => {
      const headers = service.signRequest('POST', '/api/test', '{"a":1}', 'svc');
      expect(
        await service.verifyRequest('POST', '/api/test', '{"a":2}', headers as unknown as Record<string, string>),
      ).toBe(false);
    });

    it('should reject when method is different from signed method', async () => {
      const headers = service.signRequest('GET', '/api/test', '', 'svc');
      expect(await service.verifyRequest('POST', '/api/test', '', headers as unknown as Record<string, string>)).toBe(false);
    });

    it('should reject when path is different from signed path', async () => {
      const headers = service.signRequest('GET', '/api/test', '', 'svc');
      expect(await service.verifyRequest('GET', '/api/other', '', headers as unknown as Record<string, string>)).toBe(false);
    });

    it('should handle array header values', async () => {
      const headers = service.signRequest('GET', '/test', '', 'svc');
      const headersWithArrays: Record<string, string | string[]> = {};
      for (const [k, v] of Object.entries(headers)) {
        headersWithArrays[k] = [v];
      }
      expect(await service.verifyRequest('GET', '/test', '', headersWithArrays)).toBe(true);
    });

    it('should reject non-hex timestamp string', async () => {
      const headers = service.signRequest('GET', '/test', '', 'svc');
      headers[INTERNAL_HEADER_TIMESTAMP] = 'not-a-number';
      expect(await service.verifyRequest('GET', '/test', '', headers as unknown as Record<string, string>)).toBe(false);
    });

    it('degrades to the in-process nonce cache (still accepts first use) if PWT_MS_REDIS_URL is set but unreachable', async () => {
      mockConfig.get.mockReturnValueOnce('redis://localhost:6399/0'); // unreachable on purpose
      const headers = service.signRequest('GET', '/api/test', '', 'gateway');
      const result = await service.verifyRequest('GET', '/api/test', '', headers as unknown as Record<string, string>);
      expect(result).toBe(true);
    });

    it('replay protection without Redis: the same signed request is rejected the second time', async () => {
      const headers = service.signRequest('POST', '/svc/internal/x', '{"a":1}', 'planning');
      const h = headers as unknown as Record<string, string>;
      expect(await service.verifyRequest('POST', '/svc/internal/x', '{"a":1}', h)).toBe(true);
      expect(await service.verifyRequest('POST', '/svc/internal/x', '{"a":1}', h)).toBe(false);
    });

    it('replay protection: a replay after Redis became unreachable is still rejected by the in-process cache', async () => {
      const headers = service.signRequest('GET', '/svc/internal/y', '', 'planning');
      const h = headers as unknown as Record<string, string>;
      mockConfig.get.mockReturnValueOnce('redis://localhost:6399/0');
      expect(await service.verifyRequest('GET', '/svc/internal/y', '', h)).toBe(true);
      mockConfig.get.mockReturnValueOnce('redis://localhost:6399/0');
      expect(await service.verifyRequest('GET', '/svc/internal/y', '', h)).toBe(false);
    });

    it('rejects a timestamp that is not a plain integer', async () => {
      const headers = service.signRequest('GET', '/test', '', 'svc');
      headers[INTERNAL_HEADER_TIMESTAMP] = `${Date.now()}.5`;
      expect(await service.verifyRequest('GET', '/test', '', headers as unknown as Record<string, string>)).toBe(false);
    });

    it('rejects when query string differs from the signed one (path includes query)', async () => {
      const headers = service.signRequest('GET', '/svc/internal/x?id=1', '', 'svc');
      expect(await service.verifyRequest('GET', '/svc/internal/x?id=2', '', headers as unknown as Record<string, string>)).toBe(false);
    });

    describe('nonce replay rejection (mocked Redis)', () => {
      let mockRedisSet: jest.Mock;
      let mockRedisConnect: jest.Mock;

      beforeEach(() => {
        mockConfig.get.mockReturnValue('redis://localhost:6379/0');
        mockRedisConnect = jest.fn().mockResolvedValue(undefined);
        mockRedisSet = jest.fn();
        jest.spyOn(Redis.prototype, 'connect').mockImplementation(mockRedisConnect);
        jest.spyOn(Redis.prototype, 'set').mockImplementation(mockRedisSet as never);
        jest.spyOn(Redis.prototype, 'disconnect').mockImplementation(jest.fn());
      });

      afterEach(() => {
        jest.restoreAllMocks();
        mockConfig.get.mockReturnValue(undefined);
      });

      it('accepts the first use of a nonce (Redis SET NX succeeds)', async () => {
        mockRedisSet.mockResolvedValue('OK');
        const headers = service.signRequest('GET', '/api/test', '', 'gateway');
        const result = await service.verifyRequest('GET', '/api/test', '', headers as unknown as Record<string, string>);
        expect(result).toBe(true);
        expect(mockRedisSet).toHaveBeenCalledWith(
          expect.stringContaining('internal-auth:nonce:'),
          '1',
          'PX',
          SIGNATURE_MAX_AGE_MS,
          'NX',
        );
      });

      it('rejects a replayed nonce (Redis SET NX returns null - key already exists)', async () => {
        mockRedisSet.mockResolvedValue(null);
        const headers = service.signRequest('GET', '/api/test', '', 'gateway');
        const result = await service.verifyRequest('GET', '/api/test', '', headers as unknown as Record<string, string>);
        expect(result).toBe(false);
      });
    });
  });
  describe('verifyIncomingRequest()', () => {
    function signedReq(method: string, originalUrl: string, body: unknown, caller = 'planning') {
      const signedBody = body === undefined || (typeof body === 'object' && body !== null && !Array.isArray(body) && Object.keys(body).length === 0)
        ? ''
        : JSON.stringify(body);
      const headers = service.signRequest(method, originalUrl, signedBody, caller) as unknown as Record<string, string>;
      return { method, originalUrl, headers, body };
    }

    it('accepts a signed request, marks it verified (non-enumerable) and exposes the caller', async () => {
      const req = signedReq('POST', '/migration-center/internal/x?y=1', { a: 1 });
      expect(await service.verifyIncomingRequest(req)).toBe(true);
      expect(InternalAuthService.isVerified(req)).toBe(true);
      expect(InternalAuthService.getCaller(req)).toBe('planning');
      expect(Object.keys(req)).not.toContain(String(INTERNAL_AUTH_VERIFIED));
      expect(JSON.stringify(req)).not.toContain('verified');
    });

    it('is idempotent per request: second call returns true without consuming the nonce again', async () => {
      const req = signedReq('GET', '/svc/internal/a', {});
      expect(await service.verifyIncomingRequest(req)).toBe(true);
      const spy = jest.spyOn(service, 'verifyRequest');
      expect(await service.verifyIncomingRequest(req)).toBe(true);
      expect(spy).not.toHaveBeenCalled();
    });

    it('treats Express GET body {} the same as an empty signed body', async () => {
      const headers = service.signRequest('GET', '/svc/internal/a', '', 'planning') as unknown as Record<string, string>;
      expect(await service.verifyIncomingRequest({ method: 'GET', originalUrl: '/svc/internal/a', headers, body: {} })).toBe(true);
    });

    it('rejects a gateway-signed request even when the signature is valid', async () => {
      const req = signedReq('GET', '/svc/internal/a', {}, 'gateway');
      expect(await service.verifyIncomingRequest(req)).toBe(false);
      expect(InternalAuthService.isVerified(req)).toBe(false);
    });

    it('rejects an unsigned request', async () => {
      const req = { method: 'GET', originalUrl: '/svc/internal/a', headers: {}, body: {} };
      expect(await service.verifyIncomingRequest(req)).toBe(false);
      expect(InternalAuthService.getCaller(req)).toBeUndefined();
    });

    it('rejects a tampered body', async () => {
      const req = signedReq('POST', '/svc/internal/a', { amount: 1 });
      req.body = { amount: 2 };
      expect(await service.verifyIncomingRequest(req)).toBe(false);
    });

    it('falls back to req.url when originalUrl is absent', async () => {
      const headers = service.signRequest('GET', '/svc/internal/a', '', 'planning') as unknown as Record<string, string>;
      expect(await service.verifyIncomingRequest({ method: 'GET', url: '/svc/internal/a', headers })).toBe(true);
    });
  });
});
