# Production Readiness

Owner: Agent 9 (Security Engineer), with Agent 4 (operations) and Agent 1. Updated: 2026-12-17.
Legend: ✅ done with evidence · 🟡 partial · ❌ missing

## Runtime gate snapshot — 2026-12-17

The latest non-destructive `scripts/production-preflight.ps1 -ImageTag <commit-sha> -NonDestructive` checks fail closed because `.env.production`, the release digest manifest (`artifacts/release/image-manifest.txt`), production environment values, and published application images are absent. The production Compose model renders with `.env.example`, but this is structural validation only and no production deployment was attempted. The Docker CLI and Compose plugin are installed, but the Docker daemon/API is unavailable (`docker info` cannot connect to the Docker Desktop Linux engine), so no application or Woodpecker containers, volumes, backup/restore drill, or runtime health check can be claimed. TLS reverse-proxy configuration, Prometheus/Grafana monitoring configuration, and backup automation are present. Release, deployment, preflight, and rollback now require a 40-64 character Git commit SHA. The missing environment values, published immutable images, and Docker runtime remain external release prerequisites.

| # | Requirement | State | Evidence / gap | Backlog |
|---|---|---|---|---|
| 1 | Secure credential storage | 🟡 | `packages/credential-vault` (M0-03) is wired into migration-center `credentials` (M0-04): secrets are write-only and encrypted with AAD {credentialId, kind}; responses are metadata only; the internal resolve route is audited. Hyper-V discovery jobs carry only `credentialId`, and every in-scope queue has `removeOnComplete/removeOnFail` (M0-05). Unit evidence only, not committed. Postgres/Redis integration (DB dump, `KEYS bull:*`) not run (needs Docker). Executors (hyperv-migration, standalone-migration) do not resolve credentials yet (M4/M5) | M0-03..05 |
| 2 | Role-based access control | 🟡 | Global JWT and RolesGuard. Every mutating endpoint of the in-scope services now has `@Roles`. Auth role updates now call a fail-closed Keycloak Admin API adapter before updating the non-authoritative profile cache. Not yet done: e2e viewer→403, services outside the release scope, and real next-token verification | M0-07, M8-02 |
| 3 | Tenant isolation | 🟡 | Migration projects, managed credentials, Hyper-V hosts/discovery runs and VM/switch/disk/NIC children, standalone servers/discovery runs, risk assessments, dependency graphs, planning recommendations/plans, migration plans, migration-center project children, and validation checks/evidence now resolve tenant id from the Keycloak `tenant_id` claim or a single `/tenants/<id>` group, fail closed on missing/ambiguous context, persist additive ownership fields, and scope public reads, planning reads/writes, tenant-scoped dashboard activity, plan execution, queue workers, validation evidence, dependency graph reads, supported internal inventory calls, credential rotation, and Hyper-V capability/export/import credential resolution. Existing null-tenant rows remain inaccessible to tenant-scoped requests; deployed cross-tenant verification still requires migration/runtime evidence | M8-01 |
| 4 | Audit trails | 🟡 | `packages/audit` (AuditService, LoggerSink, HttpAuditSink, redaction, sink-failure isolation). migration-center persists to `audit_events` (RepositoryAuditSink) and accepts other services' records on `/migration-center/internal/audit-events` (service stamped from the HMAC caller). Hyper-V, standalone-migration, and validation now configure `HttpAuditSink` and emit plan/validation action records; runtime Postgres/HMAC row evidence remains. Append-only is enforced only in the application (no DB trigger or grant) | M0-06, M0-11 |
| 5 | Job recovery | 🟡 | Stalled and terminal failed-job handlers persist failure state for matching running discovery runs and migration steps while preserving checkpoints; explicit admin-approved resume endpoints preserve checkpoints; validation evidence is idempotent for a reused execution id; completed Hyper-V/standalone deliveries now no-op on a matching durable execution id; real Bull/worker recovery drill remains | M4-01, M8-03 |
| 6 | Retry handling | 🟡 | Bull attempts/backoff. Unsafe for infrastructure-changing steps (re-runs everything); WinRM retries auth failures | M1-01, ADR-005 |
| 7 | Worker health monitoring | 🟡 | `/readiness` reports Bull queue counts; `queue_jobs` gauges and Prometheus backlog/failure/service-down alerts are configured; live runtime verification remains | M8-04 |
| 8 | Logging and observability | 🟡 | pino, correlation id, Prometheus, OTEL, Grafana/Loki configs, and queue throughput/backlog dashboard rules. Live migration-specific scrape/alert verification remains | M8-04 |
| 9 | Backup and recovery | 🟡 | `scripts/backup-production.ps1` creates checksummed PostgreSQL, MinIO, and Keycloak backups; `scripts/verify-production-backup.ps1` provides a non-destructive pre-restore integrity gate; independent retention, scheduling, and an isolated restore drill remain | M8-06 |
| 10 | Automated tests | 🟡 | Unit tests are broad but mocked; no adapter or integration tests for the in-scope services | `TESTING_STATUS.md` |
| 11 | Deployment documentation | 🟡 | Stack deployment and Hyper-V/WinRM/staging-share prerequisite checklist are documented; environment review and real-host evidence remain open | M8-07 |
| 12 | Seed/default accounts | ✅ | Removed from the production realm import (`ba90eb3`); `keycloak-prod-users.sh check` | – |
| 13 | Internal service authentication | 🟡 | `@InternalRoute()` is in use: migration-center `internal/credentials/:id/secret` and `internal/audit-events` (unit tests with real HMAC verification; HTTP round trip on the deployed stack not run) | M0-02 |
| 14 | Destructive-action safeguards | 🟡 | Hyper-V rollback now fails closed without an executor and no VM/plan state mutation; legacy VM-migration manual terminal statuses and synthetic storage plans also fail closed; strategy-specific recovery, cutover confirmation, and real-host safeguards remain incomplete | M4-01, M4-09, M4-10 |

## Validation execution lifecycle evidence

The supported execution paths now enforce a mandatory validation gate. `HyperVMigrationService` and `StandaloneMigrationService` derive a deterministic execution id from the approved plan revision and call the internal validation suite before queueing. The Hyper-V processor runs the post suite after the export/import adapter validates the target, transitions the shared engine through `validating`, and only marks the plan completed when that suite passes with engine evidence. `ValidationExecutionEvidenceEntity` records project, plan, execution, phase, status, result, and sanitized evidence under a uniqueness constraint; the worker also coalesces concurrent deliveries in-process, so queue retries reuse terminal evidence instead of invoking a probe twice. Post-validation failures are recorded in step evidence and a separate `validation-failed` plan event with the execution id and phase.

This is repository-level and fake-adapter evidence only. The validation service, internal HMAC route, TypeORM migrations, real WinRM/SSH/network probes, deployed queue retry behavior, and a migration-lab run are still required before runtime or production readiness can be claimed. Missing validation configuration intentionally blocks execution.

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
| standalone-migration | POST | `/standalone-migration/plans/:id/approve` | `StandaloneMigrationController.approve` | admin | approval route; execution remains worker/state-machine controlled |
| validation | POST | `/validation` | `ValidationController.create` | admin, engineer | added |
| validation | POST | `/validation/bulk` | `ValidationController.bulkCreate` | admin, engineer | added |
| validation | POST | `/validation/:id/run` | `ValidationController.run` | admin, engineer | added |
| validation | POST | `/validation/run-all` | `ValidationController.runAll` | admin, engineer | added |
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
- Manual terminal-state routes for standalone migration, migration-center, and validation have been removed under M4-11; the legacy VM-migration status endpoint rejects terminal updates, and its storage-plan endpoint no longer returns synthetic data. Execution and validation results now proceed through workers and the state machine.
- Credential management is `@Roles('admin')` (M0-04, rows above; `test/credentials.controller.roles.spec.ts` also pins both internal controllers to `@InternalRoute` with no `@Roles`/`@Public`). Approval is `@Roles('admin')`; cutover is not implemented yet and must be added to this matrix when delivered (M4-09). ADR-009 §3 says cutover confirmation may come from `admin` *or* `engineer`, while ADR-011 and this policy say `admin`. The Lead Architect needs to reconcile this before M4-09.
- Roles come from the Keycloak JWT. `PATCH /auth/users/:id/role` now assigns the Keycloak realm role through the auth service's Admin API adapter and only updates the local profile cache after that assignment succeeds; missing Keycloak administration configuration fails closed. Real Keycloak assignment and next-token verification remain unclaimed (M8-02).
