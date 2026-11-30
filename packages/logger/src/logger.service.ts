import { Injectable, LoggerService, Optional, Scope } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import pino, { type Logger as PinoLogger, type LogFn } from 'pino';

export type LogLevel = 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal';

export interface LogContext {
  correlationId?: string;
  requestId?: string;
  userId?: string;
  service?: string;
  [key: string]: unknown;
}

@Injectable({ scope: Scope.DEFAULT })
export class NfLoggerService implements LoggerService {
  private readonly pino: PinoLogger;

  constructor(
    @Optional() private readonly config?: ConfigService,
    @Optional() private readonly context?: string,
    @Optional() private readonly bindings?: LogContext,
  ) {
    const isDev = (config?.get('NODE_ENV') ?? process.env['NODE_ENV']) !== 'production';
    const level: LogLevel = (config?.get('PWT_MS_LOG_LEVEL') ?? process.env['PWT_MS_LOG_LEVEL'] ?? (isDev ? 'debug' : 'info')) as LogLevel;

    this.pino = pino({
      level,
      base: {
        service: config?.get('PWT_MS_SERVICE_NAME') ?? process.env['PWT_MS_SERVICE_NAME'] ?? 'pwt-migration',
        pid: process.pid,
        ...bindings,
      },
      serializers: {
        err: pino.stdSerializers.err,
        error: pino.stdSerializers.err,
        req: pino.stdSerializers.req,
        res: pino.stdSerializers.res,
      },
      formatters: {
        level(label) { return { level: label }; },
      },
      timestamp: pino.stdTimeFunctions.isoTime,
      ...(isDev
        ? { transport: { target: 'pino-pretty', options: { colorize: true, translateTime: 'HH:MM:ss', ignore: 'pid,hostname' } } }
        : {}),
    });
  }

  child(bindings: LogContext): NfLoggerService {
    const childLogger = Object.create(NfLoggerService.prototype) as NfLoggerService;
    (childLogger as unknown as { pino: PinoLogger }).pino = this.pino.child(bindings);
    return childLogger;
  }

  withCorrelationId(correlationId: string): NfLoggerService {
    return this.child({ correlationId });
  }

  withRequestId(requestId: string = randomUUID()): NfLoggerService {
    return this.child({ requestId });
  }

  log(message: string, ...optionalParams: unknown[]): void {
    const ctx = this.extractContext(optionalParams);
    this.pino.info(ctx, message);
  }

  error(message: string, ...optionalParams: unknown[]): void {
    const ctx = this.extractContext(optionalParams);
    const err = optionalParams.find((p) => p instanceof Error);
    if (err instanceof Error) {
      this.pino.error({ ...ctx, err }, message);
    } else {
      this.pino.error(ctx, message);
    }
  }

  warn(message: string, ...optionalParams: unknown[]): void {
    const ctx = this.extractContext(optionalParams);
    this.pino.warn(ctx, message);
  }

  debug(message: string, ...optionalParams: unknown[]): void {
    const ctx = this.extractContext(optionalParams);
    this.pino.debug(ctx, message);
  }

  verbose(message: string, ...optionalParams: unknown[]): void {
    const ctx = this.extractContext(optionalParams);
    this.pino.trace(ctx, message);
  }

  fatal(message: string, ...optionalParams: unknown[]): void {
    const ctx = this.extractContext(optionalParams);
    this.pino.fatal(ctx, message);
  }

  audit(event: string, data: Record<string, unknown>): void {
    this.pino.info({ ...data, audit: true, event }, `AUDIT: ${event}`);
  }

  security(event: string, data: Record<string, unknown>): void {
    this.pino.warn({ ...data, security: true, event }, `SECURITY: ${event}`);
  }

  private extractContext(params: unknown[]): Record<string, unknown> {
    const ctx: Record<string, unknown> = {};
    if (this.context) ctx['context'] = this.context;
    params.forEach((p) => {
      if (p && typeof p === 'object' && !(p instanceof Error)) {
        Object.assign(ctx, p as Record<string, unknown>);
      } else if (typeof p === 'string') {
        ctx['context'] = p;
      }
    });
    return ctx;
  }
}

export class NfLogger {
  private static _instance: NfLoggerService | null = null;

  static get instance(): NfLoggerService {
    if (!this._instance) this._instance = new NfLoggerService();
    return this._instance;
  }

  static forContext(context: string, bindings?: LogContext): NfLoggerService {
    return new NfLoggerService(undefined, context, { context, ...bindings });
  }
}
