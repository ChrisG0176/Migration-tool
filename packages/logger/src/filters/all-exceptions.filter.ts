import {
  ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus,
} from '@nestjs/common';
import { type Response } from 'express';
import { NfLoggerService } from '../logger.service';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  constructor(private readonly logger: NfLoggerService) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<{ method: string; url: string; correlationId?: string; requestId?: string }>();

    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;

    const message = exception instanceof HttpException
      ? (() => {
        const body = exception.getResponse();
        if (typeof body === 'string') return body;
        if (body && typeof body === 'object' && 'message' in body) {
          const responseMessage = (body as { message?: unknown }).message;
          if (typeof responseMessage === 'string' || Array.isArray(responseMessage)) return responseMessage;
        }
        return exception.message;
      })()
      : 'Internal server error';

    const correlationId = request.correlationId;
    const requestId = request.requestId;

    if (status >= 500) {
      this.logger.error(
        `Unhandled exception: ${message}`,
        exception instanceof Error ? exception : undefined,
        { correlationId, requestId, url: request.url, method: request.method, status },
      );
    } else {
      this.logger.warn(`HTTP ${status}: ${message}`, {
        correlationId, requestId, url: request.url, method: request.method, status,
      });
    }

    response.status(status).json({
      statusCode: status,
      message,
      correlationId,
      requestId,
      timestamp: new Date().toISOString(),
      path: request.url,
    });
  }
}
