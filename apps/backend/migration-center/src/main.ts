import { initTelemetry } from '@pwt-ms/tracing';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe, Logger } from '@nestjs/common';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import helmet from 'helmet';
import compression from 'compression';
import { AppModule } from './app.module';
import { NfLoggerService, AllExceptionsFilter } from '@pwt-ms/logger';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  // ADR-010: every route of a service starts with the service name, because
  // the gateway forwards /proxy/<service>/<rest> as /<service>/<rest>.
  // migration-center hosts several controllers, so they get a global prefix.
  // health/readiness (packages/health) and metrics (packages/metrics) stay
  // unprefixed: Docker healthchecks call http://localhost:3119/health and
  // Prometheus scrapes migration-center:3119/metrics directly.
  app.setGlobalPrefix('migration-center', { exclude: ['health', 'readiness', 'metrics'] });
  const logger = app.get(NfLoggerService);
  app.useLogger(logger);
  app.useGlobalFilters(new AllExceptionsFilter(logger));

  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        frameSrc: ["'none'"] } },
    hsts: { maxAge: 31536000, includeSubDomains: true, preload: true },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    frameguard: { action: 'deny' },
    hidePoweredBy: true,
    noSniff: true,
    xssFilter: true }));

  const origins = (process.env['PWT_MS_CORS_ORIGINS'] ?? '').split(',').filter(Boolean);
  app.enableCors({
    origin: origins.length > 0 ? origins : false,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-ID', 'X-Correlation-ID'],
    exposedHeaders: ['X-Request-ID'] });

  app.use(compression());

  app.useGlobalPipes(new ValidationPipe({
    whitelist: true,
    transform: true,
    forbidNonWhitelisted: true,
    stopAtFirstError: false }));

  if (process.env['NODE_ENV'] !== 'production') {
    const config = new DocumentBuilder()
      .setTitle('ProWinTech Migration Suite — Migration Center')
      .setVersion('1.0')
      .addBearerAuth()
      .build();
    SwaggerModule.setup('api/docs', app, SwaggerModule.createDocument(app, config));
  }

  app.enableShutdownHooks();
  const port = Number(process.env['PWT_MS_MIGRATION_CENTER_PORT'] ?? 3119);
  await app.listen(port, '0.0.0.0');
  Logger.log('Migration Center service running on port ' + port, 'Bootstrap');
}

initTelemetry('@pwt-ms/migration-center');
bootstrap().catch((err: unknown) => {
  const logger = new Logger('Bootstrap');
  logger.error('Failed to start Migration Center service', err instanceof Error ? err.stack : String(err));
  process.exit(1);
});
