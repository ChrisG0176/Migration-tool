# infrastructure/postgres — init.sql is not wired up anywhere

**`init.sql` describes a different, more isolated database architecture than the one this
repository actually runs. It is not mounted into any Postgres container in any environment and
has no effect today.**

## What init.sql describes

A per-service **database** (not just a per-service migrations-tracking table) with its own
dedicated owner role and password: `pwt-migration_discovery`, `pwt-migration_topology`,
`pwt-migration_migration`, `pwt-migration_auth`, `pwt-migration_hyperv`,
`pwt-migration_standalone`, `pwt-migration_center`, `pwt-migration_planning`,
`pwt-migration_reports`, plus a separate `keycloak` database and a shared, genuinely read-only
`pwt-migration_readonly` role scoped to the reports database only. This is a real least-privilege
design: each service could only ever reach its own database, and a compromised or buggy service
could not read or write another service's tables.

## What actually runs, in every environment checked

`docker-compose.yml` and `docker-compose.prod.yml` both define a single `postgres` service with
one `POSTGRES_USER`/`POSTGRES_DB` (`pwt-migration`/`pwt-migration`, or the `.env.production`
equivalent) and mount only `postgres_data:/var/lib/postgresql/data` - no
`docker-entrypoint-initdb.d` mount, so `init.sql` never runs against either container. Every one
of the 19 backend services' `src/data-source.ts` connects to that same single database with the
same single `PWT_MS_DB_USER`/`PWT_MS_DB_PASS`. Confirmed: no file in this repository references
`init.sql`, `docker-entrypoint-initdb`, any of the per-service password variables it expects
(`PWT_MS_DB_PASS_DISCOVERY` etc.), or any of the role/database names it creates.

## The resulting security posture (verified, not fixed here)

The `POSTGRES_USER` named in `docker-compose*.yml` is the role the official `postgres` Docker
image grants full cluster superuser privileges to during `initdb`. Because every service
connects with that same user to that same database, there is currently **no database-level
isolation between services at all** - any service (or any SQL-injection-vulnerable endpoint in
any of the 19 services) has unrestricted read/write/DDL access to every other service's tables,
plus full Postgres superuser capability on the instance. Migrations and runtime application
queries also run under the identical role, so there is no separation between "can alter schema"
and "can only read/write rows" either.

## Why this wasn't fixed as part of migration-system remediation

Moving to the architecture `init.sql` describes is a genuine infrastructure/architecture change -
new databases, new credentials per service, updating 19 `data-source.ts` files plus
`docker-compose*.yml` plus `.env.production` plus CI secrets plus (if used) Helm secrets, and a
real migration/cutover plan for existing deployed data. That is out of scope for a change set
scoped to "do not redesign the architecture." Flagging it here, and in the production-readiness
review's security findings, is the appropriate action instead of either silently leaving it
undocumented or unilaterally executing a credential/database split with production data at stake.

## Recommended follow-up

Either wire `init.sql` up properly (mount it, provision the per-service passwords it expects, cut
every service over to its own database and role, delete the single shared superuser path) or
delete it as aspirational/abandoned - whichever a maintainer confirms was the actual intent. Until
one of those happens, at minimum stop using the Postgres-superuser-granted `POSTGRES_USER` for
day-to-day service connections; a single additional non-superuser role with only the DML/DDL each
service actually needs would meaningfully reduce blast radius without requiring the full
per-database split.
