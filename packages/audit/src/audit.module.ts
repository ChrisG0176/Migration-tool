import { DynamicModule, Module, type ModuleMetadata, type Provider } from '@nestjs/common';
import { NfLoggerService } from '@pwt-ms/logger';
import { AUDIT_FAILURE_LOGGER, AUDIT_OPTIONS, AUDIT_SINKS } from './audit.constants';
import { AuditService } from './audit.service';
import type { AuditServiceOptions, AuditSink } from './audit.types';
import { LoggerSink } from './sinks/logger.sink';

export interface AuditModuleOptions extends AuditServiceOptions {
  /** Include the LoggerSink (default true). */
  loggerSink?: boolean;
  /** Additional ready-made sinks. */
  sinks?: AuditSink[];
  /** Register globally (default true), like LoggerModule. */
  isGlobal?: boolean;
}

export interface AuditModuleAsyncOptions extends AuditServiceOptions, Pick<ModuleMetadata, 'imports'> {
  loggerSink?: boolean;
  isGlobal?: boolean;
  inject?: Array<string | symbol | (abstract new (...args: never[]) => unknown) | (new (...args: never[]) => unknown)>;
  /** Builds extra sinks from injected deps, e.g. the phase-2 HTTP sink from InternalServiceClient. */
  useFactory: (...args: never[]) => AuditSink[] | Promise<AuditSink[]>;
}

/**
 * Requires `LoggerModule` (global in every service) for `NfLoggerService`.
 *
 *   imports: [AuditModule.forRoot()]                      // LoggerSink only
 *   imports: [AuditModule.forRootAsync({ inject: [X], useFactory: (x) => [new HttpAuditSink(x)] })]
 */
@Module({})
export class AuditModule {
  static forRoot(options: AuditModuleOptions = {}): DynamicModule {
    const { loggerSink = true, sinks = [], isGlobal = true, ...serviceOptions } = options;
    return {
      module: AuditModule,
      global: isGlobal,
      providers: [
        ...AuditModule.baseProviders(serviceOptions),
        {
          provide: AUDIT_SINKS,
          inject: [NfLoggerService],
          useFactory: (logger: NfLoggerService): AuditSink[] => [
            ...(loggerSink ? [new LoggerSink(logger)] : []),
            ...sinks,
          ],
        },
      ],
      exports: [AuditService],
    };
  }

  static forRootAsync(options: AuditModuleAsyncOptions): DynamicModule {
    const { loggerSink = true, isGlobal = true, imports = [], inject = [], useFactory, ...serviceOptions } = options;
    return {
      module: AuditModule,
      global: isGlobal,
      imports,
      providers: [
        ...AuditModule.baseProviders(serviceOptions),
        {
          provide: AUDIT_SINKS,
          inject: [NfLoggerService, ...inject],
          useFactory: async (logger: NfLoggerService, ...deps: unknown[]): Promise<AuditSink[]> => [
            ...(loggerSink ? [new LoggerSink(logger)] : []),
            ...(await (useFactory as (...a: unknown[]) => AuditSink[] | Promise<AuditSink[]>)(...deps)),
          ],
        },
      ],
      exports: [AuditService],
    };
  }

  private static baseProviders(serviceOptions: AuditServiceOptions): Provider[] {
    return [
      { provide: AUDIT_OPTIONS, useValue: serviceOptions },
      { provide: AUDIT_FAILURE_LOGGER, useExisting: NfLoggerService },
      AuditService,
    ];
  }
}
