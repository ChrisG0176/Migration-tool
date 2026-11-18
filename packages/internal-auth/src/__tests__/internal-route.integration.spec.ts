/**
 * End-to-end (in-process, real HTTP on 127.0.0.1) test of the internal
 * service-to-service pattern (ADR-003):
 *   @InternalRoute() + InternalAuthModule + @pwt-ms/auth-guard (JwtAuthGuard,
 *   RolesGuard as global guards, exactly as every service registers them)
 *   + InternalServiceClient signing round trip.
 * No Docker, no Redis (in-process nonce cache), JWKS mocked.
 */
import { Body, Controller, Get, INestApplication, Module, Param, Post, Query, Req } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import type { AddressInfo } from 'net';
// auth-guard is consumed from source so this test always exercises the
// current guard code (package dist may be stale).
import {
  AuthGuardModule,
  JwksService,
  Public,
  Roles,
  INTERNAL_ROUTE_KEY as AG_INTERNAL_ROUTE_KEY,
  INTERNAL_REQUEST_VERIFIER as AG_INTERNAL_REQUEST_VERIFIER,
  INTERNAL_AUTH_VERIFIED as AG_INTERNAL_AUTH_VERIFIED,
} from '../../../auth-guard/src';
import { InternalAuthModule } from '../internal-auth.module';
import { InternalRoute } from '../internal-auth.decorator';
import { InternalAuthService } from '../internal-auth.service';
import {
  InternalServiceClient,
  InternalServiceHttpError,
  InternalServiceTimeoutError,
  InternalServiceUnavailableError,
} from '../internal-service.client';
import {
  IS_INTERNAL_ROUTE_KEY,
  INTERNAL_REQUEST_VERIFIER,
  INTERNAL_AUTH_VERIFIED,
  INTERNAL_HEADER_TIMESTAMP,
  SIGNATURE_MAX_AGE_MS,
} from '../internal-auth.constants';

const SECRET = 'integration-test-secret-0123456789abcdef';

@Controller('things')
class PublicApiController {
  @Get('normal')
  normal() { return { ok: 'normal' }; }

  @Roles('admin')
  @Get('admin')
  admin() { return { ok: 'admin' }; }
}

@InternalRoute()
@Controller('internal/things')
class InternalController {
  @Get(':id')
  get(@Param('id') id: string, @Query() query: Record<string, unknown>, @Req() req: object) {
    return { id, query, caller: InternalAuthService.getCaller(req) };
  }

  @Post('echo')
  echo(@Body() body: unknown) { return { body }; }

  @Roles('admin')
  @Get('roles/check')
  roles() { return { ok: 'roles-not-evaluated' }; }

  @Get('slow/wait')
  async slow() {
    await new Promise((r) => setTimeout(r, 400));
    return { ok: 'slow' };
  }
}

@Controller('internal/public-attempt')
class InternalPublicController {
  @Public()
  @InternalRoute()
  @Get()
  get() { return { ok: 'should-require-hmac' }; }
}

// Same root paths as packages/health (health, readiness) and packages/metrics (metrics).
@Public()
@Controller()
class RootOpsController {
  @Get('health') health() { return { status: 'ok' }; }
  @Get('readiness') readiness() { return { status: 'ready' }; }
  @Get('metrics') metrics() { return 'metric 1'; }
}

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
    AuthGuardModule,
    InternalAuthModule,
  ],
  controllers: [PublicApiController, InternalController, InternalPublicController, RootOpsController],
})
class TestAppModule {}

describe('Internal service-to-service routes (integration, real HTTP)', () => {
  let app: INestApplication;
  let baseUrl: string;
  let client: InternalServiceClient;
  let auth: InternalAuthService;
  const savedEnv = { ...process.env };

  beforeAll(async () => {
    process.env['PWT_MS_INTERNAL_AUTH_SECRET'] = SECRET;
    process.env['PWT_MS_SERVICE_NAME'] = 'planning';
    delete process.env['PWT_MS_REDIS_URL'];

    const moduleRef = await Test.createTestingModule({ imports: [TestAppModule] })
      .overrideProvider(JwksService)
      .useValue({
        verifyToken: async (token: string) => {
          if (token === 'viewer-token') return { sub: 'u1', realm_access: { roles: ['viewer'] } };
          if (token === 'admin-token') return { sub: 'u2', realm_access: { roles: ['admin'] } };
          throw new Error('invalid');
        },
      })
      .compile();

    app = moduleRef.createNestApplication({ logger: false });
    // Same shape as migration-center (ADR-010): prefixed service, unprefixed health.
    app.setGlobalPrefix('migration-center', { exclude: ['health', 'readiness', 'metrics'] });
    await app.listen(0, '127.0.0.1');
    const { port } = app.getHttpServer().address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
    process.env['PWT_MS_MIGRATION_CENTER_INTERNAL_URL'] = baseUrl;

    client = app.get(InternalServiceClient);
    auth = app.get(InternalAuthService);
  });

  afterAll(async () => {
    await app?.close();
    process.env = savedEnv;
  });

  function signedHeaders(method: string, path: string, body: string, caller = 'planning'): Record<string, string> {
    return { ...(auth.signRequest(method, path, body, caller) as unknown as Record<string, string>) };
  }

  it('auth-guard mirrors the internal-auth metadata key, DI token and verified marker', () => {
    expect(AG_INTERNAL_ROUTE_KEY).toBe(IS_INTERNAL_ROUTE_KEY);
    expect(AG_INTERNAL_REQUEST_VERIFIER).toBe(INTERNAL_REQUEST_VERIFIER);
    expect(AG_INTERNAL_AUTH_VERIFIED).toBe(INTERNAL_AUTH_VERIFIED);
  });

  describe('InternalServiceClient -> @InternalRoute (signing round trip)', () => {
    it('signed GET with query passes HMAC, skips JWT (no Authorization header) and exposes the caller', async () => {
      const res = await client.get<{ id: string; query: Record<string, unknown>; caller: string }>(
        'migration-center',
        '/migration-center/internal/things/abc 1',
        { query: { include: ['a', 'b'], flag: true, empty: undefined, q: 'x y&z=ü' } },
      );
      expect(res.id).toBe('abc 1');
      expect(res.query).toEqual({ include: ['a', 'b'], flag: 'true', q: 'x y&z=ü' });
      expect(res.caller).toBe('planning');
    });

    it('signed POST with a non-trivial JSON body round-trips', async () => {
      const body = { name: 'vm-01', nested: { list: [1, 2.5, null, 'ä'] }, dropped: undefined, n: 1e21, '10': 'int-key' };
      const res = await client.post<{ body: unknown }>('migration-center', '/migration-center/internal/things/echo', body);
      expect(res.body).toEqual(JSON.parse(JSON.stringify(body)));
    });

    it('signed POST with an empty object and without body both pass', async () => {
      await expect(client.post('migration-center', '/migration-center/internal/things/echo', {})).resolves.toBeDefined();
      await expect(client.post('migration-center', '/migration-center/internal/things/echo')).resolves.toBeDefined();
    });

    it('@Roles on an internal route is not evaluated (no user on service calls)', async () => {
      await expect(client.get('migration-center', '/migration-center/internal/things/roles/check'))
        .resolves.toEqual({ ok: 'roles-not-evaluated' });
    });

    it('non-2xx becomes a typed InternalServiceHttpError without query in the message', async () => {
      const err = await client
        .get('migration-center', '/migration-center/internal/does-not-exist', { query: { token: 'secret-value' } })
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(InternalServiceHttpError);
      expect((err as InternalServiceHttpError).status).toBe(404);
      expect((err as Error).message).not.toContain('secret-value');
    });

    it('timeout becomes InternalServiceTimeoutError', async () => {
      const err = await client
        .get('migration-center', '/migration-center/internal/things/slow/wait', { timeoutMs: 100 })
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(InternalServiceTimeoutError);
    });

    it('connection refused becomes InternalServiceUnavailableError', async () => {
      process.env['PWT_MS_DNS_INTERNAL_URL'] = 'http://127.0.0.1:1';
      const err = await client.get('dns', '/dns/internal/x').catch((e: unknown) => e);
      delete process.env['PWT_MS_DNS_INTERNAL_URL'];
      expect(err).toBeInstanceOf(InternalServiceUnavailableError);
    });

    it('rejects paths that would change the origin or carry their own query', async () => {
      await expect(client.get('migration-center', '//evil.example/x')).rejects.toThrow(/absolute path/);
      await expect(client.get('migration-center', '/x?a=1')).rejects.toThrow(/absolute path/);
      await expect(client.get('migration-center', 'relative')).rejects.toThrow(/absolute path/);
    });

    it('resolves default docker URLs and env overrides', () => {
      expect(client.resolveBaseUrl('risk-analysis')).toBe('http://risk-analysis:3116');
      expect(client.resolveBaseUrl('migration-center')).toBe(baseUrl);
      expect(() => client.resolveBaseUrl('nope')).toThrow(/Unknown internal service/);
    });
  });

  it('migration-center prefix options keep /health, /readiness, /metrics unprefixed (Docker healthcheck, Prometheus)', async () => {
    for (const path of ['/health', '/readiness', '/metrics']) {
      expect((await fetch(baseUrl + path)).status).toBe(200);
      expect((await fetch(baseUrl + '/migration-center' + path)).status).toBe(404);
    }
  });

  describe('guards on raw HTTP requests', () => {
    const p = '/migration-center/internal/things/abc';

    it('unsigned call to an internal route -> 401', async () => {
      const res = await fetch(baseUrl + p);
      expect(res.status).toBe(401);
    });

    it('unsigned call with a valid user JWT -> still 401 (JWT never substitutes HMAC)', async () => {
      const res = await fetch(baseUrl + p, { headers: { authorization: 'Bearer admin-token' } });
      expect(res.status).toBe(401);
    });

    it('signed call -> 200', async () => {
      const res = await fetch(baseUrl + p, { headers: signedHeaders('GET', p, '') });
      expect(res.status).toBe(200);
    });

    it('expired timestamp -> 401', async () => {
      const realNow = Date.now;
      const spy = jest.spyOn(Date, 'now').mockReturnValue(realNow() - SIGNATURE_MAX_AGE_MS - 5_000);
      const headers = signedHeaders('GET', p, '');
      spy.mockRestore();
      const res = await fetch(baseUrl + p, { headers });
      expect(res.status).toBe(401);
    });

    it('future timestamp (tampered header) -> 401', async () => {
      const headers = signedHeaders('GET', p, '');
      headers[INTERNAL_HEADER_TIMESTAMP] = String(Date.now() + 60_000);
      const res = await fetch(baseUrl + p, { headers });
      expect(res.status).toBe(401);
    });

    it('tampered body -> 401', async () => {
      const path = '/migration-center/internal/things/echo';
      const headers = signedHeaders('POST', path, JSON.stringify({ amount: 1 }));
      const res = await fetch(baseUrl + path, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ amount: 2 }),
      });
      expect(res.status).toBe(401);
    });

    it('tampered query -> 401', async () => {
      const headers = signedHeaders('GET', `${p}?scope=own`, '');
      const res = await fetch(`${baseUrl}${p}?scope=all`, { headers });
      expect(res.status).toBe(401);
    });

    it('replayed request (same nonce) -> second call 401', async () => {
      const headers = signedHeaders('GET', p, '');
      expect((await fetch(baseUrl + p, { headers })).status).toBe(200);
      expect((await fetch(baseUrl + p, { headers })).status).toBe(401);
    });

    it('gateway-signed request (valid signature, caller=gateway) -> 401', async () => {
      const res = await fetch(baseUrl + p, { headers: signedHeaders('GET', p, '', 'gateway') });
      expect(res.status).toBe(401);
    });

    it('@Public() + @InternalRoute() still requires HMAC', async () => {
      const path = '/migration-center/internal/public-attempt';
      expect((await fetch(baseUrl + path)).status).toBe(401);
      expect((await fetch(baseUrl + path, { headers: signedHeaders('GET', path, '') })).status).toBe(200);
    });

    it('normal route still requires a JWT (401 without, 200 with)', async () => {
      const path = '/migration-center/things/normal';
      expect((await fetch(baseUrl + path)).status).toBe(401);
      expect((await fetch(baseUrl + path, { headers: signedHeaders('GET', path, '') })).status).toBe(401);
      expect((await fetch(baseUrl + path, { headers: { authorization: 'Bearer viewer-token' } })).status).toBe(200);
    });

    it('normal route still evaluates roles (viewer -> 403, admin -> 200)', async () => {
      const path = '/migration-center/things/admin';
      expect((await fetch(baseUrl + path, { headers: { authorization: 'Bearer viewer-token' } })).status).toBe(403);
      expect((await fetch(baseUrl + path, { headers: { authorization: 'Bearer admin-token' } })).status).toBe(200);
    });
  });
});

describe('@InternalRoute() without InternalAuthModule', () => {
  it('fails at bootstrap instead of exposing an unprotected internal route', async () => {
    @InternalRoute()
    @Controller('internal/orphan')
    class OrphanController {
      @Get()
      get() { return { ok: true }; }
    }

    const savedSecret = process.env['PWT_MS_INTERNAL_AUTH_SECRET'];
    process.env['PWT_MS_INTERNAL_AUTH_SECRET'] = SECRET;
    try {
      const attempt = async () => {
        const moduleRef = await Test.createTestingModule({
          imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true })],
          controllers: [OrphanController],
        }).compile();
        const app = moduleRef.createNestApplication({ logger: false });
        await app.init();
        await app.close();
      };
      await expect(attempt()).rejects.toThrow(/InternalAuthService|dependencies/);
    } finally {
      process.env['PWT_MS_INTERNAL_AUTH_SECRET'] = savedSecret;
    }
  });
});
