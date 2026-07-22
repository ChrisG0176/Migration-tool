import { HttpLoggerMiddleware } from '../middleware/http-logger.middleware';
import { NfLoggerService } from '../logger.service';

const mockLog = jest.fn();
const mockWarn = jest.fn();
const mockError = jest.fn();
const mockChild = jest.fn();

const mockLogger = {
  log: mockLog,
  warn: mockWarn,
  error: mockError,
  child: mockChild,
} as unknown as NfLoggerService;

function makeChildLogger(logFn: jest.Mock) {
  return { log: logFn, warn: logFn, error: logFn };
}

function makeReq(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    method: 'GET',
    originalUrl: '/api/test',
    ip: '127.0.0.1',
    correlationId: 'corr-123',
    requestId: 'req-456',
    headers: {},
    ...overrides,
  };
}

function makeRes(statusCode = 200): { statusCode: number; on: jest.Mock; _emit: (event: string) => void } {
  const handlers: Record<string, () => void> = {};
  return {
    statusCode,
    on: jest.fn((event: string, handler: () => void) => { handlers[event] = handler; }),
    _emit: (event: string) => handlers[event]?.(),
  };
}

describe('HttpLoggerMiddleware', () => {
  let middleware: HttpLoggerMiddleware;

  beforeEach(() => {
    jest.clearAllMocks();
    middleware = new HttpLoggerMiddleware(mockLogger);
  });

  it('should be defined', () => {
    expect(middleware).toBeDefined();
  });

  it('calls next() immediately', () => {
    const next = jest.fn();
    const req = makeReq();
    const res = makeRes();
    middleware.use(req as any, res as any, next);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('registers a "finish" listener on res', () => {
    const next = jest.fn();
    const res = makeRes();
    middleware.use(makeReq() as any, res as any, next);
    expect(res.on).toHaveBeenCalledWith('finish', expect.any(Function));
  });

  it('logs with log() for 2xx status codes', () => {
    const childLogger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
    mockChild.mockReturnValue(childLogger);
    const next = jest.fn();
    const res = makeRes(200);
    middleware.use(makeReq() as any, res as any, next);
    res._emit('finish');
    expect(childLogger.log).toHaveBeenCalledWith(
      expect.stringContaining('GET /api/test 200'),
      expect.any(Object),
    );
  });

  it('logs with warn() for 4xx status codes', () => {
    const childLogger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
    mockChild.mockReturnValue(childLogger);
    const next = jest.fn();
    const res = makeRes(404);
    middleware.use(makeReq() as any, res as any, next);
    res._emit('finish');
    expect(childLogger.warn).toHaveBeenCalledWith(
      expect.stringContaining('404'),
      expect.any(Object),
    );
  });

  it('logs with error() for 5xx status codes', () => {
    const childLogger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
    mockChild.mockReturnValue(childLogger);
    const next = jest.fn();
    const res = makeRes(500);
    middleware.use(makeReq() as any, res as any, next);
    res._emit('finish');
    expect(childLogger.error).toHaveBeenCalledWith(
      expect.stringContaining('500'),
      expect.any(Object),
    );
  });

  it('falls back to headers when correlationId not on request', () => {
    const childLogger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
    mockChild.mockReturnValue(childLogger);
    const next = jest.fn();
    const req = makeReq({ correlationId: undefined, headers: { 'x-correlation-id': 'header-corr' } });
    const res = makeRes(200);
    middleware.use(req as any, res as any, next);
    res._emit('finish');
    expect(mockChild).toHaveBeenCalledWith(
      expect.objectContaining({ correlationId: 'header-corr' }),
    );
  });

  it('falls back to headers when requestId not on request', () => {
    const childLogger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
    mockChild.mockReturnValue(childLogger);
    const next = jest.fn();
    const req = makeReq({ requestId: undefined, headers: { 'x-request-id': 'header-req' } });
    const res = makeRes(200);
    middleware.use(req as any, res as any, next);
    res._emit('finish');
    expect(mockChild).toHaveBeenCalledWith(
      expect.objectContaining({ requestId: 'header-req' }),
    );
  });
});
