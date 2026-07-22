import {
  CallHandler, ExecutionContext, Injectable, NestInterceptor,
} from '@nestjs/common';
import { Observable, tap, catchError, throwError } from 'rxjs';
import { NfLoggerService } from '../logger.service';

@Injectable()
export class LoggingInterceptor implements NestInterceptor {
  constructor(private readonly logger: NfLoggerService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const start = Date.now();
    const req = context.switchToHttp().getRequest<{ method: string; url: string; correlationId?: string }>();
    const handler = context.getHandler().name;
    const cls = context.getClass().name;

    return next.handle().pipe(
      tap(() => {
        this.logger.debug(`${cls}.${handler} completed in ${Date.now() - start}ms`, {
          correlationId: req.correlationId,
          handler,
          class: cls,
          duration: Date.now() - start,
        });
      }),
      catchError((err: Error) => {
        this.logger.error(`${cls}.${handler} threw after ${Date.now() - start}ms`, err, {
          correlationId: req.correlationId,
          handler,
          class: cls,
        });
        return throwError(() => err);
      }),
    );
  }
}
