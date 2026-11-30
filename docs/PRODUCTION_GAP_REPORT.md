# Production Gap Report — ProWinTech Migration Suite

**Generated:** 2026-07-11  
**Target:** Production-ready MSP migration platform  
**Constraint:** No architecture redesign; preserve existing patterns

> **Historical snapshot — do not use as the current implementation inventory.** This report predates the M0–M2 work now present on `main`. In particular, the frontend auth callback/API token path, migration entity registration, internal-route HMAC usage, RBAC coverage, WebSocket JWT handling, queue processors/failure hooks, and BitLocker protection-status field have changed since this report was generated. The current verified baseline is [PROJECT_AUDIT.md](../PROJECT_AUDIT.md) and the milestone record is [IMPLEMENTATION_STATUS.md](implementation/IMPLEMENTATION_STATUS.md). The remaining rows below are retained as historical technical-debt context and require re-verification before being scheduled.

---

## Technical Debt Register

| ID | Severity | Current State | Evidence | Required Change | Files Affected | Effort |
|----|----------|---------------|----------|-----------------|----------------|--------|
| GAP-001 | P0 | Frontend auth incomplete | No callback, no Bearer header | BFF token exchange + cookie + api-client auth | `apps/frontend/web/src/**`, `docker-compose.prod.yml` | 3-5d |
| GAP-002 | P0 | 3 orphan Bull queues | No `@Processor` for hyperv-migration, validation-jobs, hyperv-discovery | Implement processors + failure hooks | 3 service dirs | 4-6d |
| GAP-003 | P0 | Discovery scan stub | `scan.processor.ts` L24-30 | Wire adapter factory + persist assets | `discovery/scan.processor.ts`, new `adapter-factory.ts` | 3-4d |
| GAP-004 | P0 | Migration entity DI broken | 3 entities not in module/migration | Register entities + SQL migration | `migration.module.ts`, `app.module.ts`, `data-source.ts`, new migration | 1d |
| GAP-005 | P0 | Prod env mismatch | KC vs KEYCLOAK var names | Align compose or middleware | `docker-compose.prod.yml`, `middleware.ts` | 0.5d |
| GAP-006 | P1 | HMAC not enforced | 0 `@InternalRoute()` usages | Annotate internal routes or update docs | All services + gateway | 2d |
| GAP-007 | P1 | Stuck job states | Status set before orphan enqueue | Processors + `@OnQueueFailed` reconciliation | hyperv-migration, validation services | 2d |
| GAP-008 | P1 | Discovery adapters orphaned | Package unused by discovery | Adapter dispatch in scan processor | `discovery/`, `discovery-adapters/` | incl. GAP-003 |
| GAP-009 | P1 | No queue failure hooks | No `@OnQueueFailed` | Add global failure handler per queue | All Bull services | 1-2d |
| GAP-010 | P1 | Auth validate chicken-egg | No `@Public()` on validate | Add decorator | `auth.controller.ts` | 0.5d |
| GAP-011 | P1 | Zero frontend tests | No test script | Vitest + RTL + Playwright | `apps/frontend/web/` | 5-7d |
| GAP-012 | P1 | No workflow E2E | Fragment coverage only | Full migration lifecycle E2E | `test/e2e/` | 4-5d |
| GAP-013 | P2 | Unused packages | job-queue, cache, export-engine | Wire or remove from deps | `packages/`, consumers | 2-3d |
| GAP-014 | P2 | Stub domain responses | VM storage, cloud cost, reports | Implement or flag as preview | vm-migration, cloud-migration, reports | 5-10d |
| GAP-015 | P2 | Discovery migration bug | Extension after uuid default | Reorder SQL | `discovery/migrations/` | 0.5d |
| GAP-016 | P2 | RBAC unused | `@Roles()` never applied | Apply to admin endpoints | Controllers across services | 2d |
| GAP-017 | P2 | WS auth missing | Socket connects without token | Pass token in auth handshake | `useSocket.ts`, gateway WS | 1d |
| GAP-018 | P2 | Doc drift | Wrong header names, missing files | Update ARCHITECTURE.md | `ARCHITECTURE.md` | 0.5d |
| GAP-019 | P1 | No workflow orchestration | Phases are data-only | `packages/workflow-engine` + migration-center integration | New package + migration-center | 8-12d |
| GAP-020 | P2 | No idempotency at workflow level | migration idempotency entities unwired | Complete GAP-004 + expose APIs | migration service | 2d |
| GAP-021 | P2 | K8s readiness unvalidated | Docker-compose only | Readiness/liveness audit, external secrets doc | All Dockerfiles, DEPLOYMENT.md | 3d |
| GAP-022 | P2 | No SBOM in CI | Trivy fs only | Add Syft/CycloneDX generation | `.github/workflows/ci.yml` | 1d |

---

## Production Readiness Scorecard

| Dimension | Score | Grade |
|-----------|-------|-------|
| Architecture | 86/100 | A- |
| Security | 62/100 | D+ |
| Testing | 58/100 | D+ |
| DevOps/CI | 78/100 | B |
| Operations | 68/100 | C+ |
| Scalability | 70/100 | C+ |
| Maintainability | 82/100 | B+ |
| Documentation | 72/100 | C+ |
| AI readiness | 75/100 | B- |
| **Overall** | **72/100** | **C+** |

**Frontend production readiness:** 35/100 (auth blocker)

---

## Sprint Plan

### Sprint 1 (Days 1-14): Authentication + Queue Processors + Entity Fix

**Goal:** Unblock E2E product flows

| Task | Owner | Dependencies |
|------|-------|--------------|
| Complete auth BFF (GAP-001, GAP-005) | Frontend engineer | Keycloak realm config |
| Fix migration entity registration (GAP-004) | Backend engineer | — |
| Implement hyperv-discovery processor | Backend engineer | HyperVAdapter (exists) |
| Implement validation-jobs processor | Backend engineer | — |
| Implement hyperv-migration processor | Backend engineer | — |
| Add `@OnQueueFailed` handlers (GAP-009) | Backend engineer | Processors |
| Fix auth `@Public()` (GAP-010) | Backend engineer | — |

**Exit criteria:** User login works; async Hyper-V discovery and validation jobs complete; migration service starts without DI errors.

---

### Sprint 2 (Days 15-28): Workflow Engine + Discovery Pipeline

**Goal:** Reliable execution orchestration

| Task | Owner | Dependencies |
|------|-------|--------------|
| Create `packages/workflow-engine` (GAP-019) | Platform architect | types package |
| Integrate workflow engine in migration-center | Backend engineer | Sprint 1 |
| Wire discovery scan to adapters (GAP-003, GAP-008) | Backend engineer | discovery-adapters |
| Add scan progress events + audit logs | Backend engineer | Redis pub/sub or WS |
| Fix discovery migration ordering (GAP-015) | Backend engineer | — |
| Use CsvImporter/NmapXmlImporter in import path | Backend engineer | — |

**Exit criteria:** Discovery scan persists real assets; migration-center drives phase transitions.

---

### Sprint 3 (Days 29-42): E2E Testing + Reliability

**Goal:** >80% critical workflow coverage

| Task | Owner | Dependencies |
|------|-------|--------------|
| Full workflow E2E test (GAP-012) | QA/Platform | Sprint 1-2 |
| Frontend Vitest + RTL setup (GAP-011) | Frontend engineer | Auth complete |
| Playwright E2E for login + project create | Frontend engineer | Auth complete |
| Failure recovery tests (queue retry, rollback) | Backend engineer | Processors |
| Fix migration.service.spec.ts (6 repos) | Backend engineer | GAP-004 |

**Exit criteria:** CI runs workflow E2E; auth + discovery + validation paths green.

---

### Sprint 4 (Days 43-56): Operations + Security Hardening

**Goal:** Production deployment confidence

| Task | Owner | Dependencies |
|------|-------|--------------|
| Wire `@InternalRoute()` or document trust model (GAP-006) | Security/Platform | — |
| Redis nonce store option (GAP-006) | Platform | Redis |
| Apply `@Roles()` to admin endpoints (GAP-016) | Backend engineer | Auth |
| WebSocket auth (GAP-017) | Full-stack | Auth |
| K8s readiness assessment (GAP-021) | DevOps | — |
| SBOM generation in CI (GAP-022) | DevOps | — |
| Wire export-engine to reports (GAP-013) | Backend engineer | — |
| Update ARCHITECTURE.md (GAP-018) | Tech writer | — |

**Exit criteria:** Security review passed; K8s deployment guide; SBOM in CI artifacts.

---

## Recommended Cursor Implementation Tasks (Ordered)

See `docs/AUTH_COMPLETION_REPORT.md` for auth task details.

### Task AUTH-1: API token route handler
- **File:** `apps/frontend/web/src/app/api/auth/token/route.ts` (create)
- **Issue:** No code exchange endpoint
- **Change:** POST handler exchanges authorization code with Keycloak token endpoint; sets httpOnly cookies
- **Test:** Unit test with mocked fetch
- **Validate:** `cd apps/frontend/web && npx tsc --noEmit`

### Task AUTH-2: api-client authorization
- **File:** `apps/frontend/web/src/lib/api-client.ts`
- **Issue:** No Bearer header
- **Change:** Fetch session token from `/api/auth/session` or read cookie server-side in route handlers; attach `Authorization: Bearer`
- **Test:** `api-client.test.ts`
- **Validate:** Manual login + discovery page load

### Task QUEUE-1: hyperv-discovery processor
- **File:** `apps/backend/migration-center/src/hyperv-inventory/hyperv-discovery.processor.ts` (create)
- **Issue:** Jobs enqueued, never consumed
- **Change:** `@Processor('hyperv-discovery')` calling existing `discoverAndPersist()` logic
- **Test:** Extend `hyperv-inventory.service.spec.ts`
- **Validate:** `npm run test -w @pwt-ms/migration-center`

### Task QUEUE-2: validation-jobs processor
- **File:** `apps/backend/validation/src/validation/validation.processor.ts` (create)
- **Issue:** Validations stuck in `running`
- **Change:** Process `run-check` jobs; update entity status; retry with backoff
- **Test:** New processor spec
- **Validate:** `npm run test -w @pwt-ms/validation`

### Task QUEUE-3: hyperv-migration processor
- **File:** `apps/backend/hyperv-migration/src/hyperv-migration/hyperv-migration.processor.ts` (create)
- **Issue:** Plans stuck in `in-progress`
- **Change:** Execute plan steps; failure reconciliation
- **Test:** New processor spec
- **Validate:** `npm run test -w @pwt-ms/hyperv-migration`

### Task DATA-1: Migration entity registration
- **Files:** `migration.module.ts`, `app.module.ts`, `data-source.ts`, new migration file
- **Issue:** DI failure for 3 repositories
- **Change:** Register IdempotencyKeyEntity, MigrationProgressEntity, MigrationLockEntity + CREATE TABLE
- **Test:** Fix `migration.service.spec.ts` mocks
- **Validate:** `npm run migration:run -w @pwt-ms/migration-svc && npm run test -w @pwt-ms/migration-svc`

### Task DISC-1: Discovery adapter dispatch
- **File:** `apps/backend/discovery/src/discovery/scan.processor.ts`
- **Issue:** Scan handler is no-op
- **Change:** Factory selects adapter by `job.data.method`; normalize results; persist to assetRepo
- **Test:** Extend `scan.processor.spec.ts` with mocked adapters
- **Validate:** `npm run test -w @pwt-ms/discovery`

### Task WF-1: Workflow engine package
- **Package:** `packages/workflow-engine` (create)
- **Issue:** No orchestration abstraction
- **Change:** State machine interface, transition guards, checkpoint/retry/compensation hooks
- **Test:** Unit tests for transitions
- **Validate:** `npx turbo build --filter=@pwt-ms/workflow-engine`

---

## 180-Day Target State

| Capability | Target |
|------------|--------|
| Auth | Full OIDC lifecycle with refresh + logout |
| Discovery | All 8 adapter types executable via API |
| Execution | All Bull queues have processors + DLQ |
| Orchestration | migration-center owns workflow via workflow-engine |
| Testing | Workflow E2E in CI; frontend component tests |
| Security | HMAC enforced or documented; RBAC on admin routes |
| Operations | K8s manifests or Helm chart; external secrets |

**Target grade:** B+ (production-ready for controlled MSP deployments)
