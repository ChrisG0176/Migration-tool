import { CorrelationIdMiddleware, CORRELATION_ID_HEADER, REQUEST_ID_HEADER } from '../middleware/correlation-id.middleware';
import { type Request, type Response } from 'express';

function makeReq(headers: Record<string, string> = {}): Request {
  return {
    headers,
    correlationId: undefined,
    requestId: undefined,
  } as unknown as Request;
}

function makeRes(): Response & { _headers: Record<string, string> } {
  const headers: Record<string, string> = {};
  return {
    setHeader: (k: string, v: string) => { headers[k] = v; },
    _headers: headers,
  } as unknown as Response & { _headers: Record<string, string> };
}

describe('CorrelationIdMiddleware', () => {
  let middleware: CorrelationIdMiddleware;

  beforeEach(() => {
    middleware = new CorrelationIdMiddleware();
  });

  it('should be defined', () => {
    expect(middleware).toBeDefined();
  });

  it('should generate new correlationId when header is absent', () => {
    const req = makeReq();
    const res = makeRes();
    const next = jest.fn();
    middleware.use(req, res, next);
    expect(req.correlationId).toBeDefined();
    expect(req.correlationId).toMatch(/^[0-9a-f-]{36}$/);
    expect(next).toHaveBeenCalled();
  });

  it('should use existing x-correlation-id header when present', () => {
    const req = makeReq({ [CORRELATION_ID_HEADER]: 'existing-corr-id' });
    const res = makeRes();
    middleware.use(req, res, jest.fn());
    expect(req.correlationId).toBe('existing-corr-id');
  });

  it('should use existing x-request-id header when present', () => {
    const req = makeReq({ [REQUEST_ID_HEADER]: 'existing-req-id' });
    const res = makeRes();
    middleware.use(req, res, jest.fn());
    expect(req.requestId).toBe('existing-req-id');
  });

  it('should set response headers', () => {
    const req = makeReq();
    const res = makeRes();
    middleware.use(req, res, jest.fn());
    expect(res._headers[CORRELATION_ID_HEADER]).toBeDefined();
    expect(res._headers[REQUEST_ID_HEADER]).toBeDefined();
  });

  it('should echo back the same correlationId in response header', () => {
    const req = makeReq({ [CORRELATION_ID_HEADER]: 'my-corr' });
    const res = makeRes();
    middleware.use(req, res, jest.fn());
    expect(res._headers[CORRELATION_ID_HEADER]).toBe('my-corr');
  });

  it('should call next()', () => {
    const req = makeReq();
    const res = makeRes();
    const next = jest.fn();
    middleware.use(req, res, next);
    expect(next).toHaveBeenCalledTimes(1);
  });
});
