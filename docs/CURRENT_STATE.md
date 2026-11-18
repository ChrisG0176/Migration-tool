# CURRENT_STATE — ProWinTech Migration Suite

> **Superseded (2026-11-12).** This is a dated snapshot from 2026-07-11. The current state is in
> [docs/implementation/IMPLEMENTATION_STATUS.md](implementation/IMPLEMENTATION_STATUS.md). Known corrections to the claims below:
> - **GAP-002 / orphan queues:** `hyperv-migration`, `validation-jobs` and `hyperv-discovery` now have processors with
>   `@OnQueueFailed` handlers (GAP-009). The migration processors fail honestly with "not implemented" and validation returns `skipped` (`ecd04fd`).
> - **GAP-006 / HMAC:** enforced on `@InternalRoute()` routes since M0-02. The gateway signs every proxied request; ordinary routes rely on the user JWT.
> - **GAP-016 / `@Roles`:** applied to every mutating endpoint of the in-scope services since M0-07.
> - **GAP-017 / WebSocket auth:** sockets authenticate with the JWT and are disconnected when it expires.
> - **GAP-001 / frontend auth:** an auth callback exists and the API client sends the Bearer token.
> - **Gateway routing:** `/proxy/:service/*` used to drop the service segment, so proxied calls returned 404. Fixed in M0-01 (ADR-010).

**Generated:** 2026-07-11  
**Repository:** `D:\Development\Projects\ProWinTech\Migration Suite`  
**Method:** Evidence-based inspection (code, configs, tests). Documentation treated as unverified unless corroborated.

---

## 1. Verified Architecture

### Monorepo

| Item | Verified value | Evidence |
|------|----------------|----------|
| Package manager | npm workspaces | `package.json` workspaces |
| Build orchestrator | Turborepo 2 | `turbo.json` |
| Node engine | >=20 | `package.json` engines |
| Backend services | **20** NestJS apps | `apps/backend/*` (20 `package.json` files) |
| Shared packages | **16** source packages | `packages/*` (excl. node_modules) |
| Frontend apps | **1** Next.js 15 | `apps/frontend/web` |
| Desktop | **1** Tauri 2 shell | `apps/desktop` (deferred) |

### Runtime topology

```
Browser/Tauri → Gateway :3100 → Microservices :3101-3119
                     ↓
              Keycloak :8080 (JWT/JWKS)
                     ↓
         PostgreSQL 16 + Redis 7 + MinIO
```

### Service port map (verified in `gateway.service.ts`)

| Service | Port |
|---------|------|
| gateway | 3100 |
| discovery | 3101 |
| topology | 3102 |
| migration | 3103 |
| dns | 3104 |
| ad-migration | 3105 |
| vm-migration | 3106 |
| cloud-migration | 3107 |
| install-wizard | 3108 |
| ai-runbook | 3109 |
| troubleshoot | 3110 |
| reports | 3111 |
| auth | 3112 |
| hyperv-migration | 3113 |
| standalone-migration | 3114 |
| validation | 3115 |
| risk-analysis | 3116 |
| dependency | 3117 |
| planning | 3118 |
| migration-center | 3119 |

### Communication pattern

- **External:** Client → Gateway `/proxy/:service/*` with Bearer JWT
- **Internal:** Gateway signs outbound requests with HMAC (`@pwt-ms/internal-auth`)
- **No service-to-service HTTP mesh** — workflows composed via gateway + frontend
- **WebSocket:** Gateway topology relay + migration-center monitoring (Socket.IO)

### Shared platform packages (`@pwt-ms/*`)

| Package | Wired in services |
|---------|-------------------|
| types, auth-guard, logger, metrics, health, throttler, tracing, internal-auth, database | Yes (19/20 services) |
| discovery-adapters | **Only migration-center** (HyperVAdapter) |
| ai-adapters | planning, risk-analysis, troubleshoot, ai-runbook |
| export-engine | Declared in migration-center; **unused in src** |
| job-queue, cache | **Not wired** in any backend service |
| i18n | Frontend only |

---

## 2. Verified Capabilities (What Works)

### Backend

| Area | Status | Evidence |
|------|--------|----------|
| Gateway JWT validation (JWKS) | ✅ Implemented | `gateway.service.ts` L45-78, L91-102 |
| Gateway HMAC signing (outbound) | ✅ Implemented | `gateway.service.ts` L113+ |
| Uniform service bootstrap | ✅ 20/20 services | helmet, ValidationPipe, Swagger (dev), OTEL |
| Health + metrics endpoints | ✅ All services | E2E `health.e2e-spec.ts` |
| TypeORM migrations (per service) | ✅ Initial schemas | `apps/backend/*/src/migrations/` |
| Migration Center workflow model | ✅ 11 phases auto-created | `migration-project.service.ts` L17-66 |
| Standalone migration Bull processor | ✅ 4-step pipeline | `standalone-migration.processor.ts` |
| Discovery file import (JSON/CSV) | ✅ Works | `scan.processor.ts` handleImport |
| Hyper-V sync discovery | ✅ Works | `hyperv-inventory.service.ts` discoverAndPersist |
| AI services (planning, risk, troubleshoot, runbook) | ✅ Adapter factory wired | `packages/ai-adapters` |
| CI/CD pipeline | ✅ Lint, test, migrate, Docker matrix | `.github/workflows/ci.yml` |

### Frontend

| Area | Status | Evidence |
|------|--------|----------|
| 24 locale-prefixed feature pages | ✅ Implemented | `apps/frontend/web/src/app/[locale]/(app)/` |
| TanStack Query data fetching | ✅ Implemented | `(app)/layout.tsx` |
| API client (gateway proxy) | ✅ Thin fetch wrapper | `lib/api-client.ts` |
| i18n (en/de/fr) | ✅ next-intl + `@pwt-ms/i18n` | `src/i18n/` |
| Middleware OIDC redirect intent | ⚠️ Partial | `middleware.ts` — redirect only |

### Testing

| Layer | Count | Coverage |
|-------|-------|----------|
| Backend unit specs | 52 files | All 20 services |
| Package specs | 18 files | 8 packages |
| Integration tests | 6 specs | Partial service matrix |
| E2E health smoke | 20 services | `/health` + `/metrics` |
| E2E API flows | ~10 areas | Keycloak password grant in test helper |
| Frontend tests | **0** | No test script in `package.json` |

---

## 3. Missing Capabilities (Verified Gaps)

### P0 — Production blockers

| ID | Gap | Evidence |
|----|-----|----------|
| GAP-001 | **Frontend auth lifecycle incomplete** | No `/auth/callback`, no token cookie setter, no Bearer in `api-client.ts` |
| GAP-002 | **3 orphan Bull queues** (no processors) | `hyperv-migration`, `validation-jobs`, `hyperv-discovery` |
| GAP-003 | **Discovery scan is stub** | `scan.processor.ts` handleScan — no adapter calls; job now fails honestly (throws) instead of reporting false success |
| GAP-004 | **Migration service entity registration broken** | 3 entities injected but not in `migration.module.ts` or migrations |
| GAP-005 | **Prod env var mismatch** | `docker-compose.prod.yml` uses `NEXT_PUBLIC_KC_*`; code reads `NEXT_PUBLIC_KEYCLOAK_*` |

### P1 — Production risks

| ID | Gap | Evidence |
|----|-----|----------|
| GAP-006 | HMAC verification unwired | `@InternalRoute()` — 0 usages in `apps/backend` |
| GAP-007 | Pre-enqueue status stuck states | hyperv-migration + validation set `in-progress`/`running` before orphan enqueue |
| GAP-008 | `@pwt-ms/discovery-adapters` unused by discovery service | Dependency declared, never imported |
| GAP-009 | No Bull failure hooks | No `@OnQueueFailed` anywhere |
| GAP-010 | Auth service chicken-and-egg | `POST /auth/validate` not `@Public()` |
| GAP-011 | No frontend tests | Zero spec files under `apps/frontend/web` |
| GAP-012 | No full workflow E2E | E2E covers fragments, not end-to-end migration lifecycle |

### P2 — Engineering debt

| ID | Gap | Evidence |
|----|-----|----------|
| GAP-013 | Unused packages: job-queue, cache, export-engine | No imports in backend src |
| GAP-014 | Stub responses: vm-migration storage, cloud cost, reports content | Service source comments |
| GAP-015 | Discovery migration ordering bug | `uuid_generate_v4()` before `CREATE EXTENSION` |
| GAP-016 | `@Roles()` never used | Decorator exists, 0 controller usages |
| GAP-017 | WebSocket auth missing | `useSocket.ts` — no token |
| GAP-018 | Doc drift | ARCHITECTURE.md references KeycloakProvider, wrong header names |

---

## 4. Queue Processor Inventory

| Service | Queue | Processor | Status |
|---------|-------|-----------|--------|
| discovery | `scan-jobs` | `scan.processor.ts` | ⚠️ scan stub; import works |
| standalone-migration | `standalone-migration` | `standalone-migration.processor.ts` | ✅ Full (steps stubbed) |
| hyperv-migration | `hyperv-migration` | **None** | ❌ Orphan |
| validation | `validation-jobs` | **None** | ❌ Orphan |
| migration-center | `hyperv-discovery` | **None** | ❌ Orphan (sync path works) |
| migration | — | — | No Bull |
| vm-migration | — | — | No Bull |

---

## 5. Authentication State Summary

| Component | Status |
|-----------|--------|
| Gateway JWT + JWKS | ✅ Complete |
| Gateway user header propagation | ✅ Complete |
| Gateway outbound HMAC sign | ✅ Complete |
| `@pwt-ms/auth-guard` package | ✅ Complete |
| `@pwt-ms/internal-auth` package | ✅ Complete; **not enforced on routes** |
| Frontend login/callback/token/refresh/logout | ❌ Missing |
| Frontend API Authorization header | ❌ Missing |
| E2E auth (password grant in tests) | ✅ Backend test path only |

See `docs/AUTH_COMPLETION_REPORT.md` for remediation spec.

---

## 6. Migration Center Workflow (Current)

Phases defined and auto-created on project creation:

```
discovery → inventory → dependency-analysis → risk-assessment →
migration-planning → validation → execution → monitoring →
verification → reporting → completion
```

**Gap:** Phases are **data model only**. No orchestration engine drives transitions, retries, compensation, or cross-service coordination.

---

## 7. Recommended Order of Changes

| Order | Workstream | Rationale |
|-------|------------|-----------|
| 1 | **Authentication completion** | Unblocks all frontend → gateway flows |
| 2 | **Migration entity fix** | Prevents runtime DI failure on migration service |
| 3 | **Bull processor completion** | Unblocks async execution paths |
| 4 | **Discovery pipeline wiring** | Connects existing adapters to scan jobs |
| 5 | **Workflow engine package** | Orchestration without Temporal |
| 6 | **E2E workflow tests** | Validates production path |
| 7 | **Security hardening** | InternalRoute, nonce store, env alignment |
| 8 | **Operations** | K8s readiness, graceful shutdown audit |

---

## 8. Maturity Scores (Evidence-Based)

| Dimension | Score | Notes |
|-----------|-------|-------|
| Architecture | 86/100 | Consistent patterns, clear boundaries |
| Production readiness | ~65/100 | Auth + queues + discovery block E2E |
| Security (backend) | 75/100 | JWT strong; HMAC not enforced |
| Security (frontend) | 25/100 | Auth flow incomplete |
| Testing | 60/100 | Backend strong; frontend + workflow E2E weak |
| Operations | 70/100 | OTEL/metrics/CI good; K8s not validated |

**Overall grade: C+** — Enterprise architecture, incomplete productization.
