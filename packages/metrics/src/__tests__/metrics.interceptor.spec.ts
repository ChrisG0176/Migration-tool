import { of, throwError as rxThrowError } from 'rxjs';
import { MetricsInterceptor } from '../interceptors/metrics.interceptor';
import { MetricsService } from '../metrics.service';

function makeMockMetrics() {
  return {
    httpRequestsInFlight: { inc: jest.fn(), dec: jest.fn() },
    observeHttpRequest: jest.fn(),
    httpRequestsTotal: { inc: jest.fn() },
    httpRequestDuration: { observe: jest.fn() },
    httpRequestErrors: { inc: jest.fn() },
  } as unknown as MetricsService;
}

function makeContext(
  method = 'GET',
  url = '/api/test',
  routePath?: string,
  statusCode = 200,
) {
  return {
    switchToHttp: () => ({
      getRequest: () => ({
        method,
        url,
        ...(routePath ? { route: { path: routePath } } : {}),
      }),
      getResponse: () => ({ statusCode }),
    }),
  } as any;
}

describe('MetricsInterceptor', () => {
  let interceptor: MetricsInterceptor;
  let metrics: ReturnType<typeof makeMockMetrics>;

  beforeEach(() => {
    metrics = makeMockMetrics();
    interceptor = new MetricsInterceptor(metrics);
  });

  it('should be defined', () => {
    expect(interceptor).toBeDefined();
  });

  it('should increment httpRequestsInFlight on request start', (done) => {
    const ctx = makeContext();
    const next = { handle: () => of('response') };

    interceptor.intercept(ctx, next).subscribe({
      next: () => {
        expect(metrics.httpRequestsInFlight.inc).toHaveBeenCalledWith({ method: 'GET' });
        done();
      },
    });
  });

  it('should decrement httpRequestsInFlight on success', (done) => {
    const ctx = makeContext();
    const next = { handle: () => of('response') };

    interceptor.intercept(ctx, next).subscribe({
      next: () => {
        expect(metrics.httpRequestsInFlight.dec).toHaveBeenCalledWith({ method: 'GET' });
        done();
      },
    });
  });

  it('should call observeHttpRequest with correct status code on success', (done) => {
    const ctx = makeContext('POST', '/api/migrate', '/api/migrate', 201);
    const next = { handle: () => of('created') };

    interceptor.intercept(ctx, next).subscribe({
      next: () => {
        expect(metrics.observeHttpRequest).toHaveBeenCalledWith(
          'POST',
          '/api/migrate',
          201,
          expect.any(Number),
        );
        done();
      },
    });
  });

  it('should use route.path when available, falling back to url', (done) => {
    const ctx = makeContext('GET', '/api/users?page=1', '/api/users', 200);
    const next = { handle: () => of([]) };

    interceptor.intercept(ctx, next).subscribe({
      next: () => {
        expect(metrics.observeHttpRequest).toHaveBeenCalledWith(
          'GET',
          '/api/users',
          200,
          expect.any(Number),
        );
        done();
      },
    });
  });

  it('should strip query string from url when no route path', (done) => {
    const ctx = makeContext('GET', '/search?q=test', undefined, 200);
    const next = { handle: () => of([]) };

    interceptor.intercept(ctx, next).subscribe({
      next: () => {
        expect(metrics.observeHttpRequest).toHaveBeenCalledWith(
          'GET',
          '/search',
          200,
          expect.any(Number),
        );
        done();
      },
    });
  });

  it('should observe 500 and decrement in-flight on handler error', (done) => {
    const ctx = makeContext();
    const err = new Error('service down');
    const next = { handle: () => rxThrowError(() => err) };

    interceptor.intercept(ctx, next).subscribe({
      error: (thrown) => {
        expect(thrown).toBe(err);
        expect(metrics.observeHttpRequest).toHaveBeenCalledWith(
          'GET',
          '/api/test',
          500,
          expect.any(Number),
        );
        expect(metrics.httpRequestsInFlight.dec).toHaveBeenCalledWith({ method: 'GET' });
        done();
      },
    });
  });

  it('should pass through handler return value unchanged', (done) => {
    const ctx = makeContext();
    const returnValue = { id: 1, name: 'test' };
    const next = { handle: () => of(returnValue) };

    interceptor.intercept(ctx, next).subscribe({
      next: (value) => {
        expect(value).toBe(returnValue);
        done();
      },
    });
  });
});
