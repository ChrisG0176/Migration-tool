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

    it('fails open (allows the request) if PWT_MS_REDIS_URL is set but unreachable', async () => {
      mockConfig.get.mockReturnValueOnce('redis://localhost:6399/0'); // unreachable on purpose
      const headers = service.signRequest('GET', '/api/test', '', 'gateway');
      const result = await service.verifyRequest('GET', '/api/test', '', headers as unknown as Record<string, string>);
      expect(result).toBe(true);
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
});

