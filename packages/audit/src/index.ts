export { AuditService, auditActorFromJwt, type AuditJwtLike } from './audit.service';
export { AuditModule, type AuditModuleOptions, type AuditModuleAsyncOptions } from './audit.module';
export { LoggerSink, type AuditLoggerLike } from './sinks/logger.sink';
export {
  HttpAuditSink,
  AUDIT_INGEST_SERVICE,
  AUDIT_INGEST_PATH,
  type HttpAuditSinkOptions,
  type InternalPostClient,
} from './sinks/http.sink';
export { redactSecrets, isSecretKey, REDACTED, DEFAULT_REDACTED_KEY_FRAGMENTS } from './redact';
export { AUDIT_SINKS, AUDIT_OPTIONS, AUDIT_FAILURE_LOGGER } from './audit.constants';
export {
  AUDIT_OUTCOMES,
  type AuditOutcome,
  type AuditActor,
  type AuditTarget,
  type AuditEventInput,
  type AuditRecord,
  type AuditSink,
  type AuditFailureLogger,
  type AuditServiceOptions,
} from './audit.types';
