# Project Audit — ProWinTech Migration Suite

**Audit date:** 2026-11-30  
**Audited revision:** `55903ca1a365834aad8256162bc21b43b55cc4d4` (`main`)  
**Audit mode:** Read-only repository and environment review; no production deployment attempted

## Executive summary

The repository is a substantial npm/Turbo monorepo containing a Next.js web application, twenty NestJS backend services, shared platform packages, and a Tauri 2 desktop shell. The working tree was clean and synchronized with `origin/main` at the audited revision.

The project has a credible local Docker topology and a CI pipeline covering lint/type-check, unit tests, integration tests, migration checks, rollback checks, security scanning, SBOM generation, Docker builds, and desktop packaging. The current CI run for this revision was still in progress during the audit; its completed gates were green and production deployment was correctly skipped for a push event.

The system is not yet verifiably production-live. Production deployment requires an actual host, DNS/TLS configuration, registry access, and real secret-manager values that are not present in this workspace or in the repository’s GitHub configuration. The production compose file intentionally refuses to start without `PWT_MS_CREDENTIAL_MASTER_KEY`.

## Repository and technology inventory

- Root package: `prowintech-migration-suite`, npm workspaces, npm 11, Node.js 20+.
- Build orchestration: Turbo.
- Backend: twenty NestJS services under `apps/backend/`, using TypeORM, Bull/Redis, and shared `@pwt-ms/*` packages.
- Frontend: Next.js 15/React 19 application under `apps/frontend/web`.
- Desktop: Tauri 2 wrapper under `apps/desktop`.
- Infrastructure: Docker Compose definitions for local and production-like deployments; PostgreSQL 16, Redis 7, MinIO, Keycloak, Prometheus, Grafana, and Loki are represented in the production stack.
- CI/CD: `.github/workflows/ci.yml` includes validation, security/SBOM, Docker, desktop, staging, and manually protected production jobs.

## Runtime architecture

The intended request path is:

`Browser or Tauri shell → gateway (:3100) → backend services (:3101–:3119) → PostgreSQL / Redis / MinIO / Keycloak`

The gateway owns service routing and the backend services are independently packaged. Bull queues use Redis for asynchronous work. Keycloak provides OIDC authentication. The frontend can be built as a standalone Next.js container or as a static export for the Tauri shell.

## Verified implementation state

### Backend and queues

Current source inspection confirms processors and `@OnQueueFailed` handlers for the previously documented queues `hyperv-migration`, `validation-jobs`, and `hyperv-discovery`, as well as discovery, physical discovery, and standalone migration workers. Their existence does not by itself prove end-to-end business completion: the Hyper-V migration processor still contains honest not-implemented execution paths, and validation can return `skipped`. These paths require targeted functional verification before being called production-complete.

The older `docs/PRODUCTION_GAP_REPORT.md` and portions of `docs/CURRENT_STATE.md` still describe those queues as orphaned. This documentation drift is itself a release risk and must be reconciled against current code and tests.

Migration service entities `IdempotencyKeyEntity`, `MigrationProgressEntity`, and `MigrationLockEntity` are currently registered in the module, application data source, and migration data source. Migration correctness still depends on running the service-specific migration checks against a real database and exercising rollback procedures.

### Frontend and desktop

The frontend has production security headers and a containerized non-root runtime. Its CSP still permits `unsafe-inline` for scripts/styles, with a repository comment identifying nonce-based CSP as future work. Frontend authentication and browser-to-API behavior require a full login-flow verification against the deployed Keycloak realm.

The Tauri shell is a working project scaffold that wraps the web frontend. Rust and Cargo are installed in the current environment, and the Tauri CLI is available (`2.11.4`), so a native build is technically possible. The shell currently has no local credential vault, offline database, or privileged filesystem capability; its capability file only grants core and opener permissions. It should therefore be treated as a web-wrapper desktop release until those capabilities are deliberately designed, implemented, and security-reviewed.

### Data, secrets, and backups

The production compose configuration uses PostgreSQL, Redis, MinIO, and Keycloak volumes and requires environment-provided credentials. `.env.production.bootstrap` contains placeholders only; no real production environment file or credentials were found. The credential vault requires a base64 value that decodes to exactly 32 bytes. Deployment documentation describes database, MinIO, and Keycloak backup procedures, but a scheduled and restored backup has not been verified for a real production instance in this audit.

No non-example `.env`, PEM, key, PFX, P12, or CRT files were found tracked by Git. Example files are tracked as expected. Development compose files contain development-only secrets and must never be reused as production configuration.

## Security and dependency findings

`npm audit --omit=dev` reported **2 critical, 25 high, and 59 moderate** vulnerabilities at audit time. Notable affected packages include Next.js, Axios, OpenAI, NestJS configuration/platform integrations, Azure identity/MSAL, gRPC, OpenTelemetry, Multer, compression, and Zod. Several npm remediation paths require major-version upgrades. No blanket `npm audit fix` should be run; each direct dependency needs compatibility assessment, targeted upgrade, test coverage, and review of transitive lockfile changes.

Additional security items requiring follow-up:

- CSP hardening should remove `unsafe-inline` where compatible with Next.js hydration and XYFlow.
- Production secrets must come from an external secret manager or orchestrator-native secret injection.
- Internal-route HMAC and RBAC coverage should be verified endpoint-by-endpoint.
- WebSocket authentication and browser session/token behavior need an authenticated integration test.
- Production images should remain pinned by immutable digest or release tag policy; `minio/minio:latest` in the production compose file is a supply-chain/reproducibility concern.
- CI already generates a CycloneDX SBOM and runs Trivy, but release policy must define blocking thresholds and artifact retention.

## CI and release state

At audit time, run `46474447000` for revision `55903ca` was in progress. Integration Tests, Lint & Type-check, and Migration Validation had completed successfully; Unit Tests and Rollback Validation were still running. The Deploy to Production job was skipped, which is correct for a normal push and does not indicate a production release.

The recent commits on `main` aligned test expectations and coverage thresholds after earlier CI failures. The current thresholds are evidence of CI policy compliance, not proof that all migration providers or external integrations are operational.

## Production readiness decision

**Decision: not approved for production-live declaration yet.**

Blocking evidence:

1. No production host, SSH deployment target, DNS records, TLS certificates, or reverse-proxy endpoint are available in the workspace.
2. No production GitHub secrets/variables were visible for host, user, SSH key, or production URL.
3. Required production secret values are placeholders or absent, including the credential master key.
4. The current CI run had not completed at the time of this report.
5. End-to-end authenticated workflow verification against a real Keycloak/PostgreSQL/Redis deployment has not been performed.
6. Several domain processors intentionally report unsupported or skipped behavior and need product-scope acceptance before release.

## Recommended milestone sequence

### M3 — Audit and release baseline

- Keep this audit as the baseline artifact.
- Reconcile `docs/CURRENT_STATE.md` and `docs/PRODUCTION_GAP_REPORT.md` with current source.
- Capture the final result of CI run `46474447000`.
- Establish a dependency remediation matrix for critical/high findings.

### M4 — Product workflow completion

- Verify authenticated login, project creation, discovery import/scan, validation, migration planning, queue retries, and failure reconciliation.
- Explicitly label unsupported migration providers as preview/unsupported in product UX and release documentation.
- Add or complete frontend and workflow end-to-end coverage.

### M5 — Security and operations hardening

- Complete targeted dependency upgrades and rerun the full test/coverage suite.
- Verify RBAC, internal authentication, WebSocket authentication, CSP, rate limits, audit logging, and secret rotation.
- Pin all production images and verify SBOM/Trivy release gates.
- Perform a real backup, restore, migration, rollback, and disaster-recovery exercise.

### M6 — Desktop release

- Build and sign the Tauri package on a clean Windows runner.
- Validate installer upgrade/uninstall behavior and the web-wrapper configuration.
- Decide separately whether local vault/offline capabilities are in scope; do not imply those capabilities from the current shell.

### M7 — Production deployment

- Obtain administrator-provided host, DNS, TLS, registry, and secret-manager configuration.
- Populate secrets outside Git, run preflight validation, apply migrations, deploy pinned images, and execute health/login/smoke checks.
- Record the deployed image tag, migration state, backup verification, monitoring endpoints, rollback plan, and operator sign-off.

## Required administrator inputs

Before production deployment can be attempted, provide or configure:

- Production hostname(s) and DNS ownership.
- Deployment host/orchestrator and access method.
- TLS termination and certificate ownership/renewal.
- GHCR or other registry access for release images.
- Secret-manager values for database, Redis, Keycloak, MinIO, AI, internal-auth, credential-vault, and monitoring credentials.
- Keycloak realm/client/user provisioning decisions.
- Backup storage and restore schedule.
- Explicit acceptance criteria for providers that remain unsupported or preview-only.

No production deployment was attempted during this audit because these external prerequisites are absent. 
