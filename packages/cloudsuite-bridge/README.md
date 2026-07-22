# @pwt-ms/cloudsuite-bridge

Single integration point from **Migration Suite** to **CloudSuite** shared infrastructure.

Migration Suite services **must** import CloudSuite platform packages through this bridge — never duplicate or fork observability, event-bus, tenant-context, or ai-core code.

## Consumption rules

1. Apps import `@pwt-ms/cloudsuite-bridge` only — not `@pwt-cs/*` directly.
2. Tier-1 infrastructure (see [INFRASTRUCTURE.json](../../../CloudSuite/packages/INFRASTRUCTURE.json)) is re-exported here.
3. Bridge version follows semver; `BRIDGE_MANIFEST.json` records minimum CloudSuite version.

## API surface

| Domain | Exports | CloudSuite source |
|---|---|---|
| AI | `AiCoreModule`, `AiCoreService`, `createAiCoreService`, … | `@pwt-cs/ai-core` |
| Observability | `ObservabilityModule`, `PinoLoggerService`, `bootstrapOtel` | `@pwt-cs/shared-platform/observability` |
| Tenant context | `TenantContextModule` | `@pwt-cs/shared-platform/tenant-context` |
| Event bus | `KafkaModule`, `RabbitMqModule` | `@pwt-cs/shared-platform/event-bus` |
| Resilience | `CircuitBreakerService`, `Retry`, `Timeout` | `@pwt-cs/shared-platform/resilience` |
| Contracts | All event contract types | `@pwt-cs/shared-platform/contracts-events` |

## Reference implementation

`apps/backend/ai-runbook` uses the bridge for:

- `AiCoreModule` / `AiCoreService` — orchestration
- `ObservabilityModule.forRoot()` + `PinoLoggerService` — structured logging

## Versioning

See [ADR-011](../../../CloudSuite/docs/DECISION_LOG.md) — bridge semver tracks CloudSuite `shared-platform` compatibility. Pin `file:` links in `package.json` to tested CloudSuite paths; bump bridge minor when new tier-1 exports are added.

## Build

```bash
pnpm --filter @pwt-ms/cloudsuite-bridge run build
```

Requires CloudSuite `@pwt-cs/ai-core` and `@pwt-cs/shared-platform` built or resolvable via `file:` links.

## Validation

From CloudSuite root:

```bash
pnpm run validate:phase-9
```
