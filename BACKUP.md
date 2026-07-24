# Backup & Restore

## What's backed up (DEPLOYMENT.md §9)

```bash
# PostgreSQL - the single shared database every service uses
pg_dump -U pwt-migration pwt-migration | gzip > pwt-migration-$(date +%Y%m%d).sql.gz

# MinIO artifacts (provisioned but not yet consumed by any service - see RUNBOOK.md)
mc mirror minio/pwt-migration-artifacts ./backups/minio/

# Keycloak realm configuration
docker exec keycloak /opt/keycloak/bin/kc.sh export \
  --realm pwt-migration --dir /opt/keycloak/data/export
```

None of these are currently scheduled/automated by anything in this repository (no cron job, no
CI workflow, no backup service in any `docker-compose*.yml`) - they are commands an operator runs
manually. Automating them (schedule, retention, off-host storage, restore-drill cadence) is a real
operational decision outside a code-only change's scope, and is flagged here rather than assumed
to already be handled elsewhere.

## Restore

```bash
# PostgreSQL - target database must exist and be reachable; this replaces its contents
gunzip -c pwt-migration-<date>.sql.gz | psql -U pwt-migration -h <host> -d pwt-migration

# Keycloak realm
docker exec keycloak /opt/keycloak/bin/kc.sh import \
  --file /opt/keycloak/data/export/<realm>.json
```

## Post-restore verification

A restored Postgres dump will include whatever `typeorm_migrations_<service>` tables existed at
backup time. Before starting any service against a restored database:

```bash
# Confirm every service's migration state matches what its code expects
npx turbo run migration:show --filter=./apps/backend/*
```

If a service's code has migrations newer than what the restored dump contains (e.g. the backup
predates a deploy that added a migration), running `npm run migrate:all` afterward applies the
difference - this is the normal, expected path, not a special recovery procedure. If the restored
dump is *newer* than what a currently-deployed service's code expects (rolling back to an older
backup after code has already moved forward), see `DEPLOYMENT.md` §8b and `RUNBOOK.md`'s Rollback
section - this is exactly the application-vs-database-rollback distinction those describe.

## What's not verified as part of this engagement

- Actual backup schedule/retention/off-host replication in real production - not present in this
  repository (see above), so not verifiable from source.
- Point-in-time recovery (WAL archiving, `pg_basebackup`) - `docker-compose.prod.yml`'s Postgres
  service has no WAL archiving configuration; only logical `pg_dump` snapshots are documented here.
- MinIO restore has not been exercised as part of this engagement since no service currently reads
  from MinIO (see `RUNBOOK.md`'s MinIO outage section) - the `mc mirror` commands above are
  reproduced from `DEPLOYMENT.md` as-is, not independently re-verified against a real MinIO
  instance in this engagement.
