# Production Readiness

Owner: Agent 9 (Security Engineer), with Agent 4 (operations) and Agent 1. Updated: 2026-11-12.
Legend: ✅ done with evidence · 🟡 partial · ❌ missing

| # | Requirement | State | Evidence / gap | Backlog |
|---|---|---|---|---|
| 1 | Secure credential storage | 🟡 | `packages/credential-vault` (M0-03) is wired into migration-center `credentials` (M0-04): secrets are write-only and encrypted with AAD {credentialId, kind}; responses are metadata only; the internal resolve route is audited. Hyper-V discovery jobs carry only `credentialId`, and every in-scope queue has `removeOnComplete/removeOnFail` (M0-05). Unit evidence only, not committed. Postgres/Redis integration (DB dump, `KEYS bull:*`) not run (needs Docker). Executors (hyperv-migration, standalone-migration) do not resolve credentials yet (M4/M5) | M0-03..05 |
| 2 | Role-based access control | 🟡 | Global JWT and RolesGuard. Every mutating endpoint of the in-scope services now has `@Roles` (see matrix below; metadata tests, not committed). Not yet done: e2e viewer→403, services outside the release scope, and the local role change, which still has no effect | M0-07, M8-02 |
| 3 | Tenant isolation | ❌ | No tenant concept; data is scoped by project id with no ownership check | M8-01 |
| 4 | Audit trails | 🟡 | `packages/audit` (AuditService, LoggerSink, HttpAuditSink, redaction, sink-failure isolation). migration-center persists to `audit_events` (RepositoryAuditSink) and accepts other services' records on `/migration-center/internal/audit-events` (service stamped from the HMAC caller). Call sites: `credential.create/delete/resolve` only. Not yet: HttpAuditSink in other services, approval/execute/cutover/recovery events (M4), row evidence against Postgres. Append-only is enforced only in the application (no DB trigger or grant) | M0-06 |
| 5 | Job recovery | ❌ | Stalled/failed handlers only log or flip status; no resume | M4-01, M8-03 |
| 6 | Retry handling | 🟡 | Bull attempts/backoff. Unsafe for infrastructure-changing steps (re-runs everything); WinRM retries auth failures | M1-01, ADR-005 |
| 7 | Worker health monitoring | ❌ | No queue metrics in readiness; `observeQueueJob` exists | M8-04 |
| 8 | Logging and observability | 🟡 | pino, correlation id, Prometheus, OTEL, Grafana/Loki configs. No migration-specific dashboards | M8-04 |
| 9 | Backup and recovery | 🟡 | Manual procedures in `BACKUP.md`; nothing scheduled; no restore drill | M8-06 |
| 10 | Automated tests | 🟡 | Unit tests are broad but mocked; no adapter or integration tests for the in-scope services | `TESTING_STATUS.md` |
| 11 | Deployment documentation | 🟡 | `DEPLOYMENT.md` is detailed for the stack; missing Hyper-V/WinRM prerequisites and staging share | M8-07 |
| 12 | Seed/default accounts | ✅ | Removed from the production realm import (`ba90eb3`); `keycloak-prod-users.sh check` | – |
| 13 | Internal service authentication | 🟡 | `@InternalRoute()` is in use: migration-center `internal/credentials/:id/secret` and `internal/audit-events` (unit tests with real HMAC verification; HTTP round trip on the deployed stack not run) | M0-02 |
| 14 | Destructive-action safeguards | ❌ | To be enforced by the engine (ADR-009) | M4-01 |

## Endpoint → role matrix
Filled in by M0-07 (2026-11-12, not committed). Every mutating endpoint of in-scope services must appear here with its required role.

**Policy (ADR-011):** `viewer` = read-only (all `GET` routes stay open to any authenticated user); `engineer` = create/update/discover/plan/run/execute; `admin` = everything `engineer` can do plus delete, approve, cutover, credential management and role changes.
**Guard semantics:** `RolesGuard` (`packages/auth-guard`) allows a request when the JWT `realm_access.roles` contains **any** listed role. There is no role hierarchy, so `admin` is listed explicitly on every engineer route.
**Enforcement evidence:** `test/*.roles.spec.ts` in each service reads the `@Roles` metadata with `Reflector`. It fails if a new `POST/PUT/PATCH/DELETE` handler is added without an entry, if any mutating handler omits `admin` or includes `viewer`, or if a read handler gets a role restriction. The e2e check "viewer → 403 on each mutating route" still needs the Docker stack (not run).
Paths are shown as the service sees them. `migration-center` routes get the `/migration-center` global prefix (ADR-010) once the architect lands it.

| Service | Method | Path | Handler | Required roles | Change in M0-07 |
|---|---|---|---|---|---|
| migration-center | POST | `/hyperv-inventory/discover` | `HyperVInventoryController.discover` | admin, engineer | added (deprecated wrapper since M1-06) |
| migration-center | POST | `/hyperv-inventory/discover/sync` | `HyperVInventoryController.discoverSync` | admin, engineer | added (deprecated wrapper since M1-06) |
| migration-center | POST | `/hyperv-inventory/hosts` | `HyperVInventoryController.registerHost` | admin, engineer | added (M1-06) |
| migration-center | PATCH | `/hyperv-inventory/hosts/:id` | `HyperVInventoryController.updateHost` | admin, engineer | added (M1-06) |
| migration-center | DELETE | `/hyperv-inventory/hosts/:id` | `HyperVInventoryController.deleteHost` | admin | added (M1-06) |
| migration-center | POST | `/hyperv-inventory/hosts/:id/test-connection` | `HyperVInventoryController.testConnection` | admin, engineer | added (M1-06) |
| migration-center | POST | `/hyperv-inventory/hosts/:id/discover` | `HyperVInventoryController.discoverHost` | admin, engineer | added (M1-06) |
| migration-center | POST | `/migration-projects` | `MigrationProjectController.create` | admin, engineer | added |
| migration-center | PATCH | `/migration-projects/:id/status` | `MigrationProjectController.updateStatus` | admin, engineer | unchanged |
| migration-center | POST | `/migration-projects/:id/phases/:phase/advance` | `MigrationProjectController.advancePhase` | admin, engineer | unchanged |
| migration-center | POST | `/migration-projects/:id/checkpoints` | `MigrationProjectController.createCheckpoint` | admin, engineer | unchanged |
| migration-center | POST | `/migration-projects/:id/rollback` | `MigrationProjectController.triggerRollback` | admin, engineer | unchanged |
| migration-center | POST | `/standalone-inventory` | `StandaloneInventoryController.upsert` | admin, engineer | added |
| migration-center | DELETE | `/standalone-inventory/:id` | `StandaloneInventoryController.deleteServer` | **admin** | tightened from admin, engineer (delete = admin) |
| hyperv-migration | POST | `/hyperv-migration/plans` | `HyperVMigrationController.createPlan` | admin, engineer | added |
| hyperv-migration | POST | `/hyperv-migration/plans/:id/execute` | `HyperVMigrationController.execute` | admin, engineer | unchanged |
| hyperv-migration | POST | `/hyperv-migration/plans/:id/pause` | `HyperVMigrationController.pause` | admin, engineer | unchanged |
| hyperv-migration | POST | `/hyperv-migration/plans/:id/rollback` | `HyperVMigrationController.rollback` | admin, engineer | unchanged |
| standalone-migration | POST | `/standalone-migration/plans` | `StandaloneMigrationController.createPlan` | admin, engineer | added |
| standalone-migration | POST | `/standalone-migration/plans/:id/execute` | `StandaloneMigrationController.execute` | admin, engineer | unchanged |
| standalone-migration | POST | `/standalone-migration/plans/:id/status` | `StandaloneMigrationController.updateStatus` | admin, engineer | unchanged (see open risks) |
| validation | POST | `/validation` | `ValidationController.create` | admin, engineer | added |
| validation | POST | `/validation/bulk` | `ValidationController.bulkCreate` | admin, engineer | added |
| validation | POST | `/validation/:id/run` | `ValidationController.run` | admin, engineer | added |
| validation | POST | `/validation/run-all` | `ValidationController.runAll` | admin, engineer | added |
| validation | PATCH | `/validation/:id/result` | `ValidationController.updateResult` | admin, engineer | added (see open risks) |
| risk-analysis | POST | `/risk-analysis/:migrationProjectId/analyze` | `RiskAnalysisController.analyze` | admin, engineer | added |
| dependency | POST | `/dependency/:migrationProjectId/build` | `DependencyController.buildGraph` | admin, engineer | added |
| planning | POST | `/planning/:migrationProjectId/generate` | `PlanningController.generate` | admin, engineer | added |
| planning | POST | `/planning/:migrationProjectId/plans` | `PlanningController.createPlan` | admin, engineer | added |
| migration-center | POST | `/credentials` | `CredentialsController.create` | **admin** | new (M0-04) |
| migration-center | GET | `/credentials` | `CredentialsController.list` | admin, engineer (read restricted, no viewer) | new (M0-04) |
| migration-center | GET | `/credentials/:id` | `CredentialsController.get` | admin, engineer (read restricted, no viewer) | new (M0-04) |
| migration-center | DELETE | `/credentials/:id` | `CredentialsController.remove` | **admin** | new (M0-04) |
| migration-center | GET | `/internal/credentials/:id/secret` | `InternalCredentialsController.resolve` | none: `@InternalRoute` (HMAC service call only; gateway 404) | new (M0-04) |
| migration-center | POST | `/internal/audit-events` | `InternalAuditEventsController.ingest` | none: `@InternalRoute` (HMAC service call only; gateway 404) | new (M0-06) |

**Open risks (for the owners and later milestones):**
- `POST /standalone-migration/plans/:id/status`, `PATCH /migration-projects/:id/status` and `PATCH /validation/:id/result` let an engineer set a terminal state (for example `completed` or a passed result) by hand, with no evidence. This conflicts with ADR-009 §4. They should be removed or made admin-only overrides with an audit record once the M4/M5 state machine and the validation probes exist.
- Credential management is `@Roles('admin')` (M0-04, rows above; `test/credentials.controller.roles.spec.ts` also pins both internal controllers to `@InternalRoute` with no `@Roles`/`@Public`). Approve and cutover endpoints do not exist yet. When they are added (M4-01 approvals, M4-09 cutover) they must be `@Roles('admin')` and get a row here. ADR-009 §3 says cutover confirmation may come from `admin` *or* `engineer`, while ADR-011 and this policy say `admin`. The Lead Architect needs to reconcile this before M4-09.
- Roles come from the Keycloak JWT. The local `PATCH /auth/users/:id/role` has no effect (M8-02).
