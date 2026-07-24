# Operator Runbook

Every procedure here references real, existing scripts/commands in this repository - none of
this describes tooling that doesn't exist. Where no dedicated tooling exists for a scenario, that
is stated explicitly rather than invented.

## Deployment

See `DEPLOYMENT.md` for the full procedure. Summary:
```bash
docker compose -f docker-compose.prod.yml pull
docker compose -f docker-compose.prod.yml up -d --remove-orphans
npm run migrate:all   # DEPLOYMENT.md §8 - run after pulling new images
```
CI's `deploy-staging` job (`.github/workflows/ci.yml`) automates this for staging on every push to
`main`; there is no automated `deploy-production` job - production deployment is manual, per
`DEPLOYMENT.md`.

**Post-deployment verification**: `npx jest --config jest.e2e.config.js --testPathPattern=health`
(also run automatically by CI's `deploy-staging` job) checks `/health`, `/readiness`, and
`/metrics` on all 20 services - `/readiness` specifically confirms each service can actually reach
its database and Redis, not just that its process is alive.

## Rollback

**Application rollback** (bad deploy, schema unaffected) vs. **database rollback** (bad migration)
are different operations - see `DEPLOYMENT.md` §8b for the full explanation of why mixing them up
can make an incident worse, and the safe ordering (roll back/stop the app first, confirm nothing
is still writing against the newer schema, then revert the database).

```bash
# Application: redeploy the previous image tag
IMAGE_TAG=<previous-sha> docker compose -f docker-compose.prod.yml up -d --no-deps <service>

# Database: shows what would be reverted, requires typed confirmation, refuses
# to run against anything that looks like production without an explicit override
bash scripts/rollback-database.sh --filter ./apps/backend/<service>
```

## Restore (from backup)

`DEPLOYMENT.md` §9 documents the backup commands (`pg_dump`, MinIO mirror, Keycloak realm export).
Restore is the inverse - not currently scripted, run manually:
```bash
# PostgreSQL
gunzip -c pwt-migration-<date>.sql.gz | psql -U pwt-migration -h <host> pwt-migration

# Keycloak realm
docker exec keycloak /opt/keycloak/bin/kc.sh import --file /opt/keycloak/data/export/<realm>.json
```
After a Postgres restore, verify migration state matches what's expected before starting services:
`npx turbo run migration:show --filter=./apps/backend/*` (see `scripts/rollback-database.sh` for
the same pattern used interactively).

## Migration failure

1. Check `logs/migrations-audit.log` (JSONL, written by `scripts/migrate.mjs` for every
   `migrate:all`/`migrate:revert` invocation) and the CI run's own console output for the specific
   service and error.
2. If it failed during `migrate:all`: `npx turbo run migration:show --filter=./apps/backend/<service>`
   to see what's actually applied. TypeORM's default `migrationsTransactionMode` is `"all"`
   (confirmed in `node_modules/typeorm/migration/MigrationExecutor.js`) - every *pending* migration
   in a single `migration:run` invocation is wrapped in one transaction, so a failure partway
   through rolls back everything that invocation was about to apply, not just the migration that
   failed. This guarantee doesn't hold for a migration with `transaction = false` on its class
   (needed for `CREATE INDEX CONCURRENTLY` - see `CONTRIBUTING.md`'s "Writing migrations") - none
   of the 20 current migrations set this, but check the specific file if one does in the future.
3. Fix forward - do not edit the failing historical migration once it's merged (`CONTRIBUTING.md`).
   Write a new migration correcting the issue.
4. `scripts/validate-migrations.mjs` (`npm run migrate:validate`) catches naming/registration
   issues before they ever reach a real database - run it if the failure looks structural rather
   than data-related.

## Database (PostgreSQL) outage

- Every service's `/readiness` will report `database: down` - confirmed via
  `packages/health/src/health.controller.ts`'s `TypeOrmHealthIndicator.pingCheck`.
- `scripts/migrate.mjs`'s pre-flight check will refuse to start a migration run with a clear
  connectivity error rather than letting 19 services each independently time out.
- Every service has `retryAttempts: 10, retryDelay: 3000` (added in this engagement) on its
  TypeORM connection, so a *transient* outage (e.g. Postgres container restarting) is retried for
  up to ~30 seconds at startup before a service gives up - it will not automatically recover a
  connection lost after successful startup beyond what `pg`'s own pool reconnection does.
- Not verifiable from this repository: real production Postgres's actual HA/failover
  configuration (this repo's own `docker-compose.prod.yml` runs a single Postgres container with
  no replication configured - see `infrastructure/postgres/README.md` for the related finding
  about the shared-credential model).

## Redis outage

- `/readiness` reports `redis: down` (`packages/health/src/redis.health.ts`).
- Rate limiting (`packages/throttler`) and internal-auth's nonce-replay check
  (`packages/internal-auth`) both depend on Redis. The nonce-replay check fails open on Redis
  unavailability (logs a warning, does not block internal service-to-service traffic) - see the
  comment in `packages/internal-auth/src/internal-auth.service.ts`. Throttling behavior during a
  Redis outage is not verified as part of this engagement - check `packages/throttler`'s storage
  implementation directly before relying on an assumption here.
- `packages/cache` and `packages/job-queue` are not currently used by any service (verified via
  repo-wide grep) - a Redis outage today has no effect on them since nothing calls them.

## Keycloak outage

- All 20 services validate JWTs against Keycloak's JWKS endpoint (`packages/auth-guard`), with
  results cached (`jwks-rsa`, `cacheMaxAge: 10 * 60 * 1000` - 10 minutes, see
  `packages/auth-guard/src/services/jwks.service.ts`). Already-cached signing keys continue to
  validate tokens for up to that cache window after Keycloak becomes unreachable; new/uncached
  `kid` values will fail.
- This is real service-to-service impact, distinct from HMAC internal-auth, which does not depend
  on Keycloak at all.

## MinIO outage

- **Verified: no service currently has any MinIO/S3 client code** (repo-wide grep, zero matches).
  MinIO is provisioned in `docker-compose.prod.yml` and referenced by env vars
  (`PWT_MS_MINIO_*`) but not yet consumed anywhere. An outage today has no effect on any running
  service. This will change once report/export generation is actually wired to it - re-verify this
  section against source at that point rather than trusting this note indefinitely.

## Certificate rotation

This repository does not include or manage an ACME client (no certbot/Let's Encrypt configuration
found in `DEPLOYMENT.md` or `docker-compose.prod.yml` - not verifiable from source which mechanism,
if any, actually provisions the certs referenced by the `listen 443 ssl;` blocks in
`DEPLOYMENT.md` §7's nginx examples). Whatever fronts this deployment in reality, the generic
procedure is: renew the certificate via that system, then reload/restart the reverse proxy
(`nginx -s reload` or equivalent) - no application service needs to restart, since TLS terminates
at the reverse proxy, not in any of the 20 backend services.

## Secret rotation

No secret in this repository is stored anywhere the app can rotate on its own - all secrets are
environment variables (`.env.production`, never committed - see the git history entry for why this
matters). To rotate:
1. Generate/obtain the new value.
2. Update `.env.production` (or wherever the real deployment sources its env from) on the host.
3. `docker compose -f docker-compose.prod.yml up -d` re-creates containers with the new env - this
   causes a restart of every affected service.
4. For `PWT_MS_INTERNAL_AUTH_SECRET` specifically: **rotating it requires restarting every one of
   the 20 services simultaneously** - it's shared, symmetric, and validated via `getOrThrow` with
   no dual-secret/grace-period support in `packages/internal-auth` today. A rolling restart would
   cause already-restarted services to reject signatures from not-yet-restarted ones (and vice
   versa) for the duration of the rollout.

## Incident response (general)

1. Check `/health` and `/readiness` across services first (`test/e2e/health.e2e-spec.ts` can be
   run ad hoc against any host via `SERVICE_HOST=<host> npx jest --config jest.e2e.config.js
   --testPathPattern=health`) to scope which services/dependencies are actually affected.
2. Check `logs/migrations-audit.log` if the incident correlates with a recent deploy - migrations
   run as part of the documented rolling-update procedure (`DEPLOYMENT.md` §8) and a bad migration
   is a plausible cause of a post-deploy incident.
3. Check container health: `docker compose -f docker-compose.prod.yml ps` - the HEALTHCHECK
   directive in every Dockerfile hits `/health` (liveness only - see `docs/OBSERVABILITY.md` for
   why this can show "healthy" even when a service can't reach its database).
4. Escalation paths, on-call rotation, and communication procedures are organizational, not
   technical - not something this repository defines and not fabricated here.
