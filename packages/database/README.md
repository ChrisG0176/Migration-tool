# @pwt-ms/database — legacy, unused

**This package's migrations are not part of the live schema and must not be run against any real environment.**

## What this is

Two migrations (`1700000000000-InitialSchema.ts`, `1720000000000-MigrationCenter.ts`) that
predate the split into 20 independent backend services under `apps/backend/*`, each of which
now owns its own schema via its own `src/data-source.ts` and `src/migrations/`, tracked in its
own `typeorm_migrations_<service>` table (see `apps/backend/*/src/data-source.ts`). This
package's migrations duplicate tables that the per-service migrations already own, but track
applied state under the plain, shared `typeorm_migrations` table name instead.

## Why it's still here

Nothing currently imports `@pwt-ms/database` (verified: no other file in the repository
references this package name). It is not part of `npm run migrate:all` — the root `migrate.mjs`
wrapper's default `turbo --filter` is `./apps/backend/*`, which excludes `packages/`. It is not
referenced in `.github/workflows/ci.yml`, `docker-compose.prod.yml`, or `infrastructure/helm/`.

The one place that used to invoke it — `scripts/reset-db.sh` — was fixed in commit `fffa15c`
("guard reset-db.sh against production execution, fix broken migration step") specifically
*because* running only this package's migrations does not create any of the real per-service
tables the running services depend on.

## What NOT to do

Do not run `npm run migration:run -w @pwt-ms/database` (or `cd packages/database && npm run
migration:run`) against any environment that already has per-service migrations applied. On a
database where the per-service migrations have already created these tables, this package's
`CREATE TABLE IF NOT EXISTS` is a harmless no-op. On a database where they have not, it will
create tables under the wrong tracking table, then cause the real per-service migration (which
uses plain `CREATE TABLE`, no `IF NOT EXISTS`) to fail with "relation already exists" while that
service's own migration history remains empty — an inconsistent state.

## Recommended follow-up

Delete this package once a maintainer with full deployment-history context confirms no
environment still depends on its `typeorm_migrations` table or its schema. That confirmation is
outside what's verifiable from source alone, so this hasn't been done as part of automated
production-readiness remediation — flagged here instead.
