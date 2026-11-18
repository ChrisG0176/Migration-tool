// ADR-010 / ADR-003: gateway path forwarding through GatewayService.proxyRequest
import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { InternalAuthService } from '@pwt-ms/internal-auth';
import { GatewayService } from '../gateway.service';

jest.mock('jwks-rsa', () => {
  const client = jest.fn().mockReturnValue({ getSigningKey: jest.fn() });
  (client as any).default = client;
  return { __esModule: true, default: client };
});

jest.mock('jsonwebtoken', () => ({ verify: jest.fn() }));

const axiosRequest = jest.fn();
const signRequest = jest.fn();

function makeReq(
  path: string,
  opts: { originalUrl?: string; headers?: Record<string, string>; method?: string; body?: unknown } = {},
): any {
  return {
    method: opts.method ?? 'GET',
    path,
    originalUrl: opts.originalUrl ?? path,
    headers: { ...(opts.headers ?? {}) },
    body: opts.body ?? {},
    query: {},
  };
}

function makeRes(): any {
  const res: any = { setHeader: jest.fn() };
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
}

describe('GatewayService.proxyRequest() forwarding (ADR-010)', () => {
  let svc: GatewayService;

  beforeEach(async () => {
    jest.clearAllMocks();
    signRequest.mockReturnValue({
      'x-nf-signature': 'sig', 'x-nf-timestamp': '1', 'x-nf-service': 'gateway', 'x-nf-nonce': 'n',
    });
    axiosRequest.mockResolvedValue({ status: 200, headers: {}, data: { pipe: jest.fn() } });
    const jwt = require('jsonwebtoken');
    jwt.verify.mockImplementation((t: string, _g: unknown, _o: unknown, cb: Function) => {
      if (t === 'good') cb(null, { sub: 'u1', email: 'u1@example.test', realm_access: { roles: ['viewer'] } });
      else cb(new Error('bad'), null);
    });

    const moduleRef = await Test.createTestingModule({
      providers: [
        GatewayService,
        { provide: ConfigService, useValue: { get: jest.fn(), getOrThrow: jest.fn().mockReturnValue('http://kc/jwks') } },
        { provide: HttpService, useValue: { axiosRef: { request: axiosRequest } } },
        { provide: InternalAuthService, useValue: { signRequest } },
      ],
    }).compile();
    svc = moduleRef.get(GatewayService);
    svc.onModuleInit();
  });

  it('normal service: /proxy/validation/summary is forwarded as /validation/summary', async () => {
    const res = makeRes();
    await svc.proxyRequest('validation', makeReq('/proxy/validation/summary', { headers: { authorization: 'Bearer good' } }), res);
    expect(axiosRequest).toHaveBeenCalledWith(expect.objectContaining({
      url: 'http://validation:3115/validation/summary',
      headers: expect.objectContaining({ host: 'validation:3115' }),
    }));
    expect(res.status).toHaveBeenCalledWith(200);
  });

  it('migration-center: /proxy/migration-center/hyperv-inventory is forwarded as /migration-center/hyperv-inventory', async () => {
    await svc.proxyRequest(
      'migration-center',
      makeReq('/proxy/migration-center/hyperv-inventory', { headers: { authorization: 'Bearer good' } }),
      makeRes(),
    );
    expect(axiosRequest).toHaveBeenCalledWith(expect.objectContaining({
      url: 'http://migration-center:3119/migration-center/hyperv-inventory',
    }));
  });

  it('unknown service -> 404, nothing forwarded', async () => {
    const res = makeRes();
    await svc.proxyRequest('nope', makeReq('/proxy/nope/x', { headers: { authorization: 'Bearer good' } }), res);
    expect(res.status).toHaveBeenCalledWith(404);
    expect(axiosRequest).not.toHaveBeenCalled();
  });

  it.each([
    '/proxy/migration-center/internal/credentials/1/secret',
    '/proxy/migration-center/INTERNAL/credentials/1/secret',
    '/proxy/migration-center/%69nternal/x',
    '/proxy/migration-center/a/../internal/x',
  ])('internal path %s -> 404 even with a valid JWT, nothing forwarded or signed', async (path) => {
    const res = makeRes();
    await svc.proxyRequest('migration-center', makeReq(path, { headers: { authorization: 'Bearer good' } }), res);
    expect(res.status).toHaveBeenCalledWith(404);
    expect(axiosRequest).not.toHaveBeenCalled();
    expect(signRequest).not.toHaveBeenCalled();
  });

  it('internal path without JWT is 404 (not 401) - existence is not revealed', async () => {
    const res = makeRes();
    await svc.proxyRequest('migration-center', makeReq('/proxy/migration-center/internal/x'), res);
    expect(res.status).toHaveBeenCalledWith(404);
  });

  it('public path /proxy/<svc>/health: no JWT needed, forwarded unprefixed to /health', async () => {
    const res = makeRes();
    await svc.proxyRequest('migration-center', makeReq('/proxy/migration-center/health'), res);
    expect(axiosRequest).toHaveBeenCalledWith(expect.objectContaining({ url: 'http://migration-center:3119/health' }));
    expect(res.status).toHaveBeenCalledWith(200);
  });

  it('public path /proxy/<svc>/metrics is forwarded unprefixed to /metrics', async () => {
    await svc.proxyRequest('validation', makeReq('/proxy/validation/metrics'), makeRes());
    expect(axiosRequest).toHaveBeenCalledWith(expect.objectContaining({ url: 'http://validation:3115/metrics' }));
  });

  it('a path that merely starts with "health" is not public (401 without JWT)', async () => {
    const res = makeRes();
    await svc.proxyRequest('validation', makeReq('/proxy/validation/healthz'), res);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(axiosRequest).not.toHaveBeenCalled();
  });

  it('non-public path without JWT -> 401', async () => {
    const res = makeRes();
    await svc.proxyRequest('validation', makeReq('/proxy/validation/summary'), res);
    expect(res.status).toHaveBeenCalledWith(401);
  });

  it('passes the raw query through and signs forwardPath+query with the canonical body', async () => {
    const req = makeReq('/proxy/planning/plans', {
      method: 'POST',
      originalUrl: '/proxy/planning/plans?page=2&filter=a%20b',
      headers: { authorization: 'Bearer good' },
      body: { name: 'p1' },
    });
    await svc.proxyRequest('planning', req, makeRes());
    expect(axiosRequest).toHaveBeenCalledWith(expect.objectContaining({
      url: 'http://planning:3118/planning/plans?page=2&filter=a%20b',
      data: { name: 'p1' },
    }));
    expect(axiosRequest.mock.calls[0][0]).not.toHaveProperty('params');
    expect(signRequest).toHaveBeenCalledWith('POST', '/planning/plans?page=2&filter=a%20b', '{"name":"p1"}', 'gateway');
  });

  it('GET with Express empty body {} signs an empty body', async () => {
    await svc.proxyRequest('planning', makeReq('/proxy/planning/plans', { headers: { authorization: 'Bearer good' } }), makeRes());
    expect(signRequest).toHaveBeenCalledWith('GET', '/planning/plans', '', 'gateway');
  });

  it('strips client-supplied x-nf-* and length headers; sets gateway identity headers', async () => {
    const req = makeReq('/proxy/validation/health', {
      headers: {
        'x-nf-user-roles': JSON.stringify(['admin']),
        'x-nf-service': 'migration-center',
        'X-NF-Signature': 'forged',
        'content-length': '999',
        'transfer-encoding': 'chunked',
        'x-request-id': 'r1',
      },
    });
    await svc.proxyRequest('validation', req, makeRes());
    const sent = axiosRequest.mock.calls[0][0].headers as Record<string, string>;
    expect(sent['x-nf-user-roles']).toBeUndefined();
    expect(sent['X-NF-Signature']).toBeUndefined();
    expect(sent['content-length']).toBeUndefined();
    expect(sent['transfer-encoding']).toBeUndefined();
    expect(sent['x-nf-service']).toBe('gateway');
    expect(sent['x-request-id']).toBe('r1');
  });

  it('sets x-nf-user-* from the verified JWT on authenticated paths (client value replaced)', async () => {
    const req = makeReq('/proxy/validation/summary', {
      headers: { authorization: 'Bearer good', 'x-nf-user-roles': JSON.stringify(['admin']) },
    });
    await svc.proxyRequest('validation', req, makeRes());
    const sent = axiosRequest.mock.calls[0][0].headers as Record<string, string>;
    expect(sent['x-nf-user-roles']).toBe(JSON.stringify(['viewer']));
    expect(sent['x-nf-user-id']).toBe('u1');
  });

  it('path traversal out of the service namespace -> 400', async () => {
    const res = makeRes();
    await svc.proxyRequest(
      'validation',
      makeReq('/proxy/validation/../auth/users', { headers: { authorization: 'Bearer good' } }),
      res,
    );
    expect(res.status).toHaveBeenCalledWith(400);
    expect(axiosRequest).not.toHaveBeenCalled();
  });
});
