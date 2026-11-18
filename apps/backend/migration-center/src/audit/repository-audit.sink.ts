import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';
import type { AuditRecord, AuditSink } from '@pwt-ms/audit';
import { AuditEventEntity } from './entities/audit-event.entity';

function clip(value: string | undefined, max: number): string | null {
  if (value === undefined || value === null) return null;
  return value.length > max ? value.slice(0, max) : value;
}

/** Flattens an AuditRecord into an `audit_events` row (column lengths from the entity). */
export function toAuditEventRow(record: AuditRecord): Partial<AuditEventEntity> {
  return {
    id: record.id,
    timestamp: new Date(record.timestamp),
    service: clip(record.service, 64) ?? 'unknown',
    actorId: clip(record.actor?.id, 256),
    actorUsername: clip(record.actor?.username, 256),
    actorRoles: [...(record.actor?.roles ?? [])],
    action: clip(record.action, 128) ?? 'unknown',
    targetType: clip(record.target?.type, 64),
    targetId: clip(record.target?.id, 256),
    outcome: record.outcome,
    correlationId: clip(record.correlationId, 128),
    details: record.details ?? {},
  };
}

/**
 * Persists audit records to `audit_events` (M0-06). Append-only: insert, never update.
 * Used by migration-center's own AuditService and by the internal ingest route that
 * receives records from other services (HttpAuditSink).
 */
@Injectable()
export class RepositoryAuditSink implements AuditSink {
  readonly name = 'repository';

  constructor(@InjectRepository(AuditEventEntity) private readonly repo: Repository<AuditEventEntity>) {}

  async write(record: AuditRecord): Promise<void> {
    await this.repo.insert(toAuditEventRow(record) as QueryDeepPartialEntity<AuditEventEntity>);
  }
}
