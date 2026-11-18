// M0-06: RepositoryAuditSink + internal ingest route.
jest.mock('@pwt-ms/logger', () => ({ NfLoggerService: class NfLoggerService {} }));

import { randomUUID } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  InternalServerErrorException,
  UnauthorizedException,
  ValidationPipe,
} from '@nestjs/common';
import { InternalAuthService } from '@pwt-ms/internal-auth';
import { AuditService, REDACTED, type AuditRecord } from '@pwt-ms/audit';
import { RepositoryAuditSink, toAuditEventRow } from '../src/audit/repository-audit.sink';
import { InternalAuditEventsController } from '../src/audit/internal-audit-events.controller';
import { IngestAuditEventDto } from '../src/audit/dto/ingest-audit-event.dto';

const record = (over: Partial<AuditRecord> = {}): AuditRecord => ({
  id: randomUUID(),
  timestamp: '2026-11-12T10:00:00.000Z',
  service: 'hyperv-migration',
  actor: { id: 'system:hyperv-migration' },
  action: 'plan.execute',
  outcome: 'success',
  details: { step: 1 },
  ...over,
});

describe('RepositoryAuditSink (M0-06)', () => {
  it('flattens actor/target, converts the timestamp and keeps roles/details', async () => {
    const repo = { insert: jest.fn().mockResolvedValue({}) };
    const sink = new RepositoryAuditSink(repo as never);
    const r = record({
      actor: { id: 'u-1', username: 'alice', roles: ['admin'] },
      target: { type: 'credential', id: 'c-1' },
      correlationId: 'corr',
    });
    await sink.write(r);
    expect(repo.insert).toHaveBeenCalledWith({
      id: r.id,
      timestamp: new Date('2026-11-12T10:00:00.000Z'),
      service: 'hyperv-migration',
      actorId: 'u-1',
      actorUsername: 'alice',
      actorRoles: ['admin'],
      action: 'plan.execute',
      targetType: 'credential',
      targetId: 'c-1',
      outcome: 'success',
      correlationId: 'corr',
      details: { step: 1 },
    });
  });

  it('nulls optional columns, defaults roles/details and clips over-long values to the column lengths', () => {
    const row = toAuditEventRow(record({
      service: 's'.repeat(100),
      action: 'a'.repeat(200),
      correlationId: 'c'.repeat(300),
      target: { type: 't'.repeat(100), id: 'i'.repeat(400) },
      details: undefined as never,
    }));
    expect(row.service).toHaveLength(64);
    expect(row.action).toHaveLength(128);
    expect(row.correlationId).toHaveLength(128);
    expect(row.targetType).toHaveLength(64);
    expect(row.targetId).toHaveLength(256);
    expect(row.actorRoles).toEqual([]);
    expect(row.details).toEqual({});
    const minimal = toAuditEventRow(record());
    expect(minimal.targetType).toBeNull();
    expect(minimal.targetId).toBeNull();
    expect(minimal.actorUsername).toBeNull();
    expect(minimal.correlationId).toBeNull();
  });

  it('only inserts (append-only) and works as an AuditService sink with redaction', async () => {
    const repo = { insert: jest.fn().mockResolvedValue({}), update: jest.fn(), save: jest.fn(), delete: jest.fn() };
    const service = new AuditService(
      [new RepositoryAuditSink(repo as never)],
      { error: jest.fn(), warn: jest.fn() },
      { service: 'migration-center' },
    );
    await service.record({ actor: { id: 'u-1' }, action: 'credential.create', outcome: 'success', details: { password: 'p' } });
    expect(repo.insert).toHaveBeenCalledTimes(1);
    expect(repo.insert.mock.calls[0][0]).toEqual(
      expect.objectContaining({ service: 'migration-center', details: { password: REDACTED } }),
    );
    expect(repo.update).not.toHaveBeenCalled();
    expect(repo.save).not.toHaveBeenCalled();
    expect(repo.delete).not.toHaveBeenCalled();
  });
});

describe('InternalAuditEventsController (M0-06)', () => {
  const auth = new InternalAuthService({ getOrThrow: () => 'y'.repeat(40), get: () => undefined } as never);
  let sink: { write: jest.Mock };
  let controller: InternalAuditEventsController;

  async function verified(caller: string, body: unknown) {
    const path = '/migration-center/internal/audit-events';
    const headers = auth.signRequest('POST', path, JSON.stringify(body), caller) as unknown as Record<string, string>;
    const req = { method: 'POST', originalUrl: path, headers, body };
    expect(await auth.verifyIncomingRequest(req)).toBe(true);
    return req;
  }

  beforeEach(() => {
    sink = { write: jest.fn().mockResolvedValue(undefined) };
    controller = new InternalAuditEventsController(sink as never);
  });

  it('stores the record with service = verified caller and re-applies redaction', async () => {
    const body = record({ details: { host: 'hv01', nested: { apiToken: 'tok-123' }, password: 'pw' } }) as unknown as IngestAuditEventDto;
    const res = await controller.ingest(body, await verified('hyperv-migration', body));
    expect(res).toEqual({ id: body.id });
    const stored = sink.write.mock.calls[0][0] as AuditRecord;
    expect(stored.service).toBe('hyperv-migration');
    expect(stored.details).toEqual({ host: 'hv01', nested: { apiToken: REDACTED }, password: REDACTED });
    expect(stored.details).not.toHaveProperty('claimedService');
  });

  it('anti-spoofing: a claimed service different from the caller is stored as claimedService', async () => {
    const body = record({ service: 'migration-center' }) as unknown as IngestAuditEventDto;
    await controller.ingest(body, await verified('validation', body));
    const stored = sink.write.mock.calls[0][0] as AuditRecord;
    expect(stored.service).toBe('validation');
    expect(stored.details['claimedService']).toBe('migration-center');
  });

  it('401 without a verified caller', async () => {
    await expect(controller.ingest(record() as never, { headers: {} })).rejects.toBeInstanceOf(UnauthorizedException);
    expect(sink.write).not.toHaveBeenCalled();
  });

  it('409 on duplicate id, generic 500 on other DB errors', async () => {
    const body = record() as unknown as IngestAuditEventDto;
    sink.write.mockRejectedValueOnce({ driverError: { code: '23505' } });
    await expect(controller.ingest(body, await verified('validation', body))).rejects.toBeInstanceOf(ConflictException);
    sink.write.mockRejectedValueOnce(new Error('connection lost'));
    const err = await controller.ingest(body, await verified('validation', body)).then(() => undefined, (e: unknown) => e);
    expect(err).toBeInstanceOf(InternalServerErrorException);
    expect((err as Error).message).toBe('Audit event could not be stored');
  });

  describe('IngestAuditEventDto validation (global ValidationPipe settings)', () => {
    const pipe = new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true });
    const run = (body: unknown) => pipe.transform(body, { type: 'body', metatype: IngestAuditEventDto });

    it('accepts an AuditRecord as produced by HttpAuditSink', async () => {
      const body = record({
        target: { type: 'credential', id: 'c' },
        correlationId: 'x',
        actor: { id: 'u', username: 'n', roles: ['admin'] },
      });
      await expect(run({ ...body })).resolves.toBeDefined();
    });

    it.each([
      ['non-uuid id', { id: 'nope' }],
      ['bad timestamp', { timestamp: 'yesterday' }],
      ['bad outcome', { outcome: 'maybe' }],
      ['missing actor', { actor: undefined }],
      ['actor without id', { actor: {} }],
      ['service too long', { service: 's'.repeat(65) }],
      ['action too long', { action: 'a'.repeat(129) }],
      ['target id too long', { target: { type: 't', id: 'i'.repeat(257) } }],
      ['correlationId too long', { correlationId: 'c'.repeat(129) }],
      ['details not an object', { details: 'x' }],
      ['unknown top-level field', { extra: 1 }],
    ])('rejects %s', async (_n, over) => {
      await expect(run({ ...record(), ...over })).rejects.toBeInstanceOf(BadRequestException);
    });
  });
});
