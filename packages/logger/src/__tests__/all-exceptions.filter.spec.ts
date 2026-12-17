import { HttpException, HttpStatus } from '@nestjs/common';
import { AllExceptionsFilter } from '../filters/all-exceptions.filter';
import { NfLoggerService } from '../logger.service';

function makeHost(overrides: {
  method?: string;
  url?: string;
  correlationId?: string;
  requestId?: string;
  statusFn?: jest.Mock;
}) {
  const { method = 'GET', url = '/test', correlationId, requestId, statusFn } = overrides;
  const jsonFn = jest.fn();
  const statusChain = { json: jsonFn };
  const statusMock = statusFn ?? jest.fn().mockReturnValue(statusChain);

  return {
    host: {
      switchToHttp: () => ({
        getRequest: () => ({ method, url, correlationId, requestId }),
        getResponse: () => ({ status: statusMock }),
      }),
    } as any,
    statusMock,
    jsonFn,
  };
}

function makeLogger() {
  return {
    error: jest.fn(),
    warn: jest.fn(),
    log: jest.fn(),
    debug: jest.fn(),
    verbose: jest.fn(),
    fatal: jest.fn(),
    audit: jest.fn(),
    security: jest.fn(),
    child: jest.fn(),
    withCorrelationId: jest.fn(),
    withRequestId: jest.fn(),
  } as unknown as NfLoggerService;
}

describe('AllExceptionsFilter', () => {
  let filter: AllExceptionsFilter;
  let logger: ReturnType<typeof makeLogger>;

  beforeEach(() => {
    logger = makeLogger();
    filter = new AllExceptionsFilter(logger);
  });

  it('should be defined', () => {
    expect(filter).toBeDefined();
  });

  describe('HttpException handling', () => {
    it('should use HttpException status and message', () => {
      const exception = new HttpException('Not found', HttpStatus.NOT_FOUND);
      const { host, statusMock, jsonFn } = makeHost({});
      filter.catch(exception, host);
      expect(statusMock).toHaveBeenCalledWith(404);
      expect(jsonFn).toHaveBeenCalledWith(expect.objectContaining({
        statusCode: 404,
        message: 'Not found',
      }));
    });

    it('preserves validation message arrays from the HttpException response', () => {
      const exception = new HttpException({
        statusCode: 400,
        message: ['name must be a string', 'host must be defined'],
        error: 'Bad Request',
      }, HttpStatus.BAD_REQUEST);
      const { host, jsonFn } = makeHost({});

      filter.catch(exception, host);

      expect(jsonFn).toHaveBeenCalledWith(expect.objectContaining({
        statusCode: 400,
        message: ['name must be a string', 'host must be defined'],
      }));
    });

    it('should call logger.warn for 4xx exceptions', () => {
      const exception = new HttpException('Unauthorized', HttpStatus.UNAUTHORIZED);
      const { host } = makeHost({});
      filter.catch(exception, host);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('401'),
        expect.any(Object),
      );
      expect(logger.error).not.toHaveBeenCalled();
    });

    it('should call logger.error for 5xx exceptions', () => {
      const exception = new HttpException('Server error', HttpStatus.INTERNAL_SERVER_ERROR);
      const { host } = makeHost({});
      filter.catch(exception, host);
      expect(logger.error).toHaveBeenCalled();
      expect(logger.warn).not.toHaveBeenCalled();
    });
  });

  describe('Non-HTTP exception handling', () => {
    it('should default to 500 for unknown exceptions', () => {
      const exception = new Error('Unexpected failure');
      const { host, statusMock, jsonFn } = makeHost({});
      filter.catch(exception, host);
      expect(statusMock).toHaveBeenCalledWith(500);
      expect(jsonFn).toHaveBeenCalledWith(expect.objectContaining({
        statusCode: 500,
        message: 'Internal server error',
      }));
    });

    it('should call logger.error for non-HTTP exceptions', () => {
      const exception = new Error('crash');
      const { host } = makeHost({});
      filter.catch(exception, host);
      expect(logger.error).toHaveBeenCalled();
    });

    it('should handle non-Error thrown values', () => {
      const { host, statusMock } = makeHost({});
      filter.catch('string exception', host);
      expect(statusMock).toHaveBeenCalledWith(500);
    });
  });

  describe('Response JSON shape', () => {
    it('should include correlationId and requestId from request', () => {
      const exception = new HttpException('Bad Request', 400);
      const { host, jsonFn } = makeHost({ correlationId: 'cid-1', requestId: 'rid-1' });
      filter.catch(exception, host);
      expect(jsonFn).toHaveBeenCalledWith(expect.objectContaining({
        correlationId: 'cid-1',
        requestId: 'rid-1',
        path: '/test',
      }));
    });

    it('should include a timestamp in ISO format', () => {
      const exception = new HttpException('Forbidden', 403);
      const { host, jsonFn } = makeHost({});
      filter.catch(exception, host);
      const call = jsonFn.mock.calls[0][0];
      expect(new Date(call.timestamp).toISOString()).toBe(call.timestamp);
    });

    it('should include the request path', () => {
      const exception = new HttpException('Not Found', 404);
      const { host, jsonFn } = makeHost({ url: '/api/missing' });
      filter.catch(exception, host);
      expect(jsonFn).toHaveBeenCalledWith(expect.objectContaining({ path: '/api/missing' }));
    });
  });
});
