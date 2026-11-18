import { Test } from '@nestjs/testing';

// The real NfLoggerService pulls in pino/uuid; the module only needs it as a DI token.
// (Locally packages/logger/node_modules/uuid is an incomplete install, so stub it here.)
jest.mock('@pwt-ms/logger', () => ({ NfLoggerService: class NfLoggerService {} }));
import { NfLoggerService } from '@pwt-ms/logger';
import {
  AuditModule,
  AuditService,
  LoggerSink,
  REDACTED,
  auditActorFromJwt,
  type AuditEventInput,
  type AuditRecord,
  type AuditSink,
} from '../index';

const actor = { id: 'u-1', username: 'alice', roles: ['engineer'] };

function makeLogger() {
  return { error: jest.fn(), warn: jest.fn(), audit: jest.fn() };
}

function event(overrides: Partial<AuditEventInput> = {}): AuditEventInput {
  return {
    actor,
    action: 'credential.resolve',
    target: { type: 'credential', id: 'cred-1' },
    outcome: 'success',
    correlationId: 'corr-1',
    details: { host: 'hv01', password: 'hunter2', nested: { token: 'abc' } },
    ...overrides,
  };
}

class CollectingSink implements AuditSink {
  readonly name = 'collect';
  records: AuditRecord[] = [];
  write(r: AuditRecord): void {
    this.records.push(r);
  }
}

describe('AuditService', () => {
  it('builds a redacted record and delivers it to every sink', async () => {
    const logger = makeLogger();
    const sink = new CollectingSink();
    const service = new AuditService([sink, new LoggerSink(logger)], logger, { service: 'migration-center' });

    const rec = await service.record(event());

    expect(rec).toBeDefined();
    expect(sink.records).toHaveLength(1);
    const r = sink.records[0]!;
    expect(r).toMatchObject({
      service: 'migration-center',
      actor,
      action: 'credential.resolve',
      target: { type: 'credential', id: 'cred-1' },
      outcome: 'success',
      correlationId: 'corr-1',
      details: { host: 'hv01', password: REDACTED, nested: { token: REDACTED } },
    });
    expect(r.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(new Date(r.timestamp).toString()).not.toBe('Invalid Date');

    expect(logger.audit).toHaveBeenCalledTimes(1);
    const [evt, data] = logger.audit.mock.calls[0]!;
    expect(evt).toBe('credential.resolve');
    expect(data).toMatchObject({ auditId: r.id, outcome: 'success', correlationId: 'corr-1' });
    expect(JSON.stringify(logger.audit.mock.calls)).not.toContain('hunter2');
    expect(JSON.stringify(logger.audit.mock.calls)).not.toContain('abc');
  });

  it('isolates a throwing sink: other sinks still receive, caller does not throw, failure logged without details', async () => {
    const logger = makeLogger();
    const good = new CollectingSink();
    const bad: AuditSink = {
      name: 'http',
      write: () => {
        throw new Error('ECONNREFUSED');
      },
    };
    const service = new AuditService([bad, good], logger, { service: 's' });

    await expect(service.record(event())).resolves.toBeDefined();
    expect(good.records).toHaveLength(1);
    expect(logger.error).toHaveBeenCalledTimes(1);
    const [msg, ctx] = logger.error.mock.calls[0]!;
    expect(msg).toContain("'http'");
    expect(ctx).toMatchObject({ sink: 'http', action: 'credential.resolve', errorMessage: 'ECONNREFUSED' });
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain('hunter2');
    expect(JSON.stringify(ctx)).not.toContain('details');
  });

  it('isolates a rejecting async sink and a non-Error rejection', async () => {
    const logger = makeLogger();
    const service = new AuditService(
      [
        { name: 'a', write: async () => Promise.reject(new Error('500')) },
        { name: 'b', write: async () => Promise.reject('nope') },
      ],
      logger,
    );
    await expect(service.record(event())).resolves.toBeDefined();
    expect(logger.error).toHaveBeenCalledTimes(2);
    expect(logger.error.mock.calls[1]![1]).toMatchObject({ sink: 'b', errorMessage: 'non-Error rejection' });
  });

  it('times out a hanging sink and still resolves', async () => {
    const logger = makeLogger();
    const service = new AuditService([{ name: 'slow', write: () => new Promise<void>(() => undefined) }], logger, {
      sinkTimeoutMs: 20,
    });
    await expect(service.record(event())).resolves.toBeDefined();
    expect(logger.error.mock.calls[0]![1]).toMatchObject({ sink: 'slow', errorMessage: 'timed out after 20ms' });
  });

  it('never throws even when the failure logger itself throws', async () => {
    const logger = {
      error: jest.fn(() => {
        throw new Error('logger down');
      }),
      warn: jest.fn(),
    };
    const service = new AuditService([{ name: 'x', write: () => { throw new Error('x'); } }], logger);
    await expect(service.record(event())).resolves.toBeDefined();
  });

  it('never throws on malformed input (details getter throws)', async () => {
    const logger = makeLogger();
    const service = new AuditService([new CollectingSink()], logger);
    const details = {};
    Object.defineProperty(details, 'boom', {
      enumerable: true,
      get() {
        throw new Error('getter');
      },
    });
    await expect(service.record(event({ details }))).resolves.toBeUndefined();
    expect(logger.error).toHaveBeenCalledWith('Audit record could not be built', expect.objectContaining({ action: 'credential.resolve' }));
  });

  it('coerces an invalid outcome to failure and notes it', () => {
    const service = new AuditService([], makeLogger(), { service: 's' });
    const rec = service.buildRecord(event({ outcome: 'weird' as never, details: undefined, target: undefined, correlationId: undefined }));
    expect(rec.outcome).toBe('failure');
    expect(rec.details).toEqual({ invalidOutcome: 'weird' });
    expect(rec.target).toBeUndefined();
    expect(rec.correlationId).toBeUndefined();
  });

  it('defaults service name from PWT_MS_SERVICE_NAME', () => {
    const prev = process.env['PWT_MS_SERVICE_NAME'];
    process.env['PWT_MS_SERVICE_NAME'] = 'hyperv-migration';
    try {
      expect(new AuditService([], makeLogger()).buildRecord(event()).service).toBe('hyperv-migration');
    } finally {
      if (prev === undefined) delete process.env['PWT_MS_SERVICE_NAME'];
      else process.env['PWT_MS_SERVICE_NAME'] = prev;
    }
  });

  it('auditActorFromJwt maps sub, username and roles', () => {
    expect(auditActorFromJwt({ sub: 's1', preferred_username: 'bob', realm_access: { roles: ['admin'] } })).toEqual({
      id: 's1',
      username: 'bob',
      roles: ['admin'],
    });
    expect(auditActorFromJwt({ sub: 's2', email: 'e@x' })).toEqual({ id: 's2', username: 'e@x', roles: [] });
  });
});

describe('AuditModule', () => {
  it('forRoot wires AuditService with the LoggerSink and extra sinks', async () => {
    const logger = makeLogger();
    const extra = new CollectingSink();
    const { Global, Module } = await import('@nestjs/common');

    @Global()
    @Module({ providers: [{ provide: NfLoggerService, useValue: logger }], exports: [NfLoggerService] })
    class FakeLoggerModule {}

    const moduleRef = await Test.createTestingModule({
      imports: [FakeLoggerModule, AuditModule.forRoot({ service: 'mc', sinks: [extra] })],
    }).compile();
    const svc = moduleRef.get(AuditService);
    const rec = await svc.record(event());
    expect(rec?.service).toBe('mc');
    expect(extra.records).toHaveLength(1);
    expect(logger.audit).toHaveBeenCalledTimes(1);
  });

  it('forRootAsync builds sinks from injected deps and can disable the LoggerSink', async () => {
    const logger = makeLogger();
    const collected = new CollectingSink();
    const TOKEN = 'SINK_DEP';
    const { Global, Module } = await import('@nestjs/common');

    @Global()
    @Module({
      providers: [
        { provide: NfLoggerService, useValue: logger },
        { provide: TOKEN, useValue: collected },
      ],
      exports: [NfLoggerService, TOKEN],
    })
    class FakeInfraModule {}

    const moduleRef = await Test.createTestingModule({
      imports: [
        FakeInfraModule,
        AuditModule.forRootAsync({
          loggerSink: false,
          inject: [TOKEN],
          useFactory: ((sink: AuditSink) => [sink]) as never,
        }),
      ],
    }).compile();
    await moduleRef.get(AuditService).record(event());
    expect(collected.records).toHaveLength(1);
    expect(logger.audit).not.toHaveBeenCalled();
  });
});
