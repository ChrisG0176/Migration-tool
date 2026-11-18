import type { AuditRecord, AuditSink } from '../audit.types';

/** Service that persists audit records (M0-06, `audit_events` table). */
export const AUDIT_INGEST_SERVICE = 'migration-center';
/**
 * Full path of the internal ingest route on migration-center. The `migration-center`
 * global prefix (ADR-010) applies to internal controllers too, so the controller
 * `@Controller('internal/audit-events')` serves here.
 */
export const AUDIT_INGEST_PATH = '/migration-center/internal/audit-events';
const DEFAULT_HTTP_SINK_TIMEOUT_MS = 3000;

/**
 * Structural subset of `InternalServiceClient` from `@pwt-ms/internal-auth`.
 *
 * Declared here instead of importing the class so `@pwt-ms/audit` does not depend on
 * `@pwt-ms/internal-auth` (no package cycle, no ioredis in the audit package). The real
 * client satisfies this interface; tests pass a mock.
 */
export interface InternalPostClient {
  post<T>(
    service: string,
    path: string,
    body?: Record<string, unknown> | unknown[],
    options?: { timeoutMs?: number; requestId?: string },
  ): Promise<T>;
}

export interface HttpAuditSinkOptions {
  /** Target service (default `migration-center`). */
  service?: string;
  /** Target path (default {@link AUDIT_INGEST_PATH}). */
  path?: string;
  /** Per-request timeout in ms (default 3000; AuditService also applies its sink timeout). */
  timeoutMs?: number;
}

/**
 * Sends audit records to migration-center's internal ingest route, which persists them
 * to `audit_events` (HMAC-signed via `InternalServiceClient`, ADR-003).
 *
 * - Records arrive already redacted (AuditService); the ingest route redacts again.
 * - The receiver stamps `service` with the HMAC-verified caller name, so a service cannot
 *   write records in another service's name.
 * - Failures (timeout, HTTP error, unavailable) reject; AuditService logs them without the
 *   record details and never propagates them to the business flow. There is no retry or
 *   local buffer: the LoggerSink line in Loki is the fallback trail.
 *
 * Wiring in a service other than migration-center (done per service with its milestone
 * item, not yet):
 *
 *   AuditModule.forRootAsync({
 *     inject: [InternalServiceClient],          // global, from InternalAuthModule
 *     useFactory: (client: InternalServiceClient) => [new HttpAuditSink(client)],
 *   })
 *
 * migration-center itself uses `RepositoryAuditSink` (direct DB write) instead.
 */
export class HttpAuditSink implements AuditSink {
  readonly name = 'http';
  private readonly service: string;
  private readonly path: string;
  private readonly timeoutMs: number;

  constructor(
    private readonly client: InternalPostClient,
    options: HttpAuditSinkOptions = {},
  ) {
    this.service = options.service ?? AUDIT_INGEST_SERVICE;
    this.path = options.path ?? AUDIT_INGEST_PATH;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_HTTP_SINK_TIMEOUT_MS;
  }

  async write(record: AuditRecord): Promise<void> {
    const body: Record<string, unknown> = {
      id: record.id,
      timestamp: record.timestamp,
      service: record.service,
      actor: record.actor,
      action: record.action,
      outcome: record.outcome,
      details: record.details,
    };
    if (record.target) body['target'] = record.target;
    if (record.correlationId) body['correlationId'] = record.correlationId;

    await this.client.post<unknown>(this.service, this.path, body, {
      timeoutMs: this.timeoutMs,
      ...(record.correlationId ? { requestId: record.correlationId } : {}),
    });
  }
}
