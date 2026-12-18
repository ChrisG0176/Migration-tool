# Implementation Status

Owner: Agent 1 (Lead Architect). Updated: 2026-12-18.

## 1. Baseline (repository analysis 2026-11-10, read-only, four parallel analyses + architect verification)

| Area | Real today | Simulated / missing | Key evidence |
|---|---|---|---|
| Gateway routing | JWT, HMAC signing, proxy | Strips `/proxy/<svc>` → upstream path loses controller prefix → proxied calls 404 (code-verified, not run) | `gateway.service.ts:88` |
| Hyper-V discovery | Real WinRM (NTLM) + 5 PowerShell inventories (host, switches, CSV storage, VMs, cluster) persisted in migration-center | Local storage capacity bug; no firmware/SecureBoot/TPM; disk size = file length; guest OS wrong; VM ids regenerate on every sync; no host registration, run history, auth status; 401 retried 3× | `hyperv.adapter.ts`, `winrm-client.ts:160-176`, `hyperv-inventory.service.ts` |
| Physical discovery | `standalone_servers` entity (rich), manual upsert API | No working collector: SSH adapter = `uname` + 1 IP; "WMI" adapter runs over SSH; nothing calls them; scan job throws | `ssh.adapter.ts`, `wmi.adapter.ts`, `scan.processor.ts` |
| Credentials | – | None stored; plaintext passwords in Bull job data in Redis, never removed | `hyperv-inventory.service.ts:27` |
| Assessment | Dependency graph algorithms (real) | Risk = AI text + keyword score; no compatibility checks | `risk-analysis.service.ts:66-84` |
| Orchestration | Wave state machine in `migration` (unused for Hyper-V) | No approvals, dry-run, checkpoints-resume, cutover; free-form plan statuses | `migration.service.ts:14-22`, `standalone-migration.service.ts:82` |
| V2V execution | Plan entity, queue | Execute/post-validate throw "not implemented" (since `ecd04fd`) | `hyperv-migration.processor.ts` |
| P2V execution | Plan entity, queue | Snapshot/transfer/validate throw "not implemented"; rollback plan "restore snapshot on source" conflicts with safety rules | `standalone-migration.processor.ts`, `.service.ts:121` |
| Validation | Queue/entity scaffold | No probes; results `skipped` (since `ecd04fd`) | `validation.processor.ts` |
| Frontend | Pages use real API client; migration wizard now persists reviewed pending V2V plans, evaluates preflight, requests admin approval/execution, reads durable status, and exposes pause/resume recovery | Execution remains protected by backend validation/preflight/tenant gates; P2V plan UI and dedicated executor remain unavailable; live worker/WebSocket verification, dashboard placeholders, and socket integration gaps remain | `migration-center/**/page.tsx`, `migration-center.gateway.ts` |
| Security | JWT + global RolesGuard; seed users removed from prod (`ba90eb3`) | `@Roles` on few endpoints; no tenant; no audit; internal HMAC never enforced; local role change ineffective | `auth-guard`, `internal-auth` |
| Tests | ~100 unit spec files, mocked repos | No adapter/WinRM tests; no integration tests for migration-center/hyperv/standalone; 4 frontend tests not in CI coverage | `packages/discovery-adapters/test` |

## 2. Milestone status

| Milestone | Status | Gate evidence |
|---|---|---|
| Planning (this document set) | done | Approved by the product owner 2026-11-12; open decisions in `IMPLEMENTATION_PLAN.md` §6 remain (ADR-008 blocks M5) |
| M0 Foundations | **conditionally passed** (see §2a) | Code complete and unit-verified; Docker-stack checks deferred to M0-10 |
| M1 Hyper-V discovery | **conditionally passed — fake-verified** (see §2b) | Lab verification against real Hyper-V hosts (M1-08) and the Docker-stack checks are still open |
| M2 Physical discovery | **conditionally passed — fake-verified** (see §2c) | Lab verification against real Windows and Linux servers (M2-07), A9 security review and Postgres/Redis checks still open |
| M3 Assessment | **in progress — source/target assessment path verified in unit tests** | M3-02 target capability/lab evidence and M3-03 real migration-center integration remain |
| M4 Engine + V2V | **in progress — approval-gated execution, engine-backed validation completion, recovery resume, and authenticated progress relay implemented** | Real V2V execution backend, lab evidence, and multi-container WebSocket verification remain |
| M5 P2V | blocked (ADR-008) | – |
| M6 Validation & recovery | **in progress — plan-bound validation lifecycle and fail-closed execution evidence implemented** | Fake/in-memory lifecycle tests and builds pass; real probes, deployed HMAC/DB runtime, and migration-lab recovery remain |
| M7 Frontend | **in progress — contract-aligned project, monitoring, dashboard, validation lifecycle, and pending V2V plan handoff views** | Web type-check, 108 Vitest tests, and Next production build pass; approval, preflight, execution controls, P2V support, and live runtime verification remain dependent on supported executor endpoints |
| M8 Production readiness | **in progress** | Queue readiness, transactional credential-key rotation, scoped backup automation, alert configuration, fail-closed Keycloak Admin API role assignment, tenant-scoped migration-project/managed-credential/inventory registration and parent boundaries plus Hyper-V VM project filtering, and explicit registry plus commit-SHA release/preflight/deployment/rollback gates are implemented; cluster/project ownership, remaining entities, external secret provisioning, real Keycloak next-token verification, independent restore/rotation drills, published registry evidence, Woodpecker runtime activation, and live runtime verification remain |

## 2a. M0 gate review (Lead Architect, 2026-11-12)
**Verdict: conditionally passed.** M1 may start. M0 counts as `done` only when M0-10 (Docker-stack verification) is green.

**Independent re-run by the architect** (not the agents' numbers). Every package below passed both jest and `tsc --noEmit`:

| Package | jest |
|---|---|
| credential-vault | 29/29 |
| audit | 22/22 |
| internal-auth | 63/63 |
| auth-guard | 33/33 |
| discovery-adapters | 178/178 |
| gateway | 97/97 |
| migration-center | 199/199 |
| discovery | 80/80 |
| hyperv-migration | 51/51 |
| standalone-migration | 81/81 |
| validation | 58/58 |
| risk-analysis | 35/35 |
| dependency | 22/22 |
| planning | 55/55 |
| **Total** | **1003 tests** |

`scripts/validate-migrations.mjs` OK. `test/setup/check-guard-wiring.js` OK.

| Item | Result | Note |
|---|---|---|
| M0-01 gateway routing | pass (unit) | Header stripping, exact-match public paths and 400 on traversal are deliberate behaviour changes |
| M0-02 internal API | pass (unit + in-process HTTP) | `@InternalRoute` is now used by two real routes; HMAC is enforced. Risk: one shared secret, so any service can claim any caller name |
| M0-03 vault | pass | AES-256-GCM envelope, AAD binding, key ring |
| M0-04 credentials | pass (unit) | Spot-checked: secret is write-only, resolved in-process, buffers zeroed |
| M0-05 queue hygiene | pass (unit) | Spot-checked: the Hyper-V job payload is an allow-list with `credentialId` only. Operators must flush old `hyperv-discovery` jobs on upgrade |
| M0-06 audit | pass (unit) | Persisted in migration-center; `HttpAuditSink` is not yet wired elsewhere (M0-11) |
| M0-07 RBAC | pass (metadata tests) | `standalone-inventory DELETE` tightened to admin |
| M0-08 harness | pass | Found F-1: NTLM/MD4 broken on Node 22/24, which makes M1-01 a P0 |
| M0-09 docs | pass | – |
| Partially runtime-verified | M0-10 | Disposable Postgres 16 database: all 19 service migration sets applied, reverted, and reapplied successfully on 2026-12-02; Redis payload inspection, gateway e2e, and viewer→403 e2e remain |

**Architect decisions taken during M0:**
- ADR-009 §3 / ADR-011: cutover may be confirmed by an engineer, but approval is admin-only.
- ADR-006: pure-JS MD4 for NTLM.
- Manual terminal-state routes for standalone migration, migration-center, and validation have been removed; M4-11 is complete.
- Frontend discover flow now needs a credential picker (M7-01).
- Hyper-V preflight now exposes `strategy.method`, `strategy.eligible`, and deterministic `blockingCheckIds`; execution remains blocked until live capability evidence and a real Hyper-V strategy backend exist.
- Configured Hyper-V execution now performs a fresh preflight and refuses to enqueue a plan unless the selected strategy is eligible; the worker remains fail-closed until a real strategy backend is provisioned.
- Hyper-V preflight now accepts a typed, read-only capability-probe result (including Compare-VM/name-collision evidence) when supplied by an injected adapter; absent or unknown evidence still blocks strategy eligibility.
- Export/import V2V now has a tested execution vertical slice: plans persist an operator-provisioned transfer path and sanitized inventory evidence, the worker performs an immediate inventory preflight when configured, resolves managed WinRM credentials immediately before use, runs source-preserving `Export-VM` and target `Import-VM -Copy -GenerateNewId`, persists per-VM checkpoints, rejects duplicate completed work, and performs target post-validation. Fake adapters verify orchestration; this is not evidence of a successful real Hyper-V host migration.
- Inventory evidence now has a deterministic SHA-256 fingerprint that excludes volatile capture timestamps, strips sensitive fields, validates schema/freshness, participates in the approval hash, is compared against current preflight inventory, and is recorded on execution-step success or failure. Missing, stale, invalid, or changed evidence fails closed.
- Validation suites now support additive `migrationPlanId` and `validationPhase` (`pre`/`post`) bindings. Plan-scoped runs, summaries, and acceptance query only matching checks; acceptance persists the same binding and refuses to accept a requested plan with no bound validations. Existing project-scoped validation callers remain compatible.
- Migration execution now carries a deterministic execution id derived from the approved plan revision through the supported Hyper-V and standalone queue paths. The validation service exposes an HMAC-protected internal plan-suite boundary that fails closed for missing, unknown, failed, or unavailable mandatory checks, persists unique execution evidence, and reuses terminal or in-flight evidence on retries/concurrent deliveries. Hyper-V export/import requires both pre- and post-validation before completion; post-validation failures persist phase/category evidence and a `validation-failed` plan event; standalone execution remains explicitly unsupported after its existing snapshot/transfer boundary. Fake/in-memory tests verify the lifecycle; real probes, database/HMAC runtime, and migration-lab execution remain open.
- Runtime re-audit 2026-12-17/18: Docker CLI/Compose are installed and the Docker Desktop Linux engine is now reachable (`docker version` server 29.9.3). Pinned Woodpecker 3.21.0 images were pulled and Compose validates, but no Woodpecker container is started because real GitHub OAuth credentials, administrator identity, and a valid callback hostname are still absent. No application deployment, backup/restore, or Woodpecker health/agent check is claimed. Six application images were previously built successfully with non-root runtime layers and bounded npm fetch retries; the remaining service-image build was limited by Docker Desktop/BuildKit performance. Hyper-V and physical discovery terminal queue-failure handlers now fail matching running discovery records; no deployed worker-restart drill has been claimed.
- Frontend V2V handoff increment 2026-12-18: the migration wizard now uses the discovered source VM, target host, storage/network mappings, and an operator-provisioned transfer path to call the real `POST /hyperv-migration/plans` contract, then calls the real read-only `GET /hyperv-migration/plans/:id/preflight` contract and displays each check and blocking reason. Admin users can type the exact plan ID to call the audited `POST /hyperv-migration/plans/:id/approve` endpoint; after that succeeds and preflight is eligible, a second typed confirmation can call the existing execution endpoint. Client role gating and regression coverage are present, while backend validation, tenant, approval-hash, and worker safeguards remain the enforcement points. No runtime execution or real Hyper-V lab verification is claimed. P2V plan creation remains blocked pending ADR-008 capture workflow and standalone executor.
- Frontend execution readback increment 2026-12-18: the V2V handoff now refreshes the tenant-scoped Hyper-V plan detail after an execution request and displays persisted status, engine state, and execution ID. This is durable API readback, not live worker/WebSocket verification; no migration was executed during development.
- Frontend recovery increment 2026-12-18: the V2V handoff exposes admin/engineer role-gated pause and resume-from-checkpoint actions against the existing tenant-scoped endpoints, refreshing persisted plan and step state after each response. These controls are unit/build verified only; no live worker recovery drill was performed.
- M7-06 release-scope increment 2026-12-18: the sidebar now defaults to the initial migration release surface (dashboard, migration-center V2V/P2V workflow, and settings). Other modules are hidden unless explicitly listed in `NEXT_PUBLIC_PWT_RELEASE_MODULES`; the value is passed from `PWT_MS_RELEASE_MODULES` through both application Compose files. Three unit tests cover defaults, opt-in, whitespace, and duplicate handling, and both Compose configurations validate. This is navigation scope only and does not replace backend authorization or route protection.
- M8-08 lint warning increment 2026-12-18: replaced four low-risk nullable-condition patterns in migration-center with equivalent optional/nullish forms. Migration-center tests pass 32 suites / 397 tests and the package builds; typed ESLint completes with 0 errors / 206 warnings (down from 210), so the warning-debt gate remains open.
- M6-01 probe increment 2026-12-18: validation checks now support explicit JSON `probeConfig` persisted by additive migration `AddValidationProbeConfig1796572800000`. Registered `http-health` and `tcp-health` probes require explicit HTTPS-host or host:port allowlists, use injected transports, record only redacted evidence, and fail closed when configuration is absent or not allowlisted. Validation passes 10 suites / 88 tests, builds, Compose validation, and migration validation; no real endpoint or migration-lab result is claimed.
- M8-08 validation lint increment 2026-12-18: validation controller, processor, and service tenant dispatch now use explicit non-empty tenant predicates, preserving unscoped compatibility while reducing package lint warnings from 17 to 2 with zero errors. Validation tests and build pass; the remaining warnings are complexity thresholds in the processor and acceptance service.
- Production preflight re-run 2026-12-18: `scripts/production-preflight.ps1 -NonDestructive` passed Docker daemon availability, production Compose immutability checks, monitoring configuration, TLS reverse-proxy presence, and backup configuration. It failed closed with 22 findings because `.env.production`, all required production secrets/URLs, and `artifacts/release/image-manifest.txt` are absent. No migration, registry, DNS, TLS endpoint, or deployment mutation was performed.
- Fresh disposable runtime gate 2026-12-18: `npm run migrate:all` applied or confirmed all 19 service migration sets successfully against disposable PostgreSQL 16, and `test/integration/m3-inventory-assessment.integration.spec.ts` passed 15/15 against real Postgres/Redis with the current tree. The test verified persistence, Bull workers, tenant scope, HMAC rejection/replay protection, RBAC negatives, ciphertext-only credentials, audit rows, secret-free queue data, deterministic assessments, and cleanup. `pwt-it` containers were stopped with `docker compose down` without removing volumes; this remains integration evidence, not production or real Hyper-V lab verification.
- Woodpecker validation increment 2026-12-18: `.woodpecker/ci.yml` now runs the DB-free migration registry validator before type-check/build stages, matching the production preflight gate. Local `npm run migrate:validate` passed with 19 distinct migration tables and well-formed migration files; no registered-agent execution is claimed.
- Repository lint re-audit 2026-12-18: `npm run lint` completed all 40 Turbo package tasks with zero errors. Existing typed-rule, complexity, and legacy test warnings remain visible; lint is not being treated as a clean-warning gate.
- Woodpecker configuration re-audit 2026-12-18: `infrastructure/woodpecker/scripts/validate.ps1` passed with Docker Desktop 4.99.0, Engine 29.9.3, and Compose 5.7.0; the dedicated Compose model is valid. The script does not start containers or authenticate GitHub OAuth, and the missing `.env` remains an activation prerequisite.
- Credential rotation tenant boundary 2026-12-17: the admin-triggered master-key rotation now receives the authenticated tenant context, selects only that tenant's credential rows, and applies the same ownership predicate on transactional updates. Service and controller regressions prove another tenant's ciphertext remains under its existing key version. This is unit evidence; a live rotation drill still requires the protected key ring, database backup, recovery target, and deployed Keycloak tenant context.
- Backup verification gate 2026-12-17: `scripts/verify-production-backup.ps1` now performs a non-destructive manifest, filename, presence, non-empty, project-identity, and SHA-256 check for the PostgreSQL, MinIO, and Keycloak artifacts before transfer or restore. PowerShell parsing and fail-closed logic are repository-verified; no live backup or isolated restore drill was run because Docker and a recovery target remain unavailable.
- Hyper-V credential tenant propagation 2026-12-17: the internal credential resolver and supported Hyper-V capability/export-import adapters now carry the migration plan tenant into credential lookup, preventing execution from falling back to an unscoped credential row. Internal-controller regression coverage proves the scope is forwarded; live HMAC/HTTP/DB and migration-lab verification remain open.
- JWT audience enforcement 2026-12-17: `apps/backend/auth` token validation now enforces the configured audience, RS256 algorithm, issuer, and bounded clock tolerance consistently with the gateway and shared JWKS guard. Auth regression coverage verifies the exact options; real Keycloak token acceptance remains unverified.
- Rollback preflight gate 2026-12-17: `scripts/production-rollback.ps1` now runs the centralized non-destructive production preflight in a child PowerShell process before preparing or mutating rollback state. Script parsing and repository validation remain green; no rollback runtime was attempted without Docker, production credentials, and published images.
- Hyper-V discovery-run tenant ownership 2026-12-17: discovery-run rows now persist nullable indexed host tenant ownership, queued/test-connection runs inherit it, worker loads derive the effective scope from the job or run, and tenant-scoped run reads constrain by ownership. Additive migration `1797264000000-AddHyperVDiscoveryRunTenant` is repository-validated; database rollout and deployed cross-tenant verification remain open.
- Standalone discovery-run tenant ownership 2026-12-17: physical discovery-run rows now persist nullable indexed server tenant ownership, queued/test-connection runs inherit it, worker loads derive the effective scope from the job or run, and tenant-scoped run reads constrain by ownership. Additive migration `1797350400000-AddStandaloneDiscoveryRunTenant` is covered by schema replay and focused service/processor tests; database rollout and deployed cross-tenant verification remain open.
- Hyper-V child inventory tenant lineage 2026-12-17: VM, switch, disk, and NIC rows now persist nullable indexed ownership; additive migration `1797436800000-AddHyperVChildTenantOwnership` backfills from the existing host/VM hierarchy, and discovery sync writes the owning tenant on inserts and updates. Schema replay, build, and child-row regression coverage pass; database rollout and deployed isolation verification remain open.
- Migration-engine step lifecycle hardening 2026-12-17: `completeStep` and `failStep` now require a currently running step, preventing direct pending/terminal state mutation outside `startStep`/`runStep`; terminal, recovery, and bypass regressions pass in 11 engine tests and the package builds.
- Migration-engine hash canonicalization 2026-12-17: plan hashes now recursively sort object keys while preserving array order and normalizing dates, so equivalent plan construction order cannot invalidate approvals or create a different deterministic execution id; 12 engine tests and the package build pass.
- Validation worker infrastructure-failure classification 2026-12-17: Bull validation processing now catches probe exceptions, records a redacted skipped/unknown result with `probe-infrastructure-error` evidence, and avoids misclassifying unavailable WinRM/SSH infrastructure as a failed validation; processor/lifecycle tests pass and the validation service builds.
- Hyper-V export/import post-validation tenant propagation 2026-12-17: target credential resolution during post-migration validation now receives the plan tenant, matching execution and inventory lookups; focused executor/strategy tests pass and the service builds. No live migration-lab execution was attempted.
- Migration queue claim/idempotency guard 2026-12-17: Hyper-V and standalone workers now claim the durable step with the execution id before validation or migration work. Matching completed or in-flight deliveries return without mutation; a different execution cannot enter a running step; existing failed steps use a conditional status update, and first insertion remains protected by the unique plan/ordinal constraint. Successful standalone step evidence now persists its execution id. Hyper-V processor tests pass 96/96 and standalone processor tests pass 92/92; both services build. Bull/Redis redelivery and worker-restart behavior remain unverified without the runtime stack.
- Migration-engine completion evidence gate 2026-12-17: transition to `completed` now requires at least one validation record and rejects any mixed, failed, or unknown result instead of accepting one passing record alongside unsafe evidence. The engine suite remains 12/12 and the package builds.
- Exception detail increment 2026-12-17: `AllExceptionsFilter` now forwards Nest `HttpException.getResponse().message`, including validation string arrays, instead of collapsing them to the exception's generic message. Logger tests cover the array shape; broader frontend component coverage remains open.
- Frontend component-test increment 2026-12-17: web Vitest now supports jsdom for `*.test.tsx` with Testing Library setup; Hyper-V component regressions cover typed error visibility, host authentication failure messaging, and warning expand/collapse. Web tests pass 14 files / 108 tests, type-check and Next build pass. Broader UI coverage and live-backend verification remain open.
- Recovery evidence redaction increment 2026-12-17: migration-engine recovery probes now persist only a non-sensitive error type when a probe throws; raw exception messages are excluded from persisted validation evidence. Recovery regressions and package build pass; deployed recovery and audit-store verification remain open.
- Queue readiness redaction increment 2026-12-17: public queue-health failures now expose only `errorType` while retaining a down status; raw Redis/Bull reader messages are excluded from readiness responses. Queue-health tests and package build pass; live readiness/Prometheus verification remains open.
- Redis readiness redaction increment 2026-12-17: Redis health failures now expose only `errorType` and down status, excluding raw connection messages and endpoint details from the public readiness response. Health tests and package build remain green; live readiness verification remains open.
- Migration claim-race handling 2026-12-17: Hyper-V and standalone workers now treat a PostgreSQL unique-constraint collision during first step insertion as duplicate delivery, preventing a losing worker from marking the owner’s plan failed; unrelated database errors still fail normally. Processor regressions and builds remain green; live concurrent Bull/Postgres verification remains open.
- Validation failure redaction 2026-12-17: terminal Bull validation failures and internal plan-suite probe exceptions now persist only generic unknown-result messages with typed failure evidence, and log/store error types rather than raw exception text. Regression coverage proves secret-like worker messages are not retained; deployed queue/runtime verification remains open.
- Validation evidence race handling 2026-12-17: plan-suite persistence now treats only the validation evidence unique constraint as a concurrent-worker race, reloads the winning evidence, and reuses it; unrelated database failures still fail closed. Lifecycle regression coverage proves cross-process-style duplicate insertion is idempotent; live Postgres/Bull verification remains open.
- Validation projection race hardening 2026-12-17: validation execution evidence is now persisted before the mutable validation projection, so a losing concurrent worker cannot overwrite the winner's status/result when the unique evidence constraint is hit. Lifecycle regression covers the no-overwrite path; live Postgres/Bull verification remains open.
- Migration validation error typing 2026-12-17: Hyper-V and standalone workers now carry validation phase and validation-versus-infrastructure classification through typed gate errors into step evidence and validation-failure events, retaining message matching only as a legacy fallback. Affected processor builds and regressions remain required; live queue/runtime verification remains open.
- Hyper-V export destination safety 2026-12-17: export/import now refuses an existing export destination with a remote `Test-Path` precondition and no `Export-VM -Force`, preventing silent overwrite of operator-provisioned transfer data. Strategy regression and build evidence remain fake-only; live Hyper-V safety verification remains open.
- Migration queue failure disclosure 2026-12-17: Hyper-V and standalone terminal queue-failure handlers now log only bounded error types, excluding raw worker messages that could contain credentials or host details. Processor regressions and builds remain green; deployed queue/log verification remains open.
- Release manifest exact-match hardening 2026-12-17: production preflight and rollback now parse exact `image=<repository>:<commit>` manifest entries and exact release lines instead of substring regexes, preventing similarly named services from satisfying an immutable-digest gate. PowerShell syntax and migration validation remain required; no registry/runtime verification is claimed.
- Release tag provenance hardening 2026-12-17: `build-release-images.sh` now requires `CI_COMMIT_SHA` and exact equality with `IMAGE_TAG` whenever images are published, preventing a release job from pushing images under a different commit reference. Shell syntax and negative-path checks remain repository-only; no registry publication is claimed.
- Windows pipeline shell hardening 2026-12-17: the Windows desktop and migration-agent `exec` workflows now explicitly select `powershell` as their local-backend shell, matching Woodpecker's documented `image` shell contract; the Windows agent guide records the PATH/`WOODPECKER_SHELL_PATH_powershell` prerequisite. No Windows agent execution is claimed.
- M3 target-capability increment 2026-12-17: `@pwt-ms/assessment-rules` now evaluates `target.guest.capability` from explicit `HyperVHostCapabilities.supportedGuestOs` evidence. Covered family/distribution passes; excluded guests fail as blockers; absent or incomplete evidence is `unknown` and never treated as support. The package passes 15 suites / 109 tests and builds after rebuilding `@pwt-ms/types`. This is a rule-layer increment only: the current Hyper-V adapter does not yet populate an authoritative guest matrix, so real target capability and executor integration remain open.
- M3 integration regression 2026-12-17: risk-analysis now has a regression proving that an explicit target guest matrix survives the internal migration-center inventory snapshot mapping and suppresses a false `target.guest.capability` unknown finding for a covered Ubuntu source. Risk-analysis passes 6 suites / 46 tests and builds. This remains fake/in-memory internal-client evidence; no deployed migration-center or Postgres runtime was used.
- M3 discovery-policy increment 2026-12-17: Hyper-V discovery now emits a versioned guest-family matrix for recognized Windows Server/Windows host captions, based on Microsoft's supported Hyper-V guest documentation; unknown or unsupported captions emit `null`, preserving fail-closed assessment behavior. The targeted Hyper-V discovery/script suites pass 2 suites / 94 tests and the adapter builds. This is fixture/fake transport evidence only; live target-host capability evidence and migration execution remain unverified.
- Real-host discovery re-audit 2026-12-14: commit `d89b593` records a read-only Windows 11 Pro client-Hyper-V run and fixes three WinRM interoperability defects exposed by the host (Negotiate-wrapped NTLM, WS-Addressing Action, and typed shell-access denial), plus keep-alive listener cleanup. The focused discovery-adapters regression suite passes 20 suites / 770 tests on the current tree. This is partial lab evidence only: no VMs, Server SKU, cluster, Linux host, Kerberos, or BitLocker cross-check was verified, and the original machine evidence remains git-ignored.
- Regression re-audit 2026-12-17: the complete `packages/discovery-adapters` suite passes 20 suites / 770 tests after the versioned guest-capability policy change; no real outbound host or DNS calls were made by the guard-protected test run.
- Validation gate re-audit 2026-12-17: all 19 migration tables validate; `apps/backend/validation` passes 8 suites / 76 tests, builds, and now lints with zero warnings after removing duplicate imports and nullable-condition lint debt. This verifies the registry/evidence boundary only; real WinRM/SSH/Hyper-V/network probes and deployed runtime remain open.
- Validation queue idempotency increment 2026-12-17: single and bulk validation submissions now assign deterministic Bull job IDs (`validation:<validationId>`), preventing duplicate queue entries for repeated submissions while preserving the existing execution-evidence reuse path. Validation lint/build remain green and all 76 tests pass. This is repository/unit evidence; Redis/Bull runtime behavior remains unverified.
- Migration-center lint re-audit 2026-12-17: typed ESLint completes with 0 errors and 174 warnings under `--no-warn-ignored`. The previous status count of 97 was stale; the remaining warnings are primarily nullable-condition debt and complexity findings across inventory/project services, and no broad refactor was claimed from this audit.
- Tenant-boundary hardening 2026-12-17: Hyper-V and standalone inventory project guards now fail closed with `ServiceUnavailableException` when a tenant-scoped request is processed without the production `MigrationProjectService` dependency; the legacy standalone project read path and migration-project task create/update helpers now validate parent ownership before querying or writing. The production module supplies that dependency; focused Hyper-V/standalone regressions pass 2 suites / 100 tests, migration-project passes 46 tests, and the migration-center build passes. This is unit/build evidence; deployed tenant isolation and database runtime remain open.
- Tenant-context propagation 2026-12-17: Hyper-V VM snapshots now forward the caller tenant into the VM lookup before loading child inventory, closing an internal snapshot helper propagation gap. Hyper-V inventory tests pass 41 tests and the migration-center build passes. This is unit/build evidence; deployed tenant isolation and database runtime remain open.
- Discovery worker recovery increment 2026-12-17: Hyper-V and standalone discovery processors now recover stale `running` records on module startup using a five-minute age guard and conditional `status = running` updates, complementing Bull failed/stalled callbacks. Focused discovery service/processor regressions pass 4 suites / 108 tests and the migration-center build passes. This is deterministic in-memory evidence; a deployed worker-crash/restart drill remains open.
- Migration worker recovery increment 2026-12-17: Hyper-V and standalone migration processors now recover stale `in-progress` plans whose execution step remains `running` on worker startup, conditionally fail the step, preserve its checkpoint/error evidence, and fail the plan for explicit resume. Hyper-V processor tests pass 14/14, standalone processor tests pass 24/24, and both builds pass. This is mocked repository evidence; no deployed worker-restart or real migration recovery drill has been claimed.
- Tenant cluster-read regression 2026-12-17: the Hyper-V cluster read path now has direct evidence that it resolves the requested project through the tenant-scoped `MigrationProjectService` before querying cluster rows; the missing-dependency case remains fail-closed. Hyper-V inventory tests pass 42 tests after this regression. Internal worker propagation and runtime tenant isolation remain open.
- Migration-plan tenant boundary 2026-12-17: Hyper-V and standalone migration plan entities now persist nullable indexed `tenantId` ownership through additive TypeORM migrations. Public plan creation, listing, lookup, preflight, approval, execution, resume, pause/rollback (Hyper-V), and job-status (standalone) endpoints propagate `@CurrentTenant`; tenant-scoped lookups include ownership in the repository predicate and return not-found for another tenant. Regression coverage passes Hyper-V 90 tests and standalone 87 tests; both builds and linters pass with existing warnings only. Legacy unscoped service calls remain compatible, while tenant-scoped access to pre-existing rows without ownership is intentionally denied. Database migration application and deployed cross-tenant verification remain open.
- Worker tenant propagation 2026-12-17: tenant-scoped execute/resume requests now carry `tenantId` in Bull job data; Hyper-V and standalone processors apply it when loading plans and when handling failed/stalled jobs, preventing a tenant-scoped queue delivery from falling back to an unscoped plan lookup. Hyper-V preflight also retains the request tenant. Processor/service regressions pass Hyper-V 92 tests and standalone 89 tests; TypeScript checks pass. This remains unit/build evidence; live queue, database migration application, and deployed tenant-isolation verification remain open.
- Validation tenant boundary 2026-12-17: validation checks, acceptances, and validation execution evidence now persist nullable indexed `tenantId` ownership through an additive migration. Public validation routes propagate `@CurrentTenant`; internal plan-suite requests carry the migration plan tenant; and validation queue jobs scope check loading and failure handling. Lifecycle/processor regression coverage passes 78 tests; validation build, TypeScript checks, and repository migration validation (`19` migration table names) pass. Legacy unscoped service calls remain compatible, while tenant-scoped access to legacy rows without ownership is intentionally denied. Database migration application and deployed cross-tenant verification remain open.
- Risk-assessment tenant boundary 2026-12-17: risk assessments now persist nullable indexed `tenantId` ownership through an additive migration; public risk analysis, deterministic assessment, inventory assessment, latest/all, and findings routes propagate `@CurrentTenant`, and tenant-scoped reads include ownership predicates. Risk-analysis regression coverage passes 47 tests; build, TypeScript checks, and repository migration validation pass. Runtime database application, internal inventory tenant propagation, and deployed cross-tenant verification remain open.
- Internal inventory tenant propagation 2026-12-17: risk inventory assessment requests now send tenant scope on physical/Hyper-V internal inventory lookups; Hyper-V plan creation, current preflight, immediate worker preflight, and export/import executor lookups do the same; migration-center internal snapshot controllers forward the scope into tenant-filtered service methods. Internal controller coverage passes 6 tests, Hyper-V 92 tests, and risk-analysis 47 tests; affected builds, TypeScript checks, and repository migration validation pass. Live HMAC/HTTP/database and deployed cross-tenant verification remain open.
- Release-control re-audit 2026-12-12: the registry host and repository prefix are protected configuration rather than a hardcoded namespace; release images derive their reference from `CI_COMMIT_SHA`; publication fails if a pushed image has no registry `sha256` digest; preflight and rollback require the same commit-SHA reference and rollback requires a complete matching digest manifest. These controls are repository-verified only; no registry release, Woodpecker run, or production deployment has been claimed.
- Disposable Postgres runtime drill 2026-12-02: `node scripts/migrate.mjs run` initialized all 19 service migration sets, `scripts/verify-rollback.mjs` seeded representative rows and verified revert/reapply integrity for all 19, and the temporary database was removed. The drill exposed and closed TypeORM `Object` inference failures for nullable `PlanEventEntity` state/actor columns and `AssessmentFindingEntity.ref`; no real application database was modified.
- Woodpecker CI now runs `next typegen` before the web TypeScript check, preventing clean-agent failures caused by missing `.next/types`; the pipeline change is syntax/format validated but has not executed on a registered Woodpecker agent because OAuth activation is still unavailable.
- The migration engine now exposes an injectable recovery-probe runner. It re-runs source-side probes after recovery, records fresh evidence, transitions to `recovery-verified` only when every probe passes, and fails closed to `recovery-failed` for missing, unknown, failed, or throwing probes. Executor wiring and real recovery lab evidence remain outstanding.
- `PRODUCTION_READINESS.md` row 13 at 🟡 is confirmed.
- Every service gets `PWT_MS_SERVICE_NAME` in both compose files. `migration-center` requires `PWT_MS_CREDENTIAL_MASTER_KEY` in production; the dev key is public and allowlisted in `.gitleaks.toml`.
- `turbo.json` `globalDependencies` includes `test/setup/**`.

**Known environment issue:** `packages/logger/node_modules/uuid` has no `dist/` locally, so specs mock `@pwt-ms/logger`. Needs a clean `npm ci` check in CI.

## 2b. M1 gate review (Lead Architect, 2026-11-19)
**Verdict: conditionally passed (fake-verified).** M2 may start. M1 counts as `done` only after M1-08: a recorded run against at least one real Hyper-V host (registration, test connection, discovery, re-sync keeps VM ids, wrong password gives `auth-failed` with exactly one attempt) plus the M0-10 Docker-stack checks for the new migrations.

**Independent re-run by the architect (2026-11-19).** Every backend package passed both jest and `tsc --noEmit`:

| Package | jest |
|---|---|
| credential-vault | 29 |
| audit | 22 |
| internal-auth | 63 |
| auth-guard | 33 |
| discovery-adapters | 336 |
| gateway | 97 |
| migration-center | 280 |
| discovery | 80 |
| hyperv-migration | 51 |
| standalone-migration | 81 |
| validation | 58 |
| risk-analysis | 35 |
| dependency | 22 |
| planning | 55 |
| reports | 20 |
| **Total** | **1,262 tests** |

- Frontend: vitest 61/61; `tsc` clean; `next build` OK (reported by A7).
- `validate-migrations` OK; guard wiring OK.
- `ai-runbook`: its suites fail to load locally because of the known broken `packages/logger/node_modules/uuid`. This is pre-existing: it fails identically with all changes stashed. It belongs to the environment item in §2a.

| Item | Result | Note |
|---|---|---|
| M1-01 WinRM | pass (fake) | Pure-TS MD4 checked against RFC 1320 and MS-NLMP vectors; one auth attempt; https:5986 + cert verification by default; `-EncodedCommand` + UTF-8 codepage (two real-host bugs fixed) |
| M1-02 adapter | pass (fake) | 8 read-only scripts, contract `HyperVDiscoveryResultV1`; null instead of invented values (incl. `unknown` states, null checkpoints); fixtures are synthetic until M1-08 |
| M1-03/04/05 schema | pass (static parity spec) | 3 migrations (registration + stable identity + runs; nullable discovered fields; invented VM defaults removed). Postgres drill not run |
| M1-06 API/sync | pass (fake, in-memory DB) | One-transaction sync, upsert by (hostId, vmId), vanished → missing, failure leaves inventory untouched, job data = ids only (spot-checked), scheduled re-sync skips auth-failed hosts, audit events |
| M1-07 UI | pass (unit; not run against the backend) | Credentials, hosts, host detail, VM inventory/detail; role-aware; en/de/fr |
| M1-08 lab | **open** | Needs lab hosts |

**Architect decisions in M1:**
- Contract frozen and amended in §4a of the plan.
- Response decisions recorded there.
- Legacy Hyper-V types and `InfrastructureInventory` removed from `packages/types` (no users).
- Follow-ups M1-09 (shared response DTOs) and M1-10 (validation details, frontend component tests) are in the backlog.

**Open risks:**
- A run left `running` after a worker crash is never failed automatically. Bull re-delivery could re-run it. Added to M8-03.
- Hosts registered before M1 with a non-UUID `migrationProjectId` cannot get run rows.
- `node:22-alpine` is unpinned. `require()` of the ESM `node-fetch` (vCenter adapter) needs Node ≥ 22.12, so pin the image to ≥ 22.12.
- NTLM over http needs `AllowUnencrypted` on the host; HTTPS is the supported path.

## 2c. M2 gate review (Lead Architect, 2026-11-30)
**Verdict: conditionally passed (fake-verified).** M3 may start. M2 counts as `done` only after all of these:
- **M2-07:** a recorded run against at least one real Windows server and at least one real Linux server. It must cover registration, test connection, discovery and findings; a wrong password giving `auth-failed` after one attempt; host key pinning, and a mismatch after the key is rotated.
- **A9 security review** of the target policy and the host key reset.
- **Postgres/Redis checks:** the M0-10 Docker-stack checks, run for the new migration and the `physical-discovery` queue.

Docker Desktop was not running at the gate. The migration itself was drilled up/down/up against a disposable Postgres 16 container by A8 on 2026-11-30.

**Phase A was committed and pushed as `ed7b20a`** on the user's request while phase B was still in progress. That commit only contains phase A files plus a one-line type fix in the old service. Its tree was verified in isolation: migration-center 295, discovery-adapters 768 and assessment-rules 91 tests.

**Independent re-run by the architect (2026-11-30).** Every package passed both jest and `tsc --noEmit`:

| Package | jest |
|---|---|
| credential-vault | 29 |
| audit | 22 |
| internal-auth | 63 |
| auth-guard | 33 |
| discovery-adapters | 768 |
| assessment-rules (new) | 91 |
| gateway | 97 |
| migration-center | 371 |
| discovery | 80 |
| hyperv-migration | 51 |
| standalone-migration | 81 |
| validation | 58 |
| risk-analysis | 35 |
| dependency | 22 |
| planning | 55 |
| reports | 20 |
| **Total** | **1,876 tests** |

- Frontend: vitest 103/103, `tsc` clean. `next build` OK (reported by A7).
- `validate-migrations` OK; guard wiring OK.

**Spot checks by the architect:**
- The Bull job data is exactly `{runId, serverId}`.
- The secret is resolved in-process right before connecting, and scrubbed from messages.
- `resetHostKey` is admin-only, using the same role source as `RolesGuard`.
- The frontend's contract assumptions (test-connection response, `port: null`, run shape, finding counts) match the backend.

| Item | Result | Note |
|---|---|---|
| M2-01 Windows provider | pass (fake) | 124 tests on 8 synthetic fixtures. The behaviour of real cmdlets (enum names vs numbers, AccessDenied shapes, LDM markers, `$env:firmware_type` over WinRM) still has to be checked in M2-07 |
| M2-02 Linux provider | pass (fake) | 100 tests. Host key mismatch sends no credential. Needs a POSIX login shell. lsblk and lvm column cascades must be confirmed on real hosts |
| M2-03 schema | pass (parity spec + real Postgres drill) | Identity is on (project, lower(address)), as amended in §4b |
| M2-04 rules | pass (unit) | 10 rules. Unknown is never treated as a pass |
| M2-05 API/sync/worker | pass (fake, in-memory DB) | e2e uses the real adapters on fake transports. A9 review is open |
| M2-06 UI | pass (unit; not run against a live backend) | Findings come first. The host key reset is admin-only and needs confirmation |
| M2-07 lab | **open** | Needs lab servers |
| Fakes and guard | pass | ssh2-exact host key rejection (compared with a real ssh2 server on loopback), `sudo -n` modes, DNS now blocked in unit tests |

**Architect decisions in M2:**
- Contract frozen in §4b, amended on 2026-11-30 (see there).
- ADR-013: host key pinning on first use.
- `domainJoined` loses its default; unknown is NULL.
- Session-only PowerShell cmdlets (`New-Object`, `Set-StrictMode`) stay classified as writes in the fakes.
- **New backlog items:**
  - M2-08: target policy for Hyper-V.
  - M2-09: race when the host key is first pinned.
  - M2-10: split the adapter package so tests need no jest mock.
  - M2-11: i18n keys missing on other pages.
  - M3-07: BitLocker protection status.

**Open risks:**
- **Pin race:** two concurrent first connections could pin different keys (M2-09).
- **DNS rebinding:** the WinRM adapter checks the resolved addresses, but connects by name so that TLS and NTLM work. That leaves a small DNS-rebinding window.
- **Linux limitations:**
  - A non-POSIX login shell (csh, fish) fails as `remote-script`, not as `unsupported-os`.
  - Multipath disks show once per path.
- **Windows:** a spanned dynamic volume cannot be told apart from software RAID without VDS or diskpart, so it is flagged as RAID with `level: null`.
- **Test timeout:** a test connection that times out abandons the adapter call rather than cancelling it (same as M1).

## 3. Already completed before this plan (this session)
| Commit | Change | Evidence |
|---|---|---|
| `ecd04fd` | V2V/P2V processors fail honestly; validation results `skipped` instead of fake `passed` | 166 unit tests green (hyperv-migration, standalone-migration, validation) |
| `ba90eb3` | Seed users removed from production realm import; `keycloak-prod-users.sh` | Script exercised against fake Keycloak; not yet against real Keycloak 24 |

## 4. Change log
- 2026-11-10 — Plan, backlog, ADRs, agent definitions created (A1).
- 2026-11-12 — M0 implemented by A1, A8, A9 and A10 in two phases; gate conditionally passed.
- 2026-11-19 — M1 implemented by A1, A2, A7, A8 and A10 in two phases plus a gate clean-up; gate conditionally passed (fake-verified). Not committed.
- 2026-11-30 — M2 implemented by A1, A3 (three instances), A7, A8 and A10 in two phases. Phase A committed as `ed7b20a`. Gate conditionally passed (fake-verified); phase B not committed.
### Dependency graph tenant boundary — 2026-12-17

`dependency_graphs` now has an additive nullable, indexed `tenantId` column (`AddTenantOwnership1797004800000`). The dependency controller propagates the authenticated `CurrentTenant` value for graph creation, latest-graph reads, and migration-order reads; the service applies the tenant predicate and persists the ownership value while retaining unscoped direct-call compatibility for existing internal callers. Regression coverage verifies controller propagation and tenant-scoped repository lookup. Dependency tests: 25/25; build and TypeScript check pass; migration validation passes. This is unit-verified only; the migration and cross-tenant behavior still require a live PostgreSQL rollout check.
### Planning tenant boundary — 2026-12-17

`migration_plans` and `ai_recommendations` now have additive nullable, indexed `tenantId` columns (`AddTenantOwnership1797091200000`). Planning controller routes propagate `CurrentTenant` for recommendation generation/reads and plan creation/reads; `PlanningService` persists ownership and applies tenant predicates while retaining unscoped direct-call compatibility. Planning tests: 58/58; build and TypeScript check pass; migration validation passes. This is unit-verified only; live PostgreSQL rollout and deployed cross-tenant verification remain open.
### Tenant-scoped dashboard activity — 2026-12-17

Tenant-scoped migration-center dashboard requests now restrict recent activity to the resolved tenant-owned project IDs even when no individual project filter is supplied. The unscoped administrative dashboard behavior remains unchanged. Regression coverage added to `migration-project.service.spec.ts`; migration-center verification passed in this increment.
### Discovery worker tenant propagation — 2026-12-17

Hyper-V and physical discovery queue payloads now carry the non-secret tenant identifier when the parent host/server is tenant-owned. Worker execution and worker-loss failure handling verify the parent host/server with that scope before changing a run; legacy unscoped jobs retain compatibility. Focused migration-center discovery tests: 121/121; build and TypeScript check pass; migration validation passes. This remains fake/unit-verified; live queue and database isolation checks require Docker/PostgreSQL.
### Migration-center child ownership — 2026-12-17

Migration phases, tasks, checkpoints, rollbacks, and activity rows now have additive nullable indexed `tenantId` columns (`AddTenantOwnershipToProjectChildren1797177600000`). Project creation, child creation, child reads, and activity logging propagate tenant ownership; tenant-scoped dashboard activity remains constrained to tenant-owned project IDs. Migration-center project tests: 70/70; build and TypeScript check pass; migration validation passes. Live PostgreSQL rollout and cross-tenant runtime verification remain open.
### Backup artifact integrity hardening — 2026-12-17

`scripts/backup-production.ps1` now fails closed unless PostgreSQL, MinIO, and Keycloak are running, rejects empty dumps/archives, and records SHA-256 checksums for backup artifacts in the metadata file. This is static/script-verified only; no production backup or restore drill was run because Docker and the recovery target are unavailable.
### Production preflight daemon gate — 2026-12-17

Production preflight now verifies the Docker daemon/API (`docker info`) separately from CLI availability and only performs registry-image checks when the daemon is reachable. A missing engine therefore fails preflight instead of being treated as a configuration-only success. PowerShell parsing and the expected fail-closed local invocation were verified; no deployment was attempted.
### Dependency security gate — 2026-12-17

The dependency lockfile was refreshed with Next.js `15.5.31`, `postcss` `8.5.35`, `sharp` `0.35.6`, `cross-spawn` `7.1.2`, `proxy-addr` `2.0.8`, Azure Identity `4.14.1`, Axios `1.22.0`, Compression `1.8.2`, Multer `2.5.0`, Socket.IO `4.8.4`, and an explicit `@grpc/grpc-js` `1.14.7` override; `npm install --ignore-scripts` reproduced those resolutions and `npm ci --dry-run` passed. A full `npm ci` was blocked by a Windows file lock on `msgpackr-extract`, so that install result is not reported as a clean-install pass. The production-only audit now reports zero critical findings and 70 moderate/high findings (12 high), after non-breaking transitive fixes for gRPC, Engine.IO/Socket.IO, ws, protobufjs, fast-copy, and brace-expansion. Remaining high findings require coordinated framework-generation upgrades (NestJS, OpenTelemetry, TypeORM/Multer, and Zod/OpenAI) and are not resolved with an unsafe forced audit fix. Affected backend suites/builds and the web workspace remain green (108 Vitest tests, TypeScript check, and Next production build); the full security gate remains open and no production readiness claim is made.

### M3 integration and Woodpecker runtime audit — 2026-12-17

Commit `0656fab` adds the M3-03/M0-10 partial integration evidence and fixes three runtime defects: risk-analysis internal inventory paths now include the migration-center prefix; nullable tenant columns declare `varchar` explicitly for TypeORM; and project environment DTO fields are validated. The committed integration report records 15/15 checks against disposable PostgreSQL 16/Redis 7 with anonymised discovery transport. Current independent re-audit passes migration-center 397 tests, risk-analysis 47 tests, validation tests, migration validation, and `git diff --check`; the recorded integration run is not reclassified as a live production or Hyper-V lab verification.

Docker Desktop Linux is now available (`docker info` and `docker compose version` pass). The dedicated Woodpecker Compose model validates, and pinned server/agent images `v3.21.0` were pulled with image IDs `sha256:54000bd06b022dcac0b8fd987072c43766ed10b7643cf25ad9ff70af51196f08` and `sha256:9cf65859a977c20b44f27d4a1d69a5d1fcb2dfae21d2f6a08711f2b3cfac4e72`. No Woodpecker containers were started because `infrastructure/woodpecker/.env` is absent and real GitHub OAuth client/secret, administrator identity, and agent secret are not available. The start script remains fail-closed; no OAuth, agent registration, webhook, or pipeline success is claimed.

The M3 integration was independently rerun on the available Docker host on 2026-12-17 using only the disposable `pwt-it` PostgreSQL 16 and Redis 7 services; all 15 tests passed. This verified real TypeORM persistence, real Bull/Redis discovery workers, tenant-scoped rows, HMAC-signed internal inventory calls and replay rejection, RBAC negatives, ciphertext-only credential storage, audit rows, secret-free queue payloads, deterministic assessment findings, and cleanup. The containers were stopped with `docker compose down` without removing the `pwt-it` volumes. This is runtime integration evidence, not live Hyper-V execution or production deployment evidence.

The rerun command was `npx jest -c jest.integration.config.js test/integration/m3-inventory-assessment.integration.spec.ts --runInBand` with the disposable database environment variables set to the local `pwt-it` services. The final result was `1` suite and `15` tests passed; the integration output showed `D2 regression` columns empty, project creation `201`, discovery runs `succeeded`, HMAC internal calls `200`, viewer/anonymous negatives `403/401`, and cleanup returning audit row count to its baseline.
