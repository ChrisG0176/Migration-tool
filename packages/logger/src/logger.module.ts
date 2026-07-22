import { Global, MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NfLoggerService } from './logger.service';
import { CorrelationIdMiddleware } from './middleware/correlation-id.middleware';
import { HttpLoggerMiddleware } from './middleware/http-logger.middleware';
import { LoggingInterceptor } from './interceptors/logging.interceptor';
import { AllExceptionsFilter } from './filters/all-exceptions.filter';

@Global()
@Module({
  imports: [ConfigModule],
  providers: [NfLoggerService, CorrelationIdMiddleware, HttpLoggerMiddleware, LoggingInterceptor, AllExceptionsFilter],
  exports: [NfLoggerService, CorrelationIdMiddleware, HttpLoggerMiddleware, LoggingInterceptor, AllExceptionsFilter],
})
export class LoggerModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply(CorrelationIdMiddleware, HttpLoggerMiddleware)
      .forRoutes('*');
  }
}
