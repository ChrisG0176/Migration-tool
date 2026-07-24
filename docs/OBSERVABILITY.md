# Observability

Verified against source, not assumed. See `DEPLOYMENT.md` §8c for the migration-execution-specific
subset of this (audit logging, what's blocked on missing infrastructure).

## What's implemented and working

| Capability | Status | Evidence |
|---|---|---|
| Structured logging | ✅ | `packages/logger` (Pino), used by all 20 services via `LoggerModule` |
| Request ID / correlation ID | ✅ | `packages/logger/src/middleware/correlation-id.middleware.ts` - generates or propagates `X-Request-ID`/`X-Correlation-ID`, attaches to every log line via `http-logger.middleware.ts` |
| OpenTelemetry instrumentation | ✅ (code) / ⚠️ (infra) | `packages/tracing`'s `initTelemetry()` called in every service's `main.ts` before `bootstrap()`; exports to `PWT_MS_OTEL_ENDPOINT` - but no `otel-collector` is deployed anywhere in `docker-compose*.yml`, so spans currently go nowhere |
| Prometheus metrics | ✅ (code) / ⚠️ (partial infra) | `packages/metrics` (`prom-client`), `/metrics` scraped per-service by `infrastructure/prometheus/prometheus.yml` (20 static targets) - this works for anything running as a long-lived HTTP server; migration execution (a CLI, not a server) cannot use it without a Pushgateway, which doesn't exist (see `DEPLOYMENT.md` §8c) |
| Health endpoints | ✅ (after this engagement) | `/health` (liveness: memory/disk) + `/readiness` (database/redis) via `packages/health`, real `@nestjs/terminus` indicators (commit `9d09e22`, predates this engagement). Gateway previously had no real health check at all (hardcoded stub, fixed in this engagement - see git history for `apps/backend/gateway/src/gateway/gateway.controller.ts`) |
| Startup diagnostics | ⚠️ partial | Every service logs `<Service> running on port <port>` on successful bind, and NestJS's own `InstanceLoader` logs confirm each module initialized - but there's no single explicit "startup complete, all dependencies verified" log line distinct from "the HTTP server is listening" |
| Shutdown diagnostics | ⚠️ partial | `app.enableShutdownHooks()` is called in every service's `main.ts`, which does activate NestJS's `OnModuleDestroy` lifecycle (confirmed `CacheService`/`JobQueueService` close their Redis connections via this hook) - but no service logs an explicit "received SIGTERM, shutting down" / "shutdown complete" message, so a shutdown is invisible in logs unless something inside a destroy hook happens to log |

## Gaps that are genuinely infrastructure-controlled (not fixed here - see rationale)

- **Pushgateway** for CLI/batch job metrics (migration execution, `scripts/migrate.mjs`) - doesn't exist.
- **`otel-collector`** - `packages/tracing` is fully wired and ready; nothing is listening on `PWT_MS_OTEL_ENDPOINT`.
- **Alertmanager** - doesn't exist anywhere; `infrastructure/loki/config.yaml`'s `ruler.alertmanager_url` already points at a URL nothing serves, predating this engagement.
- **Log shipping (Promtail/Vector/Fluent Bit)** - Loki itself is deployed but nothing feeds it; every service's Pino JSON output and `scripts/migrate.mjs`'s audit log are already in a directly-ingestible shape for whenever an agent is added.

Per the same reasoning as `DEPLOYMENT.md` §8c: standing up any of these is a real infrastructure
decision (new containers, new alerting destinations/on-call routing) outside what a code-only
change should do unilaterally.

## Minor gap, not fixed here

Startup/shutdown diagnostic logging (the two ⚠️ partial rows above) is real but low-severity - the
underlying mechanisms work correctly (modules do initialize in order; connections do close on
`OnModuleDestroy`), the gap is purely that there's no dedicated log line marking those events
distinctly from routine "server started listening" / silence-on-exit. Left as a follow-up rather
than touching `main.ts` in all 20 services for a cosmetic logging addition, given the scope of
higher-severity work already completed in this engagement.
