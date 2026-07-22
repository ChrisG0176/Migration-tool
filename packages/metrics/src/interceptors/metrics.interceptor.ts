import {
  CallHandler, ExecutionContext, Injectable, NestInterceptor,
} from '@nestjs/common';
import { Observable, tap, catchError, throwError } from 'rxjs';
import { MetricsService } from '../metrics.service';

@Injectable()
export class MetricsInterceptor implements NestInterceptor {
  constructor(private readonly metrics: MetricsService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<{ method: string; route?: { path: string }; url: string }>();
    const { method } = req;
    const route = req.route?.path ?? req.url.split('?')[0];
    const start = process.hrtime.bigint();

    this.metrics.httpRequestsInFlight.inc({ method });

    return next.handle().pipe(
      tap(() => {
        const res = context.switchToHttp().getResponse<{ statusCode: number }>();
        const ns = Number(process.hrtime.bigint() - start);
        this.metrics.observeHttpRequest(method, route, res.statusCode, ns / 1e9);
        this.metrics.httpRequestsInFlight.dec({ method });
      }),
      catchError((err: unknown) => {
        const ns = Number(process.hrtime.bigint() - start);
        this.metrics.observeHttpRequest(method, route, 500, ns / 1e9);
        this.metrics.httpRequestsInFlight.dec({ method });
        return throwError(() => err);
      }),
    );
  }
}
