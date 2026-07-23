# Architecture Guide — ProWinTech Migration Suite

## Overview

ProWinTech Migration Suite is a microservice monorepo. Every backend service is an independent NestJS application that:

1. Exposes its own REST API on a dedicated port
2. Has its own PostgreSQL schema (migration-managed, `synchronize: false`)
3. Uses Redis for rate limiting (shared cluster)
4. Emits OpenTelemetry spans to the collector
5. Exposes `/health` and `/metrics` (Prometheus) on its port

The **gateway** service (port 3100) handles all public traffic: JWT validation via Keycloak JWKS, CORS, rate limiting, and reverse proxying to upstream services.

## Service map

```
Browser / Tauri
     │ HTTPS
     ▼
 Gateway :3100  ──JWT─── Keycloak :8080
     │
     ├─ proxy/discovery/* ─────► Discovery :3101  (PostgreSQL, Redis)
     ├─ proxy/topology/* ──────► Topology  :3102  (PostgreSQL)
     ├─ proxy/migration/* ─────► Migration :3103  (PostgreSQL, Redis)
     ├─ proxy/dns/* ───────────► DNS       :3104  (PostgreSQL)
     ├─ proxy/ad-migration/* ──► AD Mig.  :3105  (PostgreSQL)
     ├─ proxy/vm-migration/* ──► VM Mig.  :3106  (PostgreSQL)
     ├─ proxy/cloud-migration/*► Cloud    :3107  (PostgreSQL)
     ├─ proxy/install-wizard/* ► Wizard   :3108  (PostgreSQL)
     ├─ proxy/ai-runbook/* ────► AI Runbk :3109  (PostgreSQL, OpenAI/Anthropic)
     ├─ proxy/troubleshoot/* ──► Trouble  :3110  (PostgreSQL)
     ├─ proxy/reports/* ───────► Reports  :3111  (PostgreSQL, MinIO)
     ├─ proxy/auth/* ──────────► Auth     :3112  (Keycloak admin API)
     ├─ proxy/hyperv-migration/*► HyperV  :3113  (PostgreSQL)
     ├─ proxy/standalone-migration/*► Standalone :3114
     ├─ proxy/validation/* ────► Validatn :3115  (PostgreSQL, Redis)
     ├─ proxy/risk-analysis/* ─► Risk     :3116  (PostgreSQL)
     ├─ proxy/dependency/* ────► Dependency:3117 (PostgreSQL)
     ├─ proxy/planning/* ──────► Planning :3118  (PostgreSQL, OpenAI/Anthropic)
     └─ proxy/migration-center/*► Center  :3119  (PostgreSQL, MinIO)
```

## Security layers

### External (gateway)
- `helmet()` — full CSP, HSTS, XSS protection, frame guard
- `enableCors({ origin: PWT_MS_CORS_ORIGINS })` — env-configured allowed origins
- `compression()` — gzip responses
- `ThrottlerModule` (Redis-backed) — sliding window rate limiting
- `JwtAuthGuard` — validates Keycloak JWT, extracts `realm_access.roles`
- `ValidationPipe({ whitelist, transform, forbidNonWhitelisted, stopAtFirstError: false })`

### Internal (service-to-service)
- HMAC `X-Internal-Auth` header via `@pwt-ms/internal-auth`
- Services bind only to the Docker bridge network; not exposed externally
- Requests without a valid HMAC header are rejected with 401

## Data model

Each service manages its own tables in the shared `pwt-migration` PostgreSQL database (see
`infrastructure/postgres/README.md` for why this is one shared database with one shared role
rather than the per-service-database design `infrastructure/postgres/init.sql` describes but that
isn't actually wired up anywhere). Tables are named plainly per their domain (`assets`,
`vm_migrations`, `topology_snapshots`, etc.) - not prefixed by service name; verify against the
actual migration file for any given service rather than assuming a naming convention. All
entities use UUID primary keys except `auth`'s `user_profiles`, which is keyed by the external
identity provider's subject ID (`VARCHAR`).

### Migration strategy
- `synchronize: false` — no auto-sync in any environment
- Migrations live in `apps/backend/{service}/src/migrations/`, discovered via glob
  (`migrations: ['src/migrations/**/*.ts']` in each service's `src/data-source.ts`) - there is no
  central registry file to keep in sync
- Each service tracks its own applied migrations in its own `typeorm_migrations_<service>` table
  (distinct per service - see commit `76eb052`, and the regression guard in
  `scripts/validate-migrations.mjs`)
- CLI: `npm run migration:generate -w @pwt-ms/{service}` — generates a diff migration;
  `migration:show` — lists applied/pending; `migration:revert` — reverts the last migration
- `npm run migrate:all` / `migrate:revert` (`scripts/migrate.mjs`) wrap the per-service CLI calls
  with DB-connectivity and concurrent-run pre-flight checks, plus a structured JSONL audit trail
  (`logs/migrations-audit.log`)
- CI (`.github/workflows/ci.yml`) runs static well-formedness validation (`migrate:validate`),
  then `migrate:all` against a disposable Postgres container, then a full seed → revert → verify
  → reapply → verify drill (`scripts/verify-rollback.mjs`) - see the "Migration Validation" and
  "Rollback Validation" jobs
- Database schema rollback (as distinct from an application/container rollback - see
  `DEPLOYMENT.md` §8b) is `scripts/rollback-database.sh`: shows what would be reverted, requires
  typed confirmation, refuses to run against anything that looks like production without an
  explicit override

## Authentication flow

```
1. User logs in at Keycloak (browser redirect or direct grant)
2. Keycloak issues JWT with realm_access.roles claim
3. Browser includes Bearer token in every API request to gateway
4. Gateway validates signature via JWKS endpoint (cached 5 min)
5. Gateway passes X-User-Id / X-User-Roles headers to upstream
6. Upstream services trust these headers (internal network only)
```

## Observability

| Component | URL |
|---|---|
| Prometheus | http://localhost:9090 |
| Grafana | http://localhost:3001 (admin/CHANGE_ME_GRAFANA_PASSWORD) |
| Jaeger | http://localhost:16686 |
| OpenTelemetry collector | http://localhost:4318 (OTLP/HTTP) |

All services export:
- `http_request_duration_seconds` histogram (per route/status)
- `http_requests_total` counter
- `process_*` runtime metrics
- OpenTelemetry spans for every incoming request

## Frontend

The Next.js 15 app lives at `apps/frontend/web/`. It uses:
- **App Router** with a `[locale]/(app)/` layout for all authenticated pages
- **next-intl** for i18n (en/de/fr)
- **TanStack Query** for server state (`useQuery` / `useMutation`)
- A thin API client at `lib/api-client.ts` that prefixes all paths with `${GATEWAY_URL}/proxy`
- **Keycloak JS adapter** for SSO (configured in `providers/KeycloakProvider.tsx`)

## Shared packages

| Package | Purpose |
|---|---|
| `@pwt-ms/types` | TypeScript types shared across frontend and backend |
| `@pwt-ms/database` | TypeORM DataSource factory with SSL support |
| `@pwt-ms/auth-guard` | Keycloak JWT NestJS guard + role decorator |
| `@pwt-ms/logger` | Pino logger + AllExceptionsFilter |
| `@pwt-ms/metrics` | Prometheus NestJS module (histogram + counter) |
| `@pwt-ms/health` | NestJS health module (pg, redis, disk, memory) |
| `@pwt-ms/throttler` | Redis-backed ThrottlerModule config |
| `@pwt-ms/internal-auth` | HMAC middleware for service-to-service calls |
| `@pwt-ms/tracing` | OpenTelemetry tracer initialiser |
| `@pwt-ms/i18n` | Translation strings (en, de, fr) |
| `@pwt-ms/ai-adapters` | OpenAI / Anthropic adapter with fallback |
| `@pwt-ms/discovery-adapters` | SNMP, WMI, SSH scanner adapters |
| `@pwt-ms/export-engine` | PDF and CSV report generators |