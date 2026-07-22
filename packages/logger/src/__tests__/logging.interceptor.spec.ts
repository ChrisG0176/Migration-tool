import { of, throwError as rxThrowError } from 'rxjs';
import { LoggingInterceptor } from '../interceptors/logging.interceptor';
import { NfLoggerService } from '../logger.service';

function makeContext(method = 'GET', url = '/test', correlationId?: string) {
  return {
    switchToHttp: () => ({
      getRequest: () => ({ method, url, correlationId }),
    }),
    getHandler: () => ({ name: 'testHandler' }),
    getClass: () => ({ name: 'TestController' }),
  } as any;
}

function makeLogger() {
  return {
    debug: jest.fn(),
    error: jest.fn(),
    log: jest.fn(),
    warn: jest.fn(),
    verbose: jest.fn(),
    fatal: jest.fn(),
    audit: jest.fn(),
    security: jest.fn(),
    child: jest.fn(),
    withCorrelationId: jest.fn(),
    withRequestId: jest.fn(),
  } as unknown as NfLoggerService;
}

describe('LoggingInterceptor', () => {
  let interceptor: LoggingInterceptor;
  let logger: ReturnType<typeof makeLogger>;

  beforeEach(() => {
    logger = makeLogger();
    interceptor = new LoggingInterceptor(logger);
  });

  it('should be defined', () => {
    expect(interceptor).toBeDefined();
  });

  it('should call logger.debug on successful handler completion', (done) => {
    const ctx = makeContext();
    const next = { handle: () => of({ result: 'ok' }) };

    interceptor.intercept(ctx, next).subscribe({
      next: () => {
        expect(logger.debug).toHaveBeenCalledWith(
          expect.stringContaining('TestController.testHandler'),
          expect.any(Object),
        );
        done();
      },
    });
  });

  it('should pass through the handler return value unchanged', (done) => {
    const ctx = makeContext();
    const returnValue = { data: 'some data' };
    const next = { handle: () => of(returnValue) };

    interceptor.intercept(ctx, next).subscribe({
      next: (value) => {
        expect(value).toBe(returnValue);
        done();
      },
    });
  });

  it('should call logger.error and re-throw on handler error', (done) => {
    const ctx = makeContext();
    const err = new Error('handler exploded');
    const next = { handle: () => rxThrowError(() => err) };

    interceptor.intercept(ctx, next).subscribe({
      error: (thrown) => {
        expect(thrown).toBe(err);
        expect(logger.error).toHaveBeenCalledWith(
          expect.stringContaining('TestController.testHandler'),
          err,
          expect.any(Object),
        );
        done();
      },
    });
  });

  it('should include duration in debug log', (done) => {
    const ctx = makeContext();
    const next = { handle: () => of(null) };

    interceptor.intercept(ctx, next).subscribe({
      next: () => {
        const callArg = (logger.debug as jest.Mock).mock.calls[0][0] as string;
        expect(callArg).toMatch(/\d+ms/);
        done();
      },
    });
  });

  it('should include correlationId in debug bindings when present', (done) => {
    const ctx = makeContext('GET', '/api', 'my-corr-id');
    const next = { handle: () => of('data') };

    interceptor.intercept(ctx, next).subscribe({
      next: () => {
        expect(logger.debug).toHaveBeenCalledWith(
          expect.any(String),
          expect.objectContaining({ correlationId: 'my-corr-id' }),
        );
        done();
      },
    });
  });
});
