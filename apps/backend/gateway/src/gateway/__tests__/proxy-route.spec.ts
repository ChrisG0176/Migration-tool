import { resolveProxyRoute, rawQueryString, SERVICE_PORTS, PUBLIC_PROXY_PATHS } from '../proxy-route';

describe('resolveProxyRoute (ADR-010 / ADR-003)', () => {
  it('keeps the service segment for a normal service: /proxy/validation/summary -> /validation/summary', () => {
    expect(resolveProxyRoute('validation', '/proxy/validation/summary')).toEqual({
      ok: true, service: 'validation', port: 3115, forwardPath: '/validation/summary', isPublic: false,
    });
  });

  it('keeps nested paths and ids', () => {
    const r = resolveProxyRoute('hyperv-migration', '/proxy/hyperv-migration/plans/123/steps');
    expect(r).toMatchObject({ ok: true, forwardPath: '/hyperv-migration/plans/123/steps', port: 3113 });
  });

  it('forwards migration-center to its global prefix: /proxy/migration-center/hyperv-inventory -> /migration-center/hyperv-inventory', () => {
    expect(resolveProxyRoute('migration-center', '/proxy/migration-center/hyperv-inventory')).toEqual({
      ok: true, service: 'migration-center', port: 3119, forwardPath: '/migration-center/hyperv-inventory', isPublic: false,
    });
  });

  it('forwards the bare service path: /proxy/topology -> /topology', () => {
    expect(resolveProxyRoute('topology', '/proxy/topology')).toMatchObject({ ok: true, forwardPath: '/topology' });
    expect(resolveProxyRoute('topology', '/proxy/topology/')).toMatchObject({ ok: true, forwardPath: '/topology/' });
  });

  it('returns 404 for an unknown service', () => {
    expect(resolveProxyRoute('unknown-service', '/proxy/unknown-service/x')).toEqual({
      ok: false, status: 404, error: 'Unknown service: unknown-service',
    });
  });

  it('does not treat Object.prototype keys or the gateway itself as services', () => {
    for (const svc of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'gateway']) {
      expect(resolveProxyRoute(svc, `/proxy/${svc}/x`)).toMatchObject({ ok: false, status: 404 });
    }
  });

  it('knows all 19 proxied services', () => {
    expect(Object.keys(SERVICE_PORTS)).toHaveLength(19);
  });

  describe('internal paths are never proxied (404)', () => {
    const variants = [
      '/proxy/migration-center/internal/credentials/1/secret',
      '/proxy/migration-center/internal',
      '/proxy/migration-center/internal/',
      '/proxy/migration-center/INTERNAL/credentials/1/secret',
      '/proxy/migration-center/Internal/x',
      '/proxy/migration-center/%69nternal/x',
      '/proxy/migration-center/%49NTERNAL/x',
      '/proxy/migration-center//internal/x',
      '/proxy/migration-center/./internal/x',
      '/proxy/migration-center/foo/../internal/x',
      '/proxy/migration-center/foo/%2e%2e/internal/x',
      '/proxy/migration-center/foo/..%2finternal/x',
      '/proxy/migration-center/internal%2fcredentials',
      '/proxy/validation/internal/anything',
    ];
    it.each(variants)('%s -> 404', (path) => {
      const service = path.split('/')[2];
      expect(resolveProxyRoute(service, path)).toMatchObject({ ok: false, status: 404 });
    });

    it('a later segment named "internal" is a normal resource path', () => {
      expect(resolveProxyRoute('dns', '/proxy/dns/zones/internal')).toMatchObject({
        ok: true, forwardPath: '/dns/zones/internal',
      });
    });
  });

  it('rejects paths that normalise outside the service namespace (400)', () => {
    expect(resolveProxyRoute('validation', '/proxy/validation/../auth/users')).toMatchObject({ ok: false, status: 400 });
    expect(resolveProxyRoute('validation', '/proxy/validation/%2e%2e/health')).toMatchObject({ ok: false, status: 400 });
  });

  it('rejects malformed percent-encoding (400)', () => {
    expect(resolveProxyRoute('validation', '/proxy/validation/%E0%A4%A')).toMatchObject({ ok: false, status: 400 });
  });

  describe('public paths', () => {
    it('lists exactly /health and /metrics', () => {
      expect([...PUBLIC_PROXY_PATHS]).toEqual(['/health', '/metrics']);
    });

    it.each([
      ['/proxy/validation/health', '/health'],
      ['/proxy/validation/health/', '/health'],
      ['/proxy/migration-center/health', '/health'],
      ['/proxy/migration-center/metrics', '/metrics'],
    ])('%s is public and forwarded unprefixed as %s', (path, forward) => {
      const service = path.split('/')[2];
      expect(resolveProxyRoute(service, path)).toMatchObject({ ok: true, isPublic: true, forwardPath: forward });
    });

    it.each([
      '/proxy/validation/healthz',
      '/proxy/validation/health-report',
      '/proxy/validation/health/../summary',
      '/proxy/validation/metrics-export',
      '/proxy/validation/readiness',
      '/proxy/validation/HEALTH',
    ])('%s is NOT public (requires JWT)', (path) => {
      expect(resolveProxyRoute('validation', path)).toMatchObject({ isPublic: false });
    });
  });
});

describe('rawQueryString', () => {
  it('returns the query verbatim including the "?"', () => {
    expect(rawQueryString('/proxy/a/b?x=1&y=%20z')).toBe('?x=1&y=%20z');
  });
  it('returns empty string without query or originalUrl', () => {
    expect(rawQueryString('/proxy/a/b')).toBe('');
    expect(rawQueryString(undefined)).toBe('');
  });
});
