export type AuditOutcome = 'success' | 'failure' | 'denied';

export const AUDIT_OUTCOMES: readonly AuditOutcome[] = ['success', 'failure', 'denied'];

/** Who performed the action. System actors use ids like `system:hyperv-migration`. */
export interface AuditActor {
  id: string;
  username?: string;
  roles?: string[];
}

export interface AuditTarget {
  /** e.g. `credential`, `hyperv-host`, `migration-plan` */
  type: string;
  id?: string;
}

export interface AuditEventInput {
  actor: AuditActor;
  /** Dotted verb, e.g. `credential.resolve`, `plan.approve`, `plan.cutover`. */
  action: string;
  target?: AuditTarget;
  outcome: AuditOutcome;
  correlationId?: string;
  /** Free-form context. Secret-looking keys are redacted recursively before any sink sees it. */
  details?: Record<string, unknown>;
}

/** What sinks receive: the input plus identity/time, with details already redacted. */
export interface AuditRecord {
  id: string;
  timestamp: string;
  service: string;
  actor: AuditActor;
  action: string;
  target?: AuditTarget;
  outcome: AuditOutcome;
  correlationId?: string;
  details: Record<string, unknown>;
}

/**
 * Destination for audit records.
 *
 * Contract:
 * - `write` may be async (e.g. the phase-2 HTTP sink posting to the migration-center
 *   internal audit endpoint). It may throw or reject; AuditService catches, logs the
 *   failure without the record details, and never propagates it to the caller.
 * - Records are already redacted; sinks must not re-add raw input.
 * - `name` identifies the sink in failure logs.
 */
export interface AuditSink {
  readonly name: string;
  write(record: AuditRecord): Promise<void> | void;
}

/** Minimal logger surface AuditService needs for reporting sink failures (NfLoggerService satisfies it). */
export interface AuditFailureLogger {
  error(message: string, ...optionalParams: unknown[]): void;
  warn(message: string, ...optionalParams: unknown[]): void;
}

export interface AuditServiceOptions {
  /** Service name stamped on every record. Defaults to PWT_MS_SERVICE_NAME. */
  service?: string;
  /** Per-sink timeout in ms; a slow sink is reported as failed. Default 5000. */
  sinkTimeoutMs?: number;
  /** Extra key patterns (lower-case, alphanumeric) to redact in details. */
  extraRedactedKeys?: string[];
}
