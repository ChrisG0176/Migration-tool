import { randomUUID } from 'crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { AUDIT_FAILURE_LOGGER, AUDIT_OPTIONS, AUDIT_SINKS } from './audit.constants';
import {
  AUDIT_OUTCOMES,
  type AuditActor,
  type AuditEventInput,
  type AuditFailureLogger,
  type AuditRecord,
  type AuditServiceOptions,
  type AuditSink,
} from './audit.types';
import { redactSecrets } from './redact';

const DEFAULT_SINK_TIMEOUT_MS = 5000;

/** Structural subset of `@pwt-ms/auth-guard` JwtPayload, to avoid a package dependency. */
export interface AuditJwtLike {
  sub: string;
  preferred_username?: string;
  email?: string;
  realm_access?: { roles?: string[] };
}

/** Maps an authenticated JWT user to an audit actor. */
export function auditActorFromJwt(user: AuditJwtLike): AuditActor {
  return {
    id: user.sub,
    username: user.preferred_username ?? user.email,
    roles: [...(user.realm_access?.roles ?? [])],
  };
}

function describeError(err: unknown): { errorName: string; errorMessage: string } {
  if (err instanceof Error) return { errorName: err.name, errorMessage: err.message.slice(0, 300) };
  return { errorName: typeof err, errorMessage: 'non-Error rejection' };
}

/**
 * Records audit events to every configured sink.
 *
 * `record()` never throws or rejects: a failing or slow sink is logged (sink name,
 * audit id, action, error name/message only, never the details) and the caller's
 * business flow continues. Callers may `await` it to keep ordering, or fire and forget.
 */
@Injectable()
export class AuditService {
  private readonly service: string;
  private readonly sinkTimeoutMs: number;
  private readonly extraRedactedKeys: string[];

  constructor(
    @Inject(AUDIT_SINKS) private readonly sinks: AuditSink[],
    @Inject(AUDIT_FAILURE_LOGGER) private readonly failureLogger: AuditFailureLogger,
    @Optional() @Inject(AUDIT_OPTIONS) options?: AuditServiceOptions,
  ) {
    this.service = options?.service ?? process.env['PWT_MS_SERVICE_NAME'] ?? 'unknown';
    this.sinkTimeoutMs = options?.sinkTimeoutMs ?? DEFAULT_SINK_TIMEOUT_MS;
    this.extraRedactedKeys = options?.extraRedactedKeys ?? [];
  }

  /** Builds the redacted record without writing it (exposed for sinks/tests). */
  buildRecord(input: AuditEventInput): AuditRecord {
    const outcome = AUDIT_OUTCOMES.includes(input.outcome) ? input.outcome : 'failure';
    const record: AuditRecord = {
      id: randomUUID(),
      timestamp: new Date().toISOString(),
      service: this.service,
      actor: {
        id: String(input.actor?.id ?? 'unknown'),
        ...(input.actor?.username !== undefined ? { username: input.actor.username } : {}),
        ...(input.actor?.roles ? { roles: [...input.actor.roles] } : {}),
      },
      action: String(input.action ?? 'unknown'),
      outcome,
      details: redactSecrets(input.details ?? {}, this.extraRedactedKeys),
    };
    if (input.target) record.target = { type: input.target.type, ...(input.target.id ? { id: input.target.id } : {}) };
    if (input.correlationId) record.correlationId = input.correlationId;
    if (outcome !== input.outcome) record.details['invalidOutcome'] = String(input.outcome);
    return record;
  }

  async record(input: AuditEventInput): Promise<AuditRecord | undefined> {
    let record: AuditRecord;
    try {
      record = this.buildRecord(input);
    } catch (err) {
      this.safeLog('error', 'Audit record could not be built', { action: safeAction(input), ...describeError(err) });
      return undefined;
    }
    await Promise.all(this.sinks.map((sink) => this.writeToSink(sink, record)));
    return record;
  }

  private async writeToSink(sink: AuditSink, record: AuditRecord): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`timed out after ${this.sinkTimeoutMs}ms`)), this.sinkTimeoutMs);
        timer.unref?.();
      });
      await Promise.race([Promise.resolve().then(() => sink.write(record)), timeout]);
    } catch (err) {
      this.safeLog('error', `Audit sink '${sink.name}' failed`, {
        sink: sink.name,
        auditId: record.id,
        action: record.action,
        outcome: record.outcome,
        correlationId: record.correlationId,
        ...describeError(err),
      });
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private safeLog(level: 'error' | 'warn', message: string, ctx: Record<string, unknown>): void {
    try {
      this.failureLogger[level](message, ctx);
    } catch {
      // Logging must never break the caller either.
    }
  }
}

function safeAction(input: unknown): string {
  try {
    return String((input as { action?: unknown })?.action ?? 'unknown');
  } catch {
    return 'unknown';
  }
}
