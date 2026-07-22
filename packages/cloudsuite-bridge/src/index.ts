/**
 * Single integration point for CloudSuite shared infrastructure.
 * Migration Suite services must import from here — not duplicate platform code.
 */
export {
  AiCoreModule,
  AiCoreService,
  AgentRegistry,
  OrchestrationEngine,
  EventDrivenExecutor,
  createAiCoreService,
} from '@pwt-cs/ai-core';

export {
  ObservabilityModule,
  bootstrapOtel,
  PinoLoggerService,
} from '@pwt-cs/shared-platform/observability';

export { TenantContextModule } from '@pwt-cs/shared-platform/tenant-context';

export { KafkaModule, RabbitMqModule } from '@pwt-cs/shared-platform/event-bus';

export {
  CircuitBreakerService,
  CircuitBreakerState,
  CircuitOpenError,
  Retry,
  Timeout,
  TimeoutError,
} from '@pwt-cs/shared-platform/resilience';

export type {
  CircuitBreakerOptions,
  RetryOptions,
  TimeoutOptions,
} from '@pwt-cs/shared-platform/resilience';

export * from '@pwt-cs/shared-platform/contracts-events';

/** Bridge package version — keep in sync with BRIDGE_MANIFEST.json */
export const BRIDGE_VERSION = '1.0.0';
export const CLOUDSUITE_MIN_VERSION = '4.5.0';
