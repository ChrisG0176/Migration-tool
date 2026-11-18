jest.mock('@pwt-ms/logger', () => ({ NfLoggerService: class NfLoggerService {} }));

import type { InternalServiceClient } from '@pwt-ms/internal-auth';
import {
  AUDIT_INGEST_PATH,
  AUDIT_INGEST_SERVICE,
  AuditService,
  HttpAuditSink,
  REDACTED,
  type AuditRecord,
  type InternalPostClient,
} from '../index';

function makeClient() {
  return { post: jest.fn().mockResolvedValue({ id: 'a-1' }) };
}

const record: AuditRecord = {
  id: '6f1c1d3e-8a7b-4c2d-9e0f-1a2b3c4d5e6f',
  timestamp: '2026-11-12T10:00:00.000Z',
  service: 'hyperv-migration',
  actor: { id: 'system:hyperv-migration' },
  action: 'plan.execute',
  target: { type: 'migration-plan', id: 'plan-1' },
  outcome: 'success',
  correlationId: 'corr-9',
  details: { step: 3 },
};

describe('HttpAuditSink', () => {
  it('posts the record to migration-center /migration-center/internal/audit-events', async () => {
    const client = makeClient();
    const sink = new HttpAuditSink(client);
    await sink.write(record);

    expect(AUDIT_INGEST_SERVICE).toBe('migration-center');
    expect(AUDIT_INGEST_PATH).toBe('/migration-center/internal/audit-events');
    expect(client.post).toHaveBeenCalledTimes(1);
    const [service, path, body, options] = client.post.mock.calls[0];
    expect(service).toBe('migration-center');
    expect(path).toBe('/migration-center/internal/audit-events');
    expect(body).toEqual({
      id: record.id,
      timestamp: record.timestamp,
      service: 'hyperv-migration',
      actor: { id: 'system:hyperv-migration' },
      action: 'plan.execute',
      target: { type: 'migration-plan', id: 'plan-1' },
      outcome: 'success',
      correlationId: 'corr-9',
      details: { step: 3 },
    });
    expect(options).toEqual({ timeoutMs: 3000, requestId: 'corr-9' });
  });

  it('omits optional fields and honours custom service/path/timeout', async () => {
    const client = makeClient();
    const sink = new HttpAuditSink(client, { service: 'x', path: '/x/internal/a', timeoutMs: 50 });
    const { target: _t, correlationId: _c, ...minimal } = record;
    await sink.write(minimal as AuditRecord);
    const [service, path, body, options] = client.post.mock.calls[0];
    expect(service).toBe('x');
    expect(path).toBe('/x/internal/a');
    expect(body).not.toHaveProperty('target');
    expect(body).not.toHaveProperty('correlationId');
    expect(options).toEqual({ timeoutMs: 50 });
  });

  it('rejects when the client fails (AuditService isolates it)', async () => {
    const client = { post: jest.fn().mockRejectedValue(new Error('HTTP 503')) };
    await expect(new HttpAuditSink(client).write(record)).rejects.toThrow('HTTP 503');
  });

  it('a failing HttpAuditSink never breaks AuditService.record() and redacted details are what is sent', async () => {
    const client = { post: jest.fn().mockRejectedValue(new Error('unavailable')) };
    const failureLogger = { error: jest.fn(), warn: jest.fn() };
    const service = new AuditService([new HttpAuditSink(client)], failureLogger, { service: 'validation' });

    const result = await service.record({
      actor: { id: 'u-1' },
      action: 'credential.create',
      outcome: 'success',
      details: { password: 'hunter2', host: 'hv01' },
    });

    expect(result).toBeDefined();
    const sent = client.post.mock.calls[0][2] as { details: Record<string, unknown> };
    expect(sent.details).toEqual({ password: REDACTED, host: 'hv01' });
    expect(JSON.stringify(client.post.mock.calls)).not.toContain('hunter2');
    expect(failureLogger.error).toHaveBeenCalledWith(
      "Audit sink 'http' failed",
      expect.objectContaining({ sink: 'http', errorMessage: 'unavailable' }),
    );
    expect(JSON.stringify(failureLogger.error.mock.calls)).not.toContain('hunter2');
  });

  it('the real InternalServiceClient satisfies InternalPostClient (compile-time check)', () => {
    const typed = (c: InternalServiceClient): InternalPostClient => c;
    expect(typeof typed).toBe('function');
  });
});
