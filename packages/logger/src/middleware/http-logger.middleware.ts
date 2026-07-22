import { Injectable, NestMiddleware } from '@nestjs/common';
import { type Request, type Response, type NextFunction } from 'express';
import { NfLoggerService } from '../logger.service';

@Injectable()
export class HttpLoggerMiddleware implements NestMiddleware {
  constructor(private readonly logger: NfLoggerService) {}

  use(req: Request, res: Response, next: NextFunction): void {
    const start = Date.now();
    const { method, originalUrl, ip } = req;
    const correlationId = req.correlationId ?? req.headers['x-correlation-id'] as string;
    const requestId = req.requestId ?? req.headers['x-request-id'] as string;

    res.on('finish', () => {
      const duration = Date.now() - start;
      const { statusCode } = res;
      const log = this.logger.child({ correlationId, requestId, http: true });

      const logFn = statusCode >= 500
        ? 'error'
        : statusCode >= 400
        ? 'warn'
        : 'log';

      log[logFn](
        `${method} ${originalUrl} ${statusCode} ${duration}ms`,
        { method, url: originalUrl, statusCode, duration, ip, correlationId, requestId },
      );
    });

    next();
  }
}
