import type { AuditRecord, AuditSink } from '../audit.types';

/** Structural subset of NfLoggerService (`audit(event, data)` logs at info with `audit: true`). */
export interface AuditLoggerLike {
  audit(event: string, data: Record<string, unknown>): void;
}

/**
 * Writes audit records through `@pwt-ms/logger` `audit()` — structured JSON with
 * `audit: true` and `event: <action>`, shipped to Loki like every other log line.
 */
export class LoggerSink implements AuditSink {
  readonly name = 'logger';

  constructor(private readonly logger: AuditLoggerLike) {}

  write(record: AuditRecord): void {
    this.logger.audit(record.action, {
      auditId: record.id,
      timestamp: record.timestamp,
      service: record.service,
      actor: record.actor,
      action: record.action,
      target: record.target,
      outcome: record.outcome,
      correlationId: record.correlationId,
      details: record.details,
    });
  }
}
