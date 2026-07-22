import { ConfigService } from '@nestjs/config';
import { NfLoggerService, NfLogger } from '../logger.service';

const mockConfigGet = jest.fn();
const mockConfigService = { get: mockConfigGet } as unknown as ConfigService;

// Silence output during tests
jest.mock('pino', () => {
  const mockChild = jest.fn().mockReturnThis();
  const mockLogger = {
    info: jest.fn(),
    error: jest.fn(),
    warn: jest.fn(),
    debug: jest.fn(),
    trace: jest.fn(),
    fatal: jest.fn(),
    child: mockChild,
  };
  const pino = jest.fn().mockReturnValue(mockLogger);
  (pino as jest.Mock & { stdSerializers: unknown; stdTimeFunctions: unknown }).stdSerializers = {
    err: jest.fn((err) => ({ message: err.message })),
    req: jest.fn(),
    res: jest.fn(),
  };
  (pino as jest.Mock & { stdSerializers: unknown; stdTimeFunctions: unknown }).stdTimeFunctions = {
    isoTime: jest.fn(),
  };
  return { __esModule: true, default: pino };
});

describe('NfLoggerService', () => {
  let service: NfLoggerService;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let pinoInstance: any;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockConfigGet.mockImplementation((key: string) => {
      if (key === 'NODE_ENV') return 'test';
      if (key === 'PWT_MS_LOG_LEVEL') return 'info';
      return undefined;
    });

    service = new NfLoggerService(mockConfigService);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    pinoInstance = (require('pino').default as jest.Mock).mock.results[0]?.value as any;
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('should call pino.info on log()', () => {
    service.log('test message');
    expect(pinoInstance?.info).toHaveBeenCalledWith(expect.any(Object), 'test message');
  });

  it('should call pino.error on error()', () => {
    service.error('error message');
    expect(pinoInstance?.error).toHaveBeenCalledWith(expect.any(Object), 'error message');
  });

  it('should include error object in pino.error call when Error is passed', () => {
    const err = new Error('boom');
    service.error('error message', err);
    expect(pinoInstance?.error).toHaveBeenCalledWith(
      expect.objectContaining({ err }),
      'error message',
    );
  });

  it('should call pino.warn on warn()', () => {
    service.warn('warning message');
    expect(pinoInstance?.warn).toHaveBeenCalledWith(expect.any(Object), 'warning message');
  });

  it('should call pino.debug on debug()', () => {
    service.debug('debug message');
    expect(pinoInstance?.debug).toHaveBeenCalledWith(expect.any(Object), 'debug message');
  });

  it('should call pino.trace on verbose()', () => {
    service.verbose('verbose message');
    expect(pinoInstance?.trace).toHaveBeenCalledWith(expect.any(Object), 'verbose message');
  });

  it('should call pino.fatal on fatal()', () => {
    service.fatal('fatal message');
    expect(pinoInstance?.fatal).toHaveBeenCalledWith(expect.any(Object), 'fatal message');
  });

  it('should include audit:true in audit() logs', () => {
    service.audit('USER_LOGIN', { userId: 'u1' });
    expect(pinoInstance?.info).toHaveBeenCalledWith(
      expect.objectContaining({ audit: true, event: 'USER_LOGIN', userId: 'u1' }),
      'AUDIT: USER_LOGIN',
    );
  });

  it('should include security:true in security() logs', () => {
    service.security('INVALID_TOKEN', { ip: '1.2.3.4' });
    expect(pinoInstance?.warn).toHaveBeenCalledWith(
      expect.objectContaining({ security: true, event: 'INVALID_TOKEN' }),
      'SECURITY: INVALID_TOKEN',
    );
  });

  it('child() should return a new NfLoggerService', () => {
    const child = service.child({ correlationId: 'abc-123' });
    expect(child).toBeInstanceOf(NfLoggerService);
  });

  it('withCorrelationId() should return a child logger', () => {
    const child = service.withCorrelationId('corr-456');
    expect(child).toBeInstanceOf(NfLoggerService);
  });

  it('withRequestId() should return a child logger', () => {
    const child = service.withRequestId('req-789');
    expect(child).toBeInstanceOf(NfLoggerService);
  });
});

describe('NfLogger static', () => {
  it('should return the same instance singleton', () => {
    const a = NfLogger.instance;
    const b = NfLogger.instance;
    expect(a).toBe(b);
  });

  it('forContext() should return a NfLoggerService', () => {
    const logger = NfLogger.forContext('TestContext');
    expect(logger).toBeInstanceOf(NfLoggerService);
  });
});
